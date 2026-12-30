import { Router, type Request, type Response } from "express";
import path from "path";
import { readFile } from "fs/promises";
import OpenAI from "openai";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "./db";
import { requireFeaturePermission } from "./rbac";
import { mediaEventBooks, mediaEventBookVersions } from "@shared/schema";
import {
  EVENT_BOOK_SLUG,
  EVENT_PAGE_SLUG,
  EVENT_WHY_SLUG,
  eventBookContentSchema,
  type EventBookContent,
  type EventBookState,
} from "@shared/event-book";
import { SYSTEM_PROMPT, buildRequest, compareBooks, correctionRequest, fingerprint, readReply, requestWords, unexpectedNumbers, type EventBookRequest } from "./event-book-edit";
import { eventBookSeed } from "./event-book-seed";
import { hasWhy, withWhy } from "./event-book-why";

const router = Router();
const API = "/api/media/event-book";

const canView = requireFeaturePermission("media_center", "special_events", "view");
const canEdit = requireFeaturePermission("media_center", "special_events", "edit");

class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
const CONFLICT = "Someone else just changed the book. The latest version has been loaded, so please try again.";

function fail(res: Response, error: any, what: string) {
  if (error instanceof UserError) return res.status(error.status).json({ error: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0]?.message || "Invalid request" });
  console.error(`[Event Book] ${what} failed:`, error);
  return res.status(500).json({ error: `${what} failed. Nothing was changed.` });
}

function userName(req: Request): string {
  const a = (req as any).session?.platformAuth;
  return [a?.firstName, a?.lastName].filter(Boolean).join(" ") || a?.email || "Staff";
}

// ==================== Setup ====================

/** Creates the tables if missing and loads the starting draft once. Safe to run on every start. */
export async function ensureEventBook(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_event_books (
      id SERIAL PRIMARY KEY,
      slug VARCHAR(80) NOT NULL UNIQUE,
      draft_content JSONB NOT NULL,
      draft_version INTEGER NOT NULL DEFAULT 1,
      published_content JSONB,
      published_version INTEGER,
      published_at TIMESTAMP,
      published_by VARCHAR(255),
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_event_book_versions (
      id SERIAL PRIMARY KEY,
      book_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      source_version INTEGER NOT NULL,
      action VARCHAR(20) NOT NULL,
      content JSONB NOT NULL,
      summary TEXT NOT NULL,
      instruction TEXT,
      created_by VARCHAR(255),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_event_book_versions_book ON media_event_book_versions(book_id);`);

  const [created] = await db
    .insert(mediaEventBooks)
    .values({ slug: EVENT_BOOK_SLUG, draftContent: eventBookContentSchema.parse(withWhy(eventBookSeed)) })
    .onConflictDoNothing()
    .returning();
  if (created) {
    await db.insert(mediaEventBookVersions).values({
      bookId: created.id,
      version: 1,
      sourceVersion: 1,
      action: "start",
      content: created.draftContent,
      summary: "Starting version",
    });
    return;
  }
  const book = await getBook();
  if (!hasWhy(book.draftContent)) {
    try {
      await saveDraft(book, book.draftVersion, withWhy(book.draftContent), { action: "start", summary: "Added the Why Nashoba page", createdBy: "Setup" });
    } catch (err) {
      if (!(err instanceof UserError)) throw err; // another copy of the server just added it
    }
  }
}

type Book = typeof mediaEventBooks.$inferSelect;

async function getBook(): Promise<Book> {
  const [book] = await db.select().from(mediaEventBooks).where(eq(mediaEventBooks.slug, EVENT_BOOK_SLUG));
  if (!book) throw new UserError("The event book has not been set up yet. Restart the server and try again.", 404);
  return book;
}

/** Old default wording still on a saved book picks up the public names. Staff edits stay as they are. */
function withGuestNames(content: EventBookContent): EventBookContent {
  const swap = (s: string) => s
    .replaceAll("Weddings and private events in five places on our farm", "Weddings and Private Functions in five places on our farm")
    .replaceAll("Five places for weddings and private events", "Five places for weddings and Private Functions");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return swap(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(content) as EventBookContent;
}

function toState(book: Book): EventBookState {
  return {
    content: withGuestNames(book.draftContent),
    draftVersion: book.draftVersion,
    publishedAt: book.publishedAt ? new Date(book.publishedAt).toISOString() : null,
    publishedBy: book.publishedBy,
    hasUnpublishedChanges: !book.publishedContent || fingerprint(book.draftContent) !== fingerprint(book.publishedContent),
    aiReady: Boolean(process.env.OPENAI_API_KEY),
  };
}

/** Saves a new draft plus a history entry, and refuses if the draft moved since `fromVersion`. */
async function saveDraft(
  book: Book,
  fromVersion: number,
  content: EventBookContent,
  entry: { action: string; summary: string; instruction?: string; createdBy: string; sourceVersion?: number },
): Promise<Book> {
  const valid = eventBookContentSchema.parse(content);
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(mediaEventBooks)
      .set({ draftContent: valid, draftVersion: fromVersion + 1, updatedAt: new Date() })
      .where(and(eq(mediaEventBooks.id, book.id), eq(mediaEventBooks.draftVersion, fromVersion)))
      .returning();
    if (!updated) throw new UserError(CONFLICT, 409);
    await tx.insert(mediaEventBookVersions).values({ bookId: book.id, version: updated.draftVersion, sourceVersion: updated.draftVersion, content: valid, ...entry });
    return updated;
  });
}

// ==================== AI ====================

async function askAi(content: EventBookContent, request: EventBookRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new UserError("AI is not set up on this server: OPENAI_API_KEY is missing.", 503);
  const openai = new OpenAI({ apiKey, timeout: 90_000, maxRetries: 1 });
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildRequest(content, request) },
  ];
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string;
    try {
      const r = await openai.chat.completions.create({
        model: process.env.EVENT_BOOK_AI_MODEL || "gpt-4o-mini",
        messages,
        response_format: { type: "json_object" },
      });
      raw = r.choices[0]?.message?.content || "{}";
    } catch (err: any) {
      console.error("[Event Book] AI request failed:", err?.message);
      throw new UserError("The AI service didn't answer. Nothing was changed. Please try again in a minute.", 502);
    }
    const reply = readReply(content, raw);
    if (reply.kind !== "unusable") return reply;
    problem = reply.problem;
    messages.push({ role: "assistant", content: raw }, { role: "user", content: correctionRequest(problem) });
  }
  console.error("[Event Book] AI reply rejected twice:", problem);
  throw new UserError("The AI's answer didn't fit the book, so nothing was changed. Try a simpler request, one change at a time.", 422);
}

// ==================== Staff API ====================

router.get(API, canView, async (_req, res) => {
  try {
    res.set("Cache-Control", "no-store").json(toState(await getBook()));
  } catch (e) {
    fail(res, e, "Loading the book");
  }
});

router.get(`${API}/editor`, canEdit, async (_req, res) => {
  try {
    res.json({ draftVersion: (await getBook()).draftVersion });
  } catch (e) {
    fail(res, e, "Checking photo editing");
  }
});

/** Swaps one photo on the draft. The page keeps the same frame, so the new photo uses the same crop. */
router.post(`${API}/photo`, canEdit, async (req, res) => {
  try {
    const body = z.object({
      draftVersion: z.number().int(),
      path: z.string().max(80),
      image: z.string().regex(/^\/api\/media-library\/[\w-]+\/file$/, "Choose a photo from the Media Library"),
      alt: z.string().trim().min(1).max(200),
    }).parse(req.body);
    const book = await getBook();
    if (book.draftVersion !== body.draftVersion) throw new UserError(CONFLICT, 409);
    const next = structuredClone(book.draftContent) as EventBookContent;
    const [pageId, slot, a, b] = body.path.split("|");
    const page = next.pages.find((p) => p.id === pageId);
    const photo = { image: body.image, alt: body.alt };
    if (!page) throw new UserError("That photo can't be changed here.");
    if (slot === "photo" && (page.kind === "cover" || page.kind === "photo")) page.photo = photo;
    else if (slot === "photos" && page.kind === "two-photos" && page.photos[Number(a)]) page.photos[Number(a)] = photo;
    else if (slot === "block" && page.kind === "text") {
      const block = page.blocks[Number(a)];
      if (!block || block.type !== "photos" || !block.photos[Number(b)]) throw new UserError("That photo can't be changed here.");
      block.photos[Number(b)] = photo;
    } else throw new UserError("That photo can't be changed here.");
    const saved = await saveDraft(book, body.draftVersion, next, { action: "photo", summary: "Changed a photo", createdBy: userName(req) });
    res.json({ message: "Changed a photo", state: toState(saved) });
  } catch (e) {
    fail(res, e, "Changing the photo");
  }
});

router.get(`${API}/history`, canView, async (_req, res) => {
  try {
    const book = await getBook();
    const columns = {
      id: mediaEventBookVersions.id,
      action: mediaEventBookVersions.action,
      summary: mediaEventBookVersions.summary,
      instruction: mediaEventBookVersions.instruction,
      createdBy: mediaEventBookVersions.createdBy,
      createdAt: mediaEventBookVersions.createdAt,
    };
    res.json(
      await db.select(columns).from(mediaEventBookVersions).where(eq(mediaEventBookVersions.bookId, book.id)).orderBy(desc(mediaEventBookVersions.id)).limit(50),
    );
  } catch (e) {
    fail(res, e, "Loading the history");
  }
});

const aiBody = z.object({
  instruction: z.string().trim().min(3, "Type the change you want").max(2000, "Please keep the request under 2,000 characters"),
  answers: z.array(z.object({ question: z.string().max(600), answer: z.string().trim().min(1).max(1000) })).max(4).optional(),
  viewing: z.array(z.string().max(40)).max(2).optional(),
  draftVersion: z.number().int(),
  photoUrl: z.string().regex(/^\/api\/media-library\/[\w-]+\/file$/, "Choose a photo from the Media Library").optional(),
});

router.post(`${API}/ai`, canEdit, async (req, res) => {
  try {
    const { draftVersion, ...request } = aiBody.parse(req.body);
    const book = await getBook();
    if (book.draftVersion !== draftVersion) throw new UserError(CONFLICT, 409);
    const result = await askAi(book.draftContent, request);
    if (result.kind === "question") return res.json({ status: "question", message: result.question, suggestions: result.suggestions });
    const changes = compareBooks(book.draftContent, result.next);
    if (!changes.length) return res.json({ status: "question", message: "I didn't find anything to change. What would you like it to say?", suggestions: [] });
    const saved = await saveDraft(book, draftVersion, result.next, { action: "ai", summary: result.summary, instruction: requestWords(request), createdBy: userName(req) });
    res.json({
      status: "changed",
      message: result.summary,
      changes,
      checkNumbers: unexpectedNumbers(book.draftContent, changes, requestWords(request)),
      state: toState(saved),
    });
  } catch (e) {
    fail(res, e, "The change");
  }
});

/** Puts an earlier version back into the draft. Used by Undo, History and "Back to the live version". */
router.post(`${API}/restore`, canEdit, async (req, res) => {
  try {
    const { draftVersion, target } = z
      .object({ draftVersion: z.number().int(), target: z.union([z.literal("previous"), z.literal("live"), z.number().int()]) })
      .parse(req.body);
    const book = await getBook();
    const v = mediaEventBookVersions;
    const findVersion = async (version: number) =>
      (await db.select().from(v).where(and(eq(v.bookId, book.id), eq(v.version, version))).limit(1))[0];

    let content: EventBookContent;
    let sourceVersion: number;
    let summary: string;
    if (target === "live") {
      if (!book.publishedContent || !book.publishedVersion) throw new UserError("The book hasn't been published yet.");
      content = book.publishedContent;
      sourceVersion = (await findVersion(book.publishedVersion))?.sourceVersion ?? book.publishedVersion;
      summary = "Went back to the live version";
    } else {
      // sourceVersion remembers where restored content came from, so pressing Undo twice goes back two changes.
      const row =
        target === "previous"
          ? await findVersion(((await findVersion(book.draftVersion))?.sourceVersion ?? book.draftVersion) - 1)
          : (await db.select().from(v).where(and(eq(v.bookId, book.id), eq(v.id, target))).limit(1))[0];
      if (!row) throw new UserError("There is nothing earlier to go back to.");
      content = row.content;
      sourceVersion = row.sourceVersion;
      summary = target === "previous" ? "Undid the last change" : `Restored: ${row.summary}`;
    }
    // Versions from before the Why Nashoba page existed keep today's copy of it.
    const saved = await saveDraft(book, draftVersion, withWhy(content, book.draftContent), { action: "restore", summary, sourceVersion, createdBy: userName(req) });
    res.json({ message: summary, state: toState(saved) });
  } catch (e) {
    fail(res, e, "Going back");
  }
});

router.post(`${API}/publish`, canEdit, async (req, res) => {
  try {
    const { draftVersion } = z.object({ draftVersion: z.number().int() }).parse(req.body);
    const book = await getBook();
    const [saved] = await db
      .update(mediaEventBooks)
      .set({ publishedContent: book.draftContent, publishedVersion: draftVersion, publishedAt: new Date(), publishedBy: userName(req) })
      .where(and(eq(mediaEventBooks.id, book.id), eq(mediaEventBooks.draftVersion, draftVersion)))
      .returning();
    if (!saved || book.draftVersion !== draftVersion) throw new UserError(CONFLICT, 409);
    res.json({ state: toState(saved) });
  } catch (e) {
    fail(res, e, "Publishing");
  }
});

// ==================== Public ====================

router.get("/api/public/event-book", async (_req, res) => {
  try {
    const book = await getBook();
    if (!book.publishedContent) return res.status(404).json({ error: "Not published yet" });
    res.set("Cache-Control", "no-cache").json({ content: withGuestNames(book.publishedContent) });
  } catch (e) {
    fail(res, e, "Loading the book");
  }
});

// The flip book: https://nashobawinery.org/celebrate
router.get(`/${EVENT_BOOK_SLUG}`, (_req, res) => {
  res.set("Cache-Control", "no-cache").sendFile(path.join(process.cwd(), "public", "event-book", "index.html"));
});

// The web page: https://nashobawinery.org/private-events
router.get(`/${EVENT_PAGE_SLUG}`, (_req, res) => {
  res.set("Cache-Control", "no-cache").sendFile(path.join(process.cwd(), "public", "event-book", "page.html"));
});

// The promotional page: https://nashobawinery.org/why-nashoba
// It is the same file as the web page, which shows the "why" pages at this address. Only the title and sharing details differ.
const WHY_HEAD = `<title>Why Nashoba | Nashoba Valley Winery</title>
<meta name="description" content="Why couples, families and companies celebrate at Nashoba Valley Winery in Bolton, Massachusetts.">
<meta property="og:title" content="Why celebrate at Nashoba">
<meta property="og:description" content="A family-owned farm, winery, distillery and brewery with an award-winning restaurant in Bolton, MA.">
<meta property="og:image" content="https://nashobawinery.org/event-book/img/sunset.jpg">
<meta property="og:url" content="https://nashobawinery.org/${EVENT_WHY_SLUG}">`;
router.get(`/${EVENT_WHY_SLUG}`, async (_req, res) => {
  try {
    const page = await readFile(path.join(process.cwd(), "public", "event-book", "page.html"), "utf8");
    res.set("Cache-Control", "no-cache").type("html").send(page.replace(/<title>[\s\S]*?(?=<meta name="viewport")/, () => `${WHY_HEAD}\n`));
  } catch (e) {
    fail(res, e, "Loading the page");
  }
});

export default router;
