import { z } from "zod";
import {
  activitySchema, applyEdit, applyPhoto, closingSchema, contentSchema, editableText, recipeOf, specialSchema, type WebsiteContent,
} from "@shared/website";
import { nowInBolton } from "@shared/website-engine";
import { websiteSeed } from "./website-seed";

/** How changes are made to the website's content, whether by hand or by the AI. Nothing here touches the database. */
export class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Every change made by hand comes through here: one line of text, one photo, the template, or a list from a form. */
const shape = contentSchema._def.schema.shape;
export const changeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("edit"), path: z.string().max(90), value: z.string().max(1800) }),
  z.object({ type: z.literal("photo"), path: z.string().max(90), src: z.string().max(400), alt: z.string().max(200) }),
  z.object({ type: z.literal("template"), id: z.string().max(40) }),
  z.object({ type: z.literal("remove-template"), id: z.string().max(40) }),
  z.object({ type: z.literal("activity"), id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/), activity: activitySchema }),
  z.object({ type: z.literal("remove-activity"), id: z.string().max(40) }),
  z.object({ type: z.literal("hours"), hours: shape.hours, holidays: shape.holidays, closings: shape.closings, special: shape.special }),
  z.object({ type: z.literal("menus"), menus: shape.menus }),
  z.object({ type: z.literal("facts"), facts: shape.facts }),
]);
export const clip = (s: string) => (s.length > 70 ? s.slice(0, 67) + "…" : s);

export function applyChange(c: WebsiteContent, x: z.infer<typeof changeSchema>): { next: WebsiteContent; summary: string } {
  let next: WebsiteContent = structuredClone(c), summary: string;
  switch (x.type) {
    case "edit":
      if (!(x.path in editableText(c))) throw new UserError("That part of the page can't be edited here.");
      next = applyEdit(c, x.path, x.value.trim()); summary = x.value.trim() ? `Changed words to “${clip(x.value.trim())}”` : "Removed a line"; break;
    case "photo": next = applyPhoto(c, x.path, { src: x.src, alt: x.alt }); summary = "Changed a photo"; break;
    case "template": next.template = x.id; summary = `Switched to the ${recipeOf(c, x.id).name.replace(/^The /, "")} template`; break;
    case "remove-template":
      if (c.template === x.id) throw new UserError("That template is in use. Choose another one first.");
      next.custom = c.custom.filter((t) => t.id !== x.id); summary = "Removed a template"; break;
    case "activity": summary = `${c.activities[x.id] ? "Updated" : "Added"} ${x.activity.title}`; next.activities[x.id] = x.activity; break;
    case "remove-activity":
      if (websiteSeed.activities[x.id]) throw new UserError("This activity is part of the site's layout. To hide it from the calendar, remove its hours.");
      delete next.activities[x.id]; next.hours = c.hours.filter((h) => h.activity !== x.id); summary = "Removed an activity"; break;
    case "hours": Object.assign(next, { hours: x.hours, holidays: x.holidays, closings: x.closings, special: x.special }); summary = "Updated hours and closings"; break;
    case "menus": next.menus = x.menus; summary = "Updated the menu links"; break;
    case "facts": next.facts = x.facts; summary = "Updated what the Ask box knows"; break;
  }
  return { next, summary };
}

export const editRequest = (c: WebsiteContent, instruction: string, viewing?: string) =>
  `Today is ${nowInBolton().date}. The staff member is looking at: ${viewing || "the winery home page"}.\n\nTEXT ON THE SITE\n${JSON.stringify(editableText(c))}\n\nCLOSINGS ALREADY SET\n${JSON.stringify(c.closings)}\n\nREQUEST\n${instruction}`;

/** Turns the AI's answer into a changed draft. Anything that isn't a known part of the site is dropped. */
export function readAiEdit(c: WebsiteContent, out: any, instruction: string) {
  const lines = editableText(c), message = String(out?.message ?? "").slice(0, 500);
  const rows = <T>(x: unknown, s: z.ZodType<T, z.ZodTypeDef, unknown>, prefix: string): T[] => (Array.isArray(x) ? x : []).slice(0, 20).flatMap((r, i) => { const p = s.safeParse({ ...r, id: `${prefix}${Date.now().toString(36)}${i}` }); return p.success ? [p.data] : []; });
  let next = c;
  const changes: { path: string; before: string; after: string }[] = [], known = new Set((instruction + JSON.stringify(lines)).match(/\d[\d,.:]*\d|\d/g) ?? []), check = new Set<string>();
  if (out?.status === "changed") {
    const given = (Array.isArray(out.edits) ? out.edits : []).filter((x: any) => typeof x?.path === "string" && typeof x?.value === "string" && x.path in lines).slice(0, 40);
    // Removing a fact renumbers the ones after it, so those are done last, from the end.
    given.sort((a: any, b: any) => (a.value.trim() ? 0 : 1) - (b.value.trim() ? 0 : 1) || b.path.localeCompare(a.path, "en", { numeric: true }));
    for (const e of given) {
      const value = e.value.replace(/\s+/g, " ").trim();
      if (value === lines[e.path]) continue;
      next = applyEdit(next, e.path, value);
      changes.push({ path: e.path, before: lines[e.path], after: value });
      (value.match(/\d[\d,.:]*\d|\d/g) ?? []).forEach((n: string) => known.has(n) || check.add(n));
    }
    const closings = rows(out.closings, closingSchema, "c"), special = rows(out.special, specialSchema, "s");
    const place = (p: string) => (p === "js" ? "J’s" : p === "both" ? "The winery and J’s" : "The winery");
    if (closings.length || special.length) next = { ...structuredClone(next), closings: [...next.closings, ...closings], special: [...next.special, ...special] };
    closings.forEach((x) => changes.push({ path: "closing", before: "", after: `${place(x.place)} closed for ${x.reason}, ${x.from} to ${x.to}` }));
    special.forEach((x) => changes.push({ path: "special", before: "", after: `${place(x.place)} open ${x.start} to ${x.end} on ${x.date}` }));
  }
  return { message, next, changes, check: Array.from(check) };
}
