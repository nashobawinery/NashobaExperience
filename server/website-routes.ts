import { Router, type Request, type Response } from "express";
import path from "path";
import { readFile } from "fs/promises";
import OpenAI from "openai";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, pool } from "./db";
import { requireFeaturePermission } from "./rbac";
import { limitPerVisitor, withinLimit } from "./support-intake";
import { mediaWebsites, mediaWebsiteVersions } from "@shared/schema";
import { TEMPLATES, contentSchema, readRecipe, recipeOf, type WebsiteContent, type WebsiteState } from "@shared/website";
import { addDays, createEngine, isDate, nowInBolton } from "@shared/website-engine";
import { SITE_PATHS, buildPayload } from "@shared/website-payload";
import { websiteSeed, withVisitPages } from "./website-seed";
import { UserError, applyChange, changeSchema, clip, editRequest, readAiEdit } from "./website-edit";
import { loadFeeds } from "./website-feeds";
import { loadHours, withHours } from "./hours-routes";
import { guestDayNotes, hideHeldItems, keepOpenItems } from "@shared/hours";
import { loadPrivateHolds } from "./website-holds";
import { answer, askSetup } from "./website-ask";
import { DesignError, lookAtSite, readAddress } from "./website-design";
import { DESIGN_PROMPT, EDIT_PROMPT } from "./website-prompts";
import { changeShopCart, sendShopCart, sendShopCatalog, sendShopProduct } from "./website-shop";

const router = Router();
const API = "/api/media/website";
const SLUG = "main";
const KEEP_VERSIONS = 200;

const canView = requireFeaturePermission("media_center", "special_events", "view");
const canEdit = requireFeaturePermission("media_center", "special_events", "edit");

const CONFLICT = "Someone else just changed the website. The latest version has been loaded, so please try again.";

function fail(res: Response, error: any, what: string) {
  if (error instanceof UserError) return res.status(error.status).json({ error: error.message });
  if (error instanceof DesignError) return res.status(400).json({ error: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0]?.message || "Invalid request" });
  console.error(`[Website] ${what} failed:`, error);
  return res.status(500).json({ error: `${what} failed. Nothing was changed.` });
}
const userName = (req: Request): string => {
  const a = (req as any).session?.platformAuth;
  return [a?.firstName, a?.lastName].filter(Boolean).join(" ") || a?.email || "Staff";
};
const MODEL = () => process.env.WEBSITE_AI_MODEL || "gpt-4o-mini";
let ai: OpenAI | undefined;
function openai(): OpenAI {
  if (!process.env.OPENAI_API_KEY) throw new UserError("The AI isn't connected. Everything else on this page still works.", 503);
  return (ai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60_000, maxRetries: 1 }));
}
async function askJson(system: string, user: OpenAI.Chat.Completions.ChatCompletionUserMessageParam["content"], temperature = 0.2): Promise<any> {
  const r = await openai().chat.completions.create({ model: MODEL(), temperature, max_tokens: 4000, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
  try { return JSON.parse(r.choices[0]?.message?.content || ""); } catch { throw new UserError("The AI's answer wasn't usable. Please try again.", 502); }
}

// ==================== Setup ====================

/** Creates the tables if missing and loads the starting draft once. Safe to run on every start. */
export async function ensureWebsite(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_websites (
      id SERIAL PRIMARY KEY, slug VARCHAR(80) NOT NULL UNIQUE, draft_content JSONB NOT NULL, draft_version INTEGER NOT NULL DEFAULT 1,
      published_content JSONB, published_version INTEGER, published_at TIMESTAMP, published_by VARCHAR(255),
      created_at TIMESTAMP NOT NULL DEFAULT NOW(), updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_website_versions (
      id SERIAL PRIMARY KEY, site_id INTEGER NOT NULL, version INTEGER NOT NULL, source_version INTEGER NOT NULL, action VARCHAR(20) NOT NULL,
      content JSONB NOT NULL, summary TEXT NOT NULL, created_by VARCHAR(255), created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_website_versions_site ON media_website_versions(site_id);`);
  const [created] = await db.insert(mediaWebsites).values({ slug: SLUG, draftContent: contentSchema.parse(websiteSeed) }).onConflictDoNothing().returning();
  if (created) {
    await db.insert(mediaWebsiteVersions).values({ siteId: created.id, version: 1, sourceVersion: 1, action: "start", content: created.draftContent, summary: "Starting version" });
    return;
  }
  // A starting draft that nobody has changed or published picks up corrections made to the starting content.
  const site = await getSite(), seed = contentSchema.parse(websiteSeed);
  if (site.draftVersion !== 1 || site.publishedContent || stable(site.draftContent) === stable(seed)) return;
  const [fresh] = await db.update(mediaWebsites).set({ draftContent: seed }).where(and(eq(mediaWebsites.id, site.id), eq(mediaWebsites.draftVersion, 1))).returning();
  if (fresh) await db.update(mediaWebsiteVersions).set({ content: seed }).where(and(eq(mediaWebsiteVersions.siteId, site.id), eq(mediaWebsiteVersions.version, 1)));
}

type Site = typeof mediaWebsites.$inferSelect;
async function getSite(): Promise<Site> {
  const [site] = await db.select().from(mediaWebsites).where(eq(mediaWebsites.slug, SLUG));
  if (!site) throw new UserError("The website has not been set up yet. Restart the server and try again.", 404);
  return site;
}
/** Text and photos added to the starting content later still show on a site that was saved before them. */
const complete = (c: WebsiteContent): WebsiteContent => withVisitPages({ ...websiteSeed, ...c, text: { ...websiteSeed.text, ...c.text }, photo: { ...websiteSeed.photo, ...c.photo } });
/** The same content always gives the same text, whatever order the database returns the keys in. */
const stable = (v: any): string => (Array.isArray(v) ? `[${v.map(stable).join()}]` : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + stable(v[k])).join()}}` : JSON.stringify(v));

const toState = (s: Site): WebsiteState => ({
  content: complete(s.draftContent), draftVersion: s.draftVersion, publishedAt: s.publishedAt ? new Date(s.publishedAt).toISOString() : null, publishedBy: s.publishedBy,
  hasUnpublishedChanges: !s.publishedContent || stable(s.publishedContent) !== stable(s.draftContent), aiReady: !!process.env.OPENAI_API_KEY,
});

/** Saves the draft and its history together. If someone else saved first, nothing is changed. */
async function saveDraft(site: Site, expected: number, next: WebsiteContent, v: { action: string; summary: string; createdBy: string; sourceVersion?: number }): Promise<Site> {
  const content = contentSchema.parse(next);
  return db.transaction(async (tx) => {
    const [saved] = await tx.update(mediaWebsites).set({ draftContent: content, draftVersion: expected + 1, updatedAt: new Date() }).where(and(eq(mediaWebsites.id, site.id), eq(mediaWebsites.draftVersion, expected))).returning();
    if (!saved) throw new UserError(CONFLICT, 409);
    await tx.insert(mediaWebsiteVersions).values({ siteId: site.id, version: saved.draftVersion, sourceVersion: v.sourceVersion ?? saved.draftVersion, action: v.action, content, summary: v.summary.slice(0, 300), createdBy: v.createdBy });
    await tx.delete(mediaWebsiteVersions).where(and(eq(mediaWebsiteVersions.siteId, site.id), sql`${mediaWebsiteVersions.version} < ${saved.draftVersion - KEEP_VERSIONS}`));
    return saved;
  });
}

// ==================== Staff ====================

router.get(API, canView, async (_req, res) => {
  try { res.json(toState(await getSite())); } catch (e) { fail(res, e, "Loading the website"); }
});

/** Lets a signed-in editor replace photos on the website pages themselves. */
router.get(`${API}/editor`, canEdit, async (_req, res) => {
  try { res.json({ draftVersion: (await getSite()).draftVersion }); } catch (e) { fail(res, e, "Checking photo editing"); }
});

router.get(`${API}/history`, canView, async (_req, res) => {
  try {
    const v = mediaWebsiteVersions, site = await getSite();
    const rows = await db.select({ id: v.id, action: v.action, summary: v.summary, createdBy: v.createdBy, createdAt: v.createdAt }).from(v).where(eq(v.siteId, site.id)).orderBy(desc(v.version)).limit(60);
    res.json(rows);
  } catch (e) { fail(res, e, "Loading the history"); }
});

router.get(`${API}/preview`, canView, async (req, res) => {
  try {
    const c = await withHours(complete((await getSite()).draftContent)), t = String(req.query.template ?? ""), book = await loadHours();
    const now = nowInBolton();
    res.set("Cache-Control", "no-store").json(buildPayload(c, await loadFeeds(c), TEMPLATES[t] || c.custom.some((x) => x.id === t) ? t : undefined, now, book, await loadPrivateHolds(now.date, addDays(now.date, 20))));
  } catch (e) { fail(res, e, "Loading the preview"); }
});
const oneDay = async (c: WebsiteContent, req: Request, res: Response) => {
  if (!isDate(req.query.date)) throw new UserError("Choose a date");
  const date = String(req.query.date), book = await loadHours(), holds = (await loadPrivateHolds(date))[date] || [], plan = createEngine(c, await loadFeeds(c)).day(date);
  res.json({ ...plan, items: hideHeldItems(keepOpenItems(plan.items, book, date), holds), alerts: guestDayNotes(book, date, holds) });
};
router.get(`${API}/preview/day`, canView, async (req, res) => {
  try { await oneDay(await withHours(complete((await getSite()).draftContent)), req, res); } catch (e) { fail(res, e, "Loading that day"); }
});

router.post(`${API}/change`, canEdit, async (req, res) => {
  try {
    const { draftVersion, change } = z.object({ draftVersion: z.number().int(), change: changeSchema }).parse(req.body);
    const site = await getSite(), { next, summary } = applyChange(complete(site.draftContent), change);
    res.json({ message: summary, state: toState(await saveDraft(site, draftVersion, next, { action: change.type, summary, createdBy: userName(req) })) });
  } catch (e) { fail(res, e, "Saving"); }
});

router.post(`${API}/ai`, canEdit, async (req, res) => {
  try {
    const { draftVersion, instruction, viewing } = z.object({ draftVersion: z.number().int(), instruction: z.string().trim().min(3, "Say what you'd like to change").max(2000), viewing: z.string().max(60).optional() }).parse(req.body);
    if (!withinLimit("website-ai", 60, 60)) throw new UserError("The AI has been used a lot this hour. Please try again a little later.", 429);
    const site = await getSite(), c = complete(site.draftContent);
    const { message, next, changes, check } = readAiEdit(c, await askJson(EDIT_PROMPT, editRequest(c, instruction, viewing)), instruction);
    if (!changes.length) return res.json({ status: "question", message: message || "I couldn't find that on the site. Could you say it another way?" });
    const saved = await saveDraft(site, draftVersion, next, { action: "ai", summary: clip(instruction), createdBy: userName(req) });
    res.json({ status: "changed", message: message || "Done.", changes, checkNumbers: check, state: toState(saved) });
  } catch (e) { fail(res, e, "The change"); }
});

/** Makes a template from another website's address, a screenshot, or both. Only the style is used. */
const screenshot = z.string().max(6_000_000, "That picture is too large. Try a smaller screenshot.").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG or JPG picture");
router.post(`${API}/template`, canEdit, async (req, res) => {
  try {
    const b = z.object({ draftVersion: z.number().int(), address: z.string().trim().max(400).optional(), note: z.string().trim().max(600).optional(), screenshot: screenshot.optional() })
      .refine((x) => x.address || x.screenshot || x.note, "Paste a web address, add a screenshot, or describe the look you want").parse(req.body);
    openai();
    if (!withinLimit("website-template", 20, 60)) throw new UserError("Several templates have just been made. Please wait a while and try again.", 429);
    const site = await getSite(), c = complete(site.draftContent);
    if (c.custom.length >= 30) throw new UserError("There are already 30 made templates. Please remove one first.");
    if (b.address) readAddress(b.address); // a mistyped address is reported as it is
    let seen: { host: string; notes: string } | undefined;
    if (b.address)
      try { seen = await lookAtSite(b.address); } catch (e) {
        if (!b.screenshot) throw new UserError(`${e instanceof DesignError ? e.message : "We couldn't open that website."} You can take a screenshot of it, add it here, and try again.`);
      }
    const text = `${seen ? `EXAMPLE WEBSITE: ${seen.host}\nWHAT ITS STYLE SHEETS SAY\n${seen.notes}\n` : ""}${b.screenshot ? "A screenshot of the example is attached. Trust it over the style sheets.\n" : ""}${b.note ? `WHAT THE STAFF MEMBER WANTS: ${b.note}\n` : ""}Names already used: ${[...Object.values(TEMPLATES), ...c.custom.map((t) => t.recipe)].map((t) => t.name).join(", ")}`;
    const out = await askJson(DESIGN_PROMPT, b.screenshot ? [{ type: "text", text }, { type: "image_url", image_url: { url: b.screenshot } }] : text, 0.5);
    if (typeof out?.ground !== "string") throw new UserError("The AI's answer wasn't usable. Please try again.", 502);
    const id = `t${Date.now().toString(36)}`, recipe = readRecipe(out), next = structuredClone(c);
    next.custom.push({ id, from: seen?.host ?? (b.address ? "a screenshot" : b.screenshot ? "a screenshot" : "your description"), recipe });
    const saved = await saveDraft(site, b.draftVersion, next, { action: "template-new", summary: `Made the ${recipe.name.replace(/^The /, "")} template`, createdBy: userName(req) });
    res.json({ id, state: toState(saved) });
  } catch (e) { fail(res, e, "Making the template"); }
});

/** Adjusts a template in words. The five that come with the site are never altered: a changed copy is made instead. */
router.post(`${API}/template/adjust`, canEdit, async (req, res) => {
  try {
    const { draftVersion, id, request } = z.object({ draftVersion: z.number().int(), id: z.string().max(40), request: z.string().trim().min(3, "Say what you'd like to change").max(600) }).parse(req.body);
    if (!withinLimit("website-ai", 60, 60)) throw new UserError("The AI has been used a lot this hour. Please try again a little later.", 429);
    const site = await getSite(), c = complete(site.draftContent), mine = c.custom.find((t) => t.id === id);
    if (!mine && !TEMPLATES[id]) throw new UserError("That template no longer exists.");
    const from = recipeOf(c, id);
    const out = await askJson(DESIGN_PROMPT, `This is a template already in use. Change only what is asked and repeat every other value exactly, the name included.\nTEMPLATE\n${JSON.stringify(from)}\nREQUEST\n${request}`);
    const recipe = readRecipe(out, from), next = structuredClone(c);
    let newId = id;
    if (mine) next.custom.find((t) => t.id === id)!.recipe = { ...recipe, name: from.name };
    else {
      newId = `t${Date.now().toString(36)}`;
      next.custom.push({ id: newId, from: from.name, recipe: { ...recipe, name: `${from.name}, changed`.slice(0, 40) } });
      if (c.template === id) next.template = newId;
    }
    const saved = await saveDraft(site, draftVersion, next, { action: "template-edit", summary: `Changed the ${from.name.replace(/^The /, "")} look: ${clip(request)}`, createdBy: userName(req) });
    res.json({ id: newId, state: toState(saved) });
  } catch (e) { fail(res, e, "Changing the template"); }
});

/** Puts an earlier version back into the draft. Used by Undo, History and "Back to the live version". */
router.post(`${API}/restore`, canEdit, async (req, res) => {
  try {
    const { draftVersion, target } = z.object({ draftVersion: z.number().int(), target: z.union([z.literal("previous"), z.literal("live"), z.number().int()]) }).parse(req.body);
    const site = await getSite(), v = mediaWebsiteVersions;
    const find = async (version: number) => (await db.select().from(v).where(and(eq(v.siteId, site.id), eq(v.version, version))).limit(1))[0];
    let content: WebsiteContent, sourceVersion: number | undefined, summary: string;
    if (target === "live") {
      if (!site.publishedContent) throw new UserError("The website hasn't been published yet.");
      content = site.publishedContent; sourceVersion = site.publishedVersion ?? undefined; summary = "Went back to the live version";
    } else {
      // sourceVersion remembers where restored content came from, so pressing Undo twice goes back two changes.
      const row = target === "previous" ? await find(((await find(site.draftVersion))?.sourceVersion ?? site.draftVersion) - 1) : (await db.select().from(v).where(and(eq(v.siteId, site.id), eq(v.id, target))).limit(1))[0];
      if (!row) throw new UserError("There is nothing earlier to go back to.");
      content = row.content; sourceVersion = row.sourceVersion; summary = target === "previous" ? "Undid the last change" : `Restored: ${row.summary}`;
    }
    res.json({ message: summary, state: toState(await saveDraft(site, draftVersion, content, { action: "restore", summary, sourceVersion, createdBy: userName(req) })) });
  } catch (e) { fail(res, e, "Going back"); }
});

router.post(`${API}/publish`, canEdit, async (req, res) => {
  try {
    const { draftVersion } = z.object({ draftVersion: z.number().int() }).parse(req.body);
    const site = await getSite();
    if (site.draftVersion !== draftVersion) throw new UserError(CONFLICT, 409);
    const [saved] = await db.update(mediaWebsites).set({ publishedContent: site.draftContent, publishedVersion: draftVersion, publishedAt: new Date(), publishedBy: userName(req) }).where(and(eq(mediaWebsites.id, site.id), eq(mediaWebsites.draftVersion, draftVersion))).returning();
    if (!saved) throw new UserError(CONFLICT, 409);
    res.json({ state: toState(saved) });
  } catch (e) { fail(res, e, "Publishing"); }
});

// ==================== Public ====================

const live = async (): Promise<WebsiteContent> => {
  const c = (await getSite()).publishedContent;
  if (!c) throw new UserError("Not published yet", 404);
  return withHours(complete(c));
};
router.get("/api/public/website", async (_req, res) => {
  try { const c = await live(), book = await loadHours(), now = nowInBolton(); res.set("Cache-Control", "no-cache").json(buildPayload(c, await loadFeeds(c), undefined, now, book, await loadPrivateHolds(now.date, addDays(now.date, 20)))); } catch (e) { fail(res, e, "Loading the website"); }
});
router.get("/api/public/website/day", async (req, res) => {
  try { await oneDay(await live(), req, res); } catch (e) { fail(res, e, "Loading that day"); }
});

const askSchema = z.object({ site: z.enum(["winery", "js"]), history: z.array(z.object({ me: z.boolean(), text: z.string().trim().min(1).max(1500) })).min(1).max(10).refine((h) => h[h.length - 1].me && h.every((t) => !t.me || t.text.length <= 500), "Please ask a shorter question") });
router.get("/api/public/website/shop", sendShopCatalog);
router.get("/api/public/website/shop/item/:handle", sendShopProduct);
router.get("/api/public/website/shop/cart", sendShopCart);
router.post("/api/public/website/shop/cart", changeShopCart);

router.post("/api/public/website/ask", limitPerVisitor("website-ask", 20, 10), async (req, res) => {
  const sorry = "Sorry, I can’t answer just now. Please email support@nashobawinery.com.";
  try {
    const { site, history } = askSchema.parse(req.body);
    if (!withinLimit("website-ask-all", 600, 60)) return res.status(429).json({ error: sorry });
    // Staff can try the Ask box in the preview before the site is live.
    const c = await live().catch(async (e) => { if ((req as any).session?.platformAuth) return withHours(complete((await getSite()).draftContent)); throw e; });
    const now = nowInBolton();
    res.json(await answer(openai(), MODEL(), askSetup(c, await loadFeeds(c), site, now, await loadHours(), await loadPrivateHolds(now.date, addDays(now.date, 13))), history));
  } catch (e) {
    if (e instanceof z.ZodError) return res.status(400).json({ error: e.issues[0]?.message || sorry });
    if (!(e instanceof UserError)) console.error("[Website] Ask failed:", (e as Error).message);
    res.status(503).json({ error: sorry });
  }
});

// The pages themselves: /nashoba, /nashoba/tour, /nashoba/store, /js-restaurant, /js-restaurant/dinner and so on.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
async function sendSitePage(req: Request, res: Response, place: "winery" | "js", id: string) {
  const html = await readFile(path.join(process.cwd(), "public", "website", "index.html"), "utf8");
  const c = await live().catch(() => null);
  const shop = place === "winery" && (id === "store" || id.startsWith("store/"));
  const reserve = place === "js" && id === "reserve";
  const a = !shop && !reserve && c && Object.prototype.hasOwnProperty.call(c.activities, id) ? c.activities[id] : undefined;
  const name = place === "js" ? "J’s Restaurant at Nashoba Winery" : "Nashoba Valley Winery | Bolton, Massachusetts";
  const title = shop ? `Shop | ${name.split(" | ")[0]}` : reserve ? `Reserve a table | ${name.split(" | ")[0]}` : a ? `${a.title} | ${name.split(" | ")[0]}` : name;
  const about = shop ? "Wines, spirits, beer, cider, gifts and more from Nashoba Valley Winery." : reserve ? (c?.text["js.reserve"] || "Reserve a table at J’s Restaurant.") : a?.short || c?.text[place === "js" ? "js.intro" : "home.intro"] || "";
  const image = a?.photo.src || (place === "js" ? "/website/img/farmhouse.jpg" : "/website/img/aerialfall.jpg");
  const pathId = shop || reserve ? id : id && a ? id : "";
  const head = `<title>${esc(title)}</title>\n<meta name="description" content="${esc(about)}">\n<meta property="og:title" content="${esc(title)}">\n<meta property="og:description" content="${esc(about)}">\n<meta property="og:image" content="https://nashobawinery.org${esc(image)}">\n<link rel="canonical" href="https://nashobawinery.org${SITE_PATHS[place]}${pathId ? "/" + pathId : ""}">\n${c ? "" : '<meta name="robots" content="noindex">\n'}`;
  res.set("Cache-Control", "no-cache").type("html").send(html.replace(/<title>[\s\S]*?(?=<meta name="viewport")/, () => head));
}
for (const place of ["winery", "js"] as const)
  router.get([SITE_PATHS[place], `${SITE_PATHS[place]}/:page`], async (req, res) => {
    try { await sendSitePage(req, res, place, String((req.params as Record<string, string>).page ?? "")); }
    catch (e) { fail(res, e, "Loading the page"); }
  });
router.get("/nashoba/store/:item", async (req, res) => {
  try { await sendSitePage(req, res, "winery", `store/${String(req.params.item || "")}`); }
  catch (e) { fail(res, e, "Loading the page"); }
});

export default router;
