import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "./db";
import { requireFeaturePermission } from "./rbac";
import { applyHoursBook, closedNotice, dayHours, departmentHoursOn, hoursBookSchema, hoursSeed, keepOpenItems, withCurrentJsHours, type HoursBook } from "@shared/hours";
import { isDate, nowInBolton } from "@shared/website-engine";
import type { WebsiteContent } from "@shared/website";

const router = Router();
const canView = requireFeaturePermission("media_center", "special_events", "view");
const canEdit = requireFeaturePermission("media_center", "special_events", "edit");

function fail(res: Response, error: any, what: string) {
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0]?.message || "Invalid request" });
  console.error(`[Hours] ${what} failed:`, error);
  return res.status(500).json({ error: `${what} failed. Nothing was changed.` });
}
const userName = (req: Request): string => {
  const a = (req as any).session?.platformAuth;
  return [a?.firstName, a?.lastName].filter(Boolean).join(" ") || a?.email || "Staff";
};

export async function ensureHours(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_hours (
      id SERIAL PRIMARY KEY, slug VARCHAR(80) NOT NULL UNIQUE, content JSONB NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(), updated_by VARCHAR(255)
    );`);
  await pool.query(`INSERT INTO media_hours (slug, content) VALUES ('main', $1::jsonb) ON CONFLICT (slug) DO NOTHING`, [JSON.stringify(hoursSeed)]);
}

export async function loadHours(): Promise<HoursBook> {
  await ensureHours();
  const { rows } = await pool.query(`SELECT content FROM media_hours WHERE slug = 'main' LIMIT 1`);
  const book = hoursBookSchema.parse(rows[0]?.content ?? hoursSeed), next = withCurrentJsHours(book);
  if (next !== book) await pool.query(`UPDATE media_hours SET content = $1::jsonb, updated_at = NOW() WHERE slug = 'main'`, [JSON.stringify(next)]);
  return next;
}

export async function withHours(c: WebsiteContent): Promise<WebsiteContent> {
  return applyHoursBook(c, await loadHours());
}

export async function jsClosedNotice(locationName: string | null | undefined, date: string): Promise<string | null> {
  if (!isDate(date)) return null;
  return closedNotice(await loadHours(), locationName, date);
}

export async function departmentClosedWhy(department: string | null | undefined, date = nowInBolton().date): Promise<string | null> {
  return departmentHoursOn(await loadHours(), department, date).why;
}

export async function withDepartmentHours<T extends { department: string }>(rows: T[], date = nowInBolton().date) {
  const book = await loadHours();
  return rows.map((row) => {
    const hours = departmentHoursOn(book, row.department, date);
    return { ...row, closed: !hours.required, closedWhy: hours.why };
  });
}

router.get("/api/media/hours", canView, async (_req, res) => {
  try { res.json({ content: await loadHours() }); } catch (e) { fail(res, e, "Loading hours"); }
});

router.put("/api/media/hours", canEdit, async (req, res) => {
  try {
    const content = hoursBookSchema.parse(req.body?.content ?? req.body);
    await ensureHours();
    await pool.query(`UPDATE media_hours SET content = $1::jsonb, updated_at = NOW(), updated_by = $2 WHERE slug = 'main'`, [JSON.stringify(content), userName(req)]);
    res.json({ content });
  } catch (e) { fail(res, e, "Saving hours"); }
});

router.get("/api/media/hours/day", canView, async (req, res) => {
  try {
    if (!isDate(req.query.date)) return res.status(400).json({ error: "Choose a date" });
    res.json({ date: req.query.date, locations: dayHours(await loadHours(), String(req.query.date)) });
  } catch (e) { fail(res, e, "Loading that day"); }
});

router.get("/api/public/hours", async (_req, res) => {
  try { res.set("Cache-Control", "no-cache").json({ content: await loadHours() }); } catch (e) { fail(res, e, "Loading hours"); }
});

router.get("/api/public/hours/day", async (req, res) => {
  try {
    if (!isDate(req.query.date)) return res.status(400).json({ error: "Choose a date" });
    res.set("Cache-Control", "no-cache").json({ date: req.query.date, locations: dayHours(await loadHours(), String(req.query.date)) });
  } catch (e) { fail(res, e, "Loading that day"); }
});

router.get("/api/media/hours/js-closed", async (req, res) => {
  try {
    if (!(req as any).session?.platformAuth?.platformUserId) return res.status(401).json({ error: "Not authenticated" });
    const date = String(req.query.date ?? ""), location = String(req.query.location ?? "");
    const message = await jsClosedNotice(location, date);
    res.json({ closed: !!message, message });
  } catch (e) { fail(res, e, "Checking that date"); }
});

export { keepOpenItems };
export default router;
