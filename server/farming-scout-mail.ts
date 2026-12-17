import { eq } from "drizzle-orm";
import { newYorkDate } from "@shared/farming-calc";
import { farmDocuments, farmScoutReportPages, farmScoutReports, farmScouts } from "@shared/schema";
import { db } from "./db";
import { draftFindings } from "./farming-scouting";

export type ScoutPerson = { id: string; emails: string[] };
export type MailFile = { filename: string; type: string; content: Buffer };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function plainText(text: string, html: string): string {
  const plain = text.trim();
  if (plain) return plain.slice(0, 100000);
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100000);
}

export function matchScout(fromEmail: string, body: string, scouts: ScoutPerson[]): { scoutId: string; address: string; forwarded: boolean } | null {
  const from = fromEmail.trim().toLowerCase();
  const direct = scouts.find((scout) => scout.emails.some((email) => email.toLowerCase() === from));
  if (direct) return { scoutId: direct.id, address: from, forwarded: false };
  if (!from.endsWith("@nashobawinery.com")) return null;
  const found = new Set<string>();
  const fromLines = body.match(/(?:^|\n)\s*From:\s*[^\n]*/gi) ?? [];
  for (const line of fromLines) {
    const email = line.match(EMAIL)?.[0]?.toLowerCase();
    if (email && email !== from) found.add(email);
  }
  const scout = scouts.find((person) => person.emails.some((email) => found.has(email.toLowerCase())));
  const address = scout?.emails.find((email) => found.has(email.toLowerCase()));
  if (!scout || !address) return null;
  return { scoutId: scout.id, address: address.toLowerCase(), forwarded: true };
}

export function dkimPasses(dkim: string, domain: string): boolean {
  const text = dkim.toLowerCase();
  return text.includes(`@${domain.toLowerCase()}`) && text.includes("pass");
}

export function unverifiedNote(dkim: string, fromEmail: string, forwarded: boolean): string | null {
  const domain = fromEmail.split("@")[1] ?? "";
  if (forwarded || !dkimPasses(dkim, domain)) return "Sender not verified. Check before confirming.";
  return null;
}

function sniff(content: Buffer): "application/pdf" | "image/jpeg" | "image/png" | null {
  if (content.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (content[0] === 0xff && content[1] === 0xd8) return "image/jpeg";
  if (content.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  return null;
}

export async function fileScoutEmail(input: {
  fromEmail: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  messageId: string | null;
  dkim: string;
  attachments: MailFile[];
}): Promise<{ handled: false } | { handled: true; status: number; body: Record<string, unknown> }> {
  const scouts = await db.select({ id: farmScouts.id, emails: farmScouts.emails, active: farmScouts.active }).from(farmScouts);
  const body = plainText(input.textBody, input.htmlBody);
  const match = matchScout(input.fromEmail, `${input.textBody}\n${body}`, scouts.filter((scout) => scout.active));
  if (!match) return { handled: false };
  const messageId = input.messageId?.trim() || null;
  if (messageId) {
    const [existing] = await db.select({ id: farmScoutReports.id }).from(farmScoutReports).where(eq(farmScoutReports.messageId, messageId.slice(0, 500)));
    if (existing) return { handled: true, status: 200, body: { message: "Scout email already filed", id: existing.id } };
  }
  const sent = new Date();
  const note = unverifiedNote(input.dkim, match.forwarded ? match.address : input.fromEmail, match.forwarded);
  const title = (input.subject || "Scout email").trim().slice(0, 300) || "Scout email";
  const saved = await db.transaction(async (tx) => {
    const [report] = await tx.insert(farmScoutReports).values({
      scoutId: match.scoutId,
      kind: "general",
      source: "email",
      title,
      reportDate: newYorkDate(sent),
      sentAt: sent,
      messageId: messageId?.slice(0, 500) ?? null,
      bodyText: body || null,
      importNote: note,
      status: "draft",
    }).returning({ id: farmScoutReports.id, updatedAt: farmScoutReports.updatedAt });
    let pageNumber = 1;
    for (const file of input.attachments) {
      if (file.content.length > 15 * 1024 * 1024) continue;
      const mime = sniff(file.content);
      if (!mime) continue;
      const [document] = await tx.insert(farmDocuments).values({
        kind: mime === "application/pdf" ? "other" : "photo",
        filename: file.filename.slice(0, 180) || "attachment",
        mimeType: mime,
        fileSize: file.content.length,
        content: file.content,
      }).returning({ id: farmDocuments.id });
      await tx.insert(farmScoutReportPages).values({ reportId: report.id, documentId: document.id, pageNumber });
      pageNumber += 1;
    }
    return report;
  });
  void draftFindings(saved.id, {
    updatedAt: saved.updatedAt.toISOString(),
    bodyText: body,
    title,
    reportDate: newYorkDate(sent),
    scoutId: match.scoutId,
  }).then((result) => {
    if (!result.ok) console.error("[Farming] scout finding draft failed");
  }).catch((error: unknown) => {
    console.error("[Farming] scout finding draft failed", error instanceof Error ? error.name : "Error");
  });
  return { handled: true, status: 200, body: { message: "Scout email filed", id: saved.id } };
}
