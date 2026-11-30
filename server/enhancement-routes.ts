import { Router } from "express";
import { db } from "./db";
import { enhancementRequests } from "@shared/schema";
import { desc, eq, or, sql } from "drizzle-orm";
import { sendEmail } from "./email";
import {
  ENHANCEMENT_MODULES,
  ENHANCEMENT_STATUSES,
  type EnhancementStatus,
  enhancementStatusLabel,
  safeAppPath,
} from "@shared/enhancementRequestStatus";

const router = Router();
const STATUS_IDS = new Set(ENHANCEMENT_STATUSES.map((item) => item.id));

type Actor = {
  id: string;
  email: string | null;
  name: string;
  canManage: boolean;
};

function actorOf(req: any): Actor | null {
  const auth = req.session?.platformAuth;
  if (!auth?.platformUserId) return null;
  const name = [auth.firstName, auth.lastName].filter(Boolean).join(" ").trim() || auth.email || "Staff";
  return {
    id: String(auth.platformUserId),
    email: auth.email || null,
    name,
    canManage: auth.globalRole === "super_admin" || auth.globalRole === "admin",
  };
}

function inboxAddress() {
  return process.env.ENHANCEMENT_REQUEST_EMAIL || "rap@nashobawinery.com";
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

let columnsReady: Promise<void> | null = null;

function ensureColumns() {
  if (!columnsReady) {
    columnsReady = db.execute(sql`
      ALTER TABLE enhancement_requests ADD COLUMN IF NOT EXISTS submitter_user_id varchar(255);
      ALTER TABLE enhancement_requests ADD COLUMN IF NOT EXISTS page_path varchar(500);
      ALTER TABLE enhancement_requests ADD COLUMN IF NOT EXISTS page_title varchar(200);
      ALTER TABLE enhancement_requests ADD COLUMN IF NOT EXISTS cursor_approved_at timestamp;
      ALTER TABLE enhancement_requests ADD COLUMN IF NOT EXISTS cursor_approved_by varchar(255);
    `).then(() => undefined);
  }
  return columnsReady;
}

function owns(actor: Actor, row: { submitterUserId: string | null; submitterEmail: string | null }) {
  if (row.submitterUserId && row.submitterUserId === actor.id) return true;
  return Boolean(actor.email && row.submitterEmail && row.submitterEmail.toLowerCase() === actor.email.toLowerCase());
}

async function emailNewRequest(row: {
  module: string | null;
  description: string;
  pagePath: string | null;
  pageTitle: string | null;
  submittedBy: string;
  submitterEmail: string | null;
}) {
  if (!process.env.SENDGRID_API_KEY) return { emailed: false, missing: "Email is not configured on this server." };
  const page = row.pagePath || "the page was not recorded";
  const text = [
    `${row.submittedBy}${row.submitterEmail ? ` <${row.submitterEmail}>` : ""} asked for a change.`,
    "",
    `Module: ${row.module || "Other"}`,
    `Page: ${page}${row.pageTitle ? ` (${row.pageTitle})` : ""}`,
    "",
    row.description,
    "",
    "The log is at /enhancement-requests. Admins answer on that request's answer page.",
  ].join("\n");
  const html = `<pre style="font-family: sans-serif; white-space: pre-wrap;">${escapeHtml(text)}</pre>`;
  await sendEmail(inboxAddress(), `Enhancement request — ${row.module || "Other"}`, html, text, {
    replyTo: row.submitterEmail || undefined,
  });
  return { emailed: true };
}

async function emailStatus(row: {
  module: string | null;
  title: string;
  description: string;
  status: string;
  adminNotes: string | null;
  changesDescription: string | null;
  submittedBy: string;
  submitterEmail: string | null;
}) {
  if (!row.submitterEmail) {
    return { emailed: false, missing: "The request was saved. The submitter has no email on file, so nobody was notified." };
  }
  if (!process.env.SENDGRID_API_KEY) {
    return { emailed: false, missing: "The request was saved. Email is not configured on this server, so the requester was not notified." };
  }
  const statusLabel = enhancementStatusLabel(row.status);
  const lines = [
    `Hello ${row.submittedBy},`,
    "",
    `Your request (${row.module || "Other"}: ${row.title}) is now ${statusLabel}.`,
    "",
    "What you asked for:",
    row.description,
    "",
    "What we are doing:",
    row.adminNotes?.trim() || "No approach notes yet.",
  ];
  if (row.status === "completed") {
    lines.push("", "What was done:", row.changesDescription?.trim() || "The finished change was not described.");
  } else if (row.changesDescription?.trim()) {
    lines.push("", "Notes:", row.changesDescription.trim());
  }
  const text = lines.join("\n");
  const html = `<pre style="font-family: sans-serif; white-space: pre-wrap;">${escapeHtml(text)}</pre>`;
  await sendEmail(row.submitterEmail, `Enhancement request is ${statusLabel}`, html, text);
  return { emailed: true };
}

router.get("/api/enhancement-requests", async (req, res) => {
  try {
    await ensureColumns();
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to see enhancement requests" });
    const rows = actor.canManage
      ? await db.select().from(enhancementRequests).orderBy(desc(enhancementRequests.createdAt))
      : await db.select().from(enhancementRequests).where(or(
          eq(enhancementRequests.submitterUserId, actor.id),
          actor.email ? sql`lower(${enhancementRequests.submitterEmail}) = ${actor.email.toLowerCase()}` : sql`false`,
        )).orderBy(desc(enhancementRequests.createdAt));
    res.json({ requests: rows, canManage: actor.canManage });
  } catch (error) {
    console.error("[Enhancement] Error fetching requests:", error);
    res.status(500).json({ message: "Failed to fetch enhancement requests" });
  }
});

router.get("/api/enhancement-requests/:id", async (req, res) => {
  try {
    await ensureColumns();
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to open this request" });
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ message: "Request not found" });
    const [row] = await db.select().from(enhancementRequests).where(eq(enhancementRequests.id, id));
    if (!row || (!actor.canManage && !owns(actor, row))) {
      return res.status(404).json({ message: "Request not found" });
    }
    res.json({ request: row, canManage: actor.canManage });
  } catch (error) {
    console.error("[Enhancement] Error fetching request:", error);
    res.status(500).json({ message: "Failed to fetch enhancement request" });
  }
});

router.post("/api/enhancement-requests", async (req, res) => {
  try {
    await ensureColumns();
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to submit a request" });
    const moduleName = String(req.body?.module || "").trim();
    const description = String(req.body?.description || "").trim();
    if (!ENHANCEMENT_MODULES.includes(moduleName as (typeof ENHANCEMENT_MODULES)[number])) {
      return res.status(400).json({ message: "Choose which part of Nashoba Experience this is about" });
    }
    if (description.length < 10) {
      return res.status(400).json({ message: "Describe the change you want, at least a sentence" });
    }
    const pagePath = safeAppPath(typeof req.body?.pagePath === "string" ? req.body.pagePath : null);
    const pageTitle = String(req.body?.pageTitle || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200) || null;
    const [request] = await db.insert(enhancementRequests).values({
      title: description.split("\n")[0].slice(0, 255),
      description,
      module: moduleName,
      submittedBy: actor.name,
      submitterEmail: actor.email,
      submitterUserId: actor.id,
      pagePath,
      pageTitle,
      status: "new",
    }).returning();

    let emailWarning: string | null = null;
    try {
      const sent = await emailNewRequest(request);
      if (!sent.emailed && sent.missing) emailWarning = `The request is saved. ${sent.missing}`;
    } catch (error) {
      console.error("[Enhancement] New request email failed:", error instanceof Error ? error.message : error);
      emailWarning = `The request is saved. The email to ${inboxAddress()} failed to send.`;
    }
    res.status(201).json({ request, emailWarning });
  } catch (error) {
    console.error("[Enhancement] Error creating request:", error);
    res.status(400).json({ message: "Failed to create enhancement request" });
  }
});

router.patch("/api/enhancement-requests/:id", async (req, res) => {
  try {
    await ensureColumns();
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to update a request" });
    if (!actor.canManage) return res.status(403).json({ message: "Only an admin can update a request" });
    const id = parseInt(req.params.id, 10);
    const [existing] = await db.select().from(enhancementRequests).where(eq(enhancementRequests.id, id));
    if (!existing) return res.status(404).json({ message: "Request not found" });

    const status = String(req.body?.status || existing.status) as EnhancementStatus;
    if (!STATUS_IDS.has(status)) return res.status(400).json({ message: "Choose a valid status" });
    const adminNotes = req.body?.adminNotes === undefined
      ? existing.adminNotes
      : String(req.body.adminNotes || "").trim() || null;
    const changesDescription = req.body?.changesDescription === undefined
      ? existing.changesDescription
      : String(req.body.changesDescription || "").trim() || null;
    if (status === "completed" && !changesDescription) {
      return res.status(400).json({ message: "Describe what was done before marking this completed" });
    }
    const approveForCursor = req.body?.approveForCursor === true;
    const [updated] = await db.update(enhancementRequests)
      .set({
        status,
        adminNotes,
        changesDescription,
        completedAt: status === "completed" ? existing.completedAt || new Date() : existing.completedAt,
        ...(approveForCursor && !existing.cursorApprovedAt
          ? { cursorApprovedAt: new Date(), cursorApprovedBy: actor.name }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(enhancementRequests.id, id))
      .returning();

    const statusChanged = status !== existing.status;
    const emailRequester = req.body?.emailRequester === true;
    let emailWarning: string | null = null;
    let emailed = false;
    if (statusChanged || emailRequester) {
      try {
        const result = await emailStatus(updated);
        emailed = result.emailed;
        if ("missing" in result && result.missing) emailWarning = result.missing;
      } catch (error) {
        console.error("[Enhancement] Status email failed:", error instanceof Error ? error.message : error);
        emailWarning = "The request was saved. The email to the requester failed to send.";
      }
    }
    res.json({ request: updated, emailed, emailWarning });
  } catch (error) {
    console.error("[Enhancement] Error updating request:", error);
    res.status(500).json({ message: "Failed to update enhancement request" });
  }
});

router.post("/api/enhancement-requests/:id/vote", async (req, res) => {
  try {
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to vote" });
    const id = parseInt(req.params.id, 10);
    const increment = req.body?.direction === "up" ? 1 : -1;
    const [updated] = await db.update(enhancementRequests)
      .set({
        votes: sql`${enhancementRequests.votes} + ${increment}`,
        updatedAt: new Date(),
      })
      .where(eq(enhancementRequests.id, id))
      .returning();
    if (!updated) return res.status(404).json({ message: "Enhancement request not found" });
    res.json(updated);
  } catch (error) {
    console.error("[Enhancement] Error voting:", error);
    res.status(500).json({ message: "Failed to vote" });
  }
});

router.delete("/api/enhancement-requests/:id", async (req, res) => {
  try {
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ message: "Sign in to delete a request" });
    if (!actor.canManage) return res.status(403).json({ message: "Only an admin can delete a request" });
    const id = parseInt(req.params.id, 10);
    await db.delete(enhancementRequests).where(eq(enhancementRequests.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error("[Enhancement] Error deleting request:", error);
    res.status(500).json({ message: "Failed to delete enhancement request" });
  }
});

export default router;
