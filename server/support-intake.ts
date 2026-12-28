import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { supportSource } from "@shared/support-sources";

/** Makes typed text safe to place inside an HTML email, so it shows as text and never as links or images. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Shortens first, then escapes, so a cut never lands inside an escaped character. */
export const escapeClipped = (value: string | null | undefined, max: number): string =>
  escapeHtml((value ?? "").slice(0, max)) + ((value?.length ?? 0) > max ? "..." : "");

// ==================== Reading a public message ====================

const oneLine = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() || undefined : v ?? undefined), z.string().max(max).optional());

const publicRequestSchema = z.object({
  name: oneLine(150),
  email: oneLine(200).refine((v) => !v || z.string().email().safeParse(v).success, "Please check the email address"),
  subject: oneLine(300).refine(Boolean, "Subject and initial message are required"),
  initialMessage: z.string({ required_error: "Subject and initial message are required" }).trim().min(1, "Subject and initial message are required").max(6000, "Please keep the message under 6,000 characters"),
  metadata: z.object({ phone: oneLine(40), source: z.string().max(40).optional() }).partial().nullish(),
});

export type PublicSupportRequest = { name: string | null; email: string | null; phone: string | null; subject: string; message: string; source: string };

export function readPublicRequest(body: unknown): { ok: true; data: PublicSupportRequest } | { ok: false; message: string } {
  const r = publicRequestSchema.safeParse(body);
  if (!r.success) return { ok: false, message: r.error.issues[0]?.message || "Please check the form" };
  const { name, email, subject, initialMessage, metadata } = r.data;
  // An unknown page is saved as the chat widget, as before. A web form can't claim to be an email or a phone call.
  const source = metadata?.source && supportSource(metadata.source) ? metadata.source : "widget";
  return { ok: true, data: { name: name ?? null, email: email ?? null, phone: metadata?.phone ?? null, subject: subject!, message: initialMessage, source } };
}

// ==================== Limits ====================

const MINUTE = 60_000;
const hits = new Map<string, number[]>();

/** True while `key` has been used no more than `max` times in the last `minutes`. Kept in memory, so it resets when the server restarts. */
export function withinLimit(key: string, max: number, minutes: number, now = Date.now()): boolean {
  if (hits.size > 5000) hits.forEach((times, k) => { if (now - times[times.length - 1] > 60 * MINUTE) hits.delete(k); });
  const recent = (hits.get(key) ?? []).filter((t) => now - t < minutes * MINUTE);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** The visitor's own address. On Render, req.ip is a shared proxy, which would count every guest as one person. */
const visitor = (req: Request): string =>
  (req.get("cf-connecting-ip") || req.get("x-forwarded-for")?.split(",")[0] || req.ip || "unknown").trim();

export const limitPerVisitor = (name: string, max: number, minutes: number) => (req: Request, res: Response, next: NextFunction) => {
  if (withinLimit(`${name}:${visitor(req)}`, max, minutes)) return next();
  res.status(429).json({ message: "You've sent several messages already. Please wait a few minutes, or email support@nashobawinery.com." });
};

/** A receipt goes to whatever address was typed, so receipts are limited per address and overall. The ticket itself is always kept. */
export const mayEmailReceipt = (email: string): boolean =>
  withinLimit(`receipt:${email.toLowerCase()}`, 3, 60) && withinLimit("receipts", 60, 60);
