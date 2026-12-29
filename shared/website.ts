import { z } from "zod";

/**
 * The website kept in Media Center > Website: words, photos, hours and the chosen template.
 * A template is only a set of design choices. It never holds words, prices or hours, so changing it can't lose anything.
 */

// ==================== Templates ====================

export const FONTS = {
  gilda: { file: "gilda", about: "fine classical serif" },
  playfair: { file: "playfair", about: "high-contrast fashion serif with a true italic" },
  caslon: { file: "caslond", about: "traditional book serif" },
  young: { file: "young", about: "warm, sturdy serif" },
  montserrat: { file: "montserrat", about: "wide geometric sans" },
  outfit: { file: "outfit", about: "light modern sans" },
  source: { file: "source", about: "neutral, readable sans" },
  nunito: { file: "nunito", about: "soft, friendly sans" },
} as const;
type Font = keyof typeof FONTS;

export const CHOICES = {
  nav: ["bar", "centered", "floating", "overlay"],
  hero: ["split", "full", "framed", "arch"],
  today: ["split", "band", "list"],
  cards: ["plain", "overlay", "arch"],
  feature: ["split", "overlay"],
  corners: ["square", "soft", "round"],
  capitals: ["normal", "upper"],
  style: ["normal", "italic"],
  weight: ["light", "regular", "bold"],
  align: ["left", "center"],
  photos: ["natural", "duotone"],
  edge: ["none", "hill", "frame"],
} as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const recipeSchema = z.object({
  name: z.string().trim().min(1).max(40),
  why: z.string().trim().max(260),
  ground: hex,
  panel: hex,
  ink: hex,
  accent: hex,
  dark: hex,
  head: z.enum(Object.keys(FONTS) as [Font, ...Font[]]),
  body: z.enum(["montserrat", "outfit", "source", "nunito"]),
  ...(Object.fromEntries(Object.entries(CHOICES).map(([k, v]) => [k, z.enum(v as unknown as [string, ...string[]])])) as { [K in keyof typeof CHOICES]: z.ZodEnum<[(typeof CHOICES)[K][number], ...(typeof CHOICES)[K][number][]]> }),
});
export type Recipe = z.infer<typeof recipeSchema>;

const base: Recipe = {
  name: "New template", why: "", ground: "#ffffff", panel: "#f3f1ec", ink: "#1a1a1a", accent: "#7a1f2e", dark: "#1d1b19", head: "gilda", body: "source",
  nav: "bar", hero: "split", today: "split", cards: "plain", feature: "split", corners: "square", capitals: "normal", style: "normal", weight: "regular", align: "left", photos: "natural", edge: "none",
};

export const TEMPLATES: Record<string, Recipe> = {
  estate: { ...base, name: "The Estate", why: "Black, gold and soft blush, with half-photo panels. The most formal.", panel: "#f5ebe0", ink: "#1a1815", accent: "#11100e", dark: "#11100e", head: "gilda", body: "montserrat", nav: "centered", capitals: "upper", align: "center" },
  hilltop: { ...base, name: "The Hilltop", why: "Burgundy and white, with a floating menu, flowing italic headings and large photo cards.", panel: "#f1f1f1", ink: "#141414", accent: "#a5182f", dark: "#521a24", head: "playfair", body: "source", nav: "floating", hero: "full", cards: "overlay", feature: "overlay", style: "italic", align: "center" },
  orchard: { ...base, name: "The Orchard", why: "Colors and arched frames from your own logo. The warmest and most family-friendly.", ground: "#fdfaf0", panel: "#f5d9d3", ink: "#2a3324", accent: "#9c2b2b", dark: "#2b5227", head: "young", body: "nunito", hero: "arch", today: "band", cards: "arch", corners: "round", edge: "hill" },
  horizon: { ...base, name: "The Horizon", why: "Full-screen photographs and very little else.", ground: "#eef0ef", panel: "#e3e7e5", ink: "#14191b", accent: "#8f4316", dark: "#14191b", head: "outfit", body: "outfit", nav: "overlay", hero: "full", today: "list", cards: "overlay", feature: "overlay", weight: "light" },
  almanac: { ...base, name: "The Almanac", why: "Deep green and gold, like a printed farm almanac.", ground: "#17342a", panel: "#1f4337", ink: "#f3ead3", accent: "#e0ae4c", dark: "#0f251e", head: "caslon", body: "source", nav: "centered", hero: "framed", today: "list", photos: "duotone", edge: "frame", align: "center" },
};

const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const on = (bg: string) => (contrast(bg, "#ffffff") >= contrast(bg, "#161616") ? "#ffffff" : "#161616");
const mix = (a: string, b: string, t: number) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
const toward = (c: string, bg: string, min: number) => {
  let r = c;
  for (let i = 0; i < 24 && contrast(r, bg) < min; i++) r = mix(r, on(bg), 0.12);
  return r;
};

/** Reads a template from the AI. Anything missing or wrong falls back, so a bad answer can't break the site. */
export function readRecipe(raw: unknown, from: Recipe = base): Recipe {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...from };
  for (const [k, field] of Object.entries(recipeSchema.shape)) {
    const v = typeof r[k] === "string" ? (r[k] as string).replace(/[<>]/g, "").trim() : undefined;
    const p = field.safeParse(k === "name" ? v?.slice(0, 40) : k === "why" ? v?.slice(0, 260) : v);
    if (v !== undefined && p.success) out[k] = p.data;
  }
  return settle(out as Recipe);
}

/** Keeps choices that only work together, and keeps the deep color deep. */
function settle(r: Recipe): Recipe {
  const o = { ...r };
  if (o.style === "italic") o.head = "playfair";
  if (o.nav === "overlay" && o.hero !== "full") o.nav = "bar";
  if (lum(o.dark) > 0.12) o.dark = mix(o.dark, "#000000", 0.7);
  return o;
}

/** The finished colors for a page. Text always meets the 4.5 to 1 reading standard, whatever colors were picked. */
export function themeVars(r: Recipe, js: boolean): Record<string, string> {
  const g = js ? r.dark : r.ground;
  const p = js ? mix(r.dark, "#ffffff", 0.07) : r.panel;
  const ink = js ? toward(mix(on(r.dark), r.panel, 0.25), g, 9) : toward(r.ink, g, 7);
  const goldish = contrast(r.accent, r.dark) >= 4.5 ? r.accent : mix(r.accent, "#e9c07a", 0.82);
  const gold = toward(goldish, r.dark, 5);
  const btn = js ? gold : contrast(r.accent, g) < 2.4 ? toward(r.accent, g, 4.5) : r.accent;
  return {
    ground: g, panel: p, ink, onpanel: toward(ink, p, 7), soft: toward(mix(ink, g, 0.3), g, 5), softp: toward(mix(ink, p, 0.3), p, 5), line: mix(ink, g, 0.78), linep: mix(ink, p, 0.78),
    btn, onbtn: on(btn), act: toward(js ? gold : r.accent === r.dark ? "#8a6430" : r.accent, g, 4.6), actp: toward(js ? gold : r.accent === r.dark ? "#7b5828" : r.accent, p, 4.6),
    dark: r.dark, ondark: toward(mix(on(r.dark), r.panel, 0.2), r.dark, 9), gold,
  };
}

// ==================== Content ====================

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 11:30");
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Choose a date");
const photo = z.object({ src: z.string().max(400).regex(/^(\/website\/img\/[\w-]+\.(jpg|png)|\/api\/media-library\/[\w-]+\/file)$/, "Choose a photo from the list or the Media Library"), alt: z.string().max(200) });
const link = z.string().max(600).refine((v) => v === "" || /^https:\/\/[^\s"'<>]+$/.test(v) || /^\/[\w\-/]*$/.test(v), "Links must start with https://");

export const activitySchema = z.object({
  title: z.string().trim().min(1).max(90),
  price: z.string().trim().max(60),
  short: z.string().trim().max(300),
  body: z.string().trim().max(1800),
  facts: z.array(z.string().trim().min(1).max(200)).max(10),
  photo,
  photos: z.array(photo).max(12).optional(),
  button: z.string().trim().max(40),
  link,
  menu: z.string().max(20).optional(),
});
export type Activity = z.infer<typeof activitySchema>;

export const rowSchema = z
  .object({ id: z.string().max(40), activity: z.string().max(40), place: z.enum(["winery", "js"]), days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day"), start: time, end: time, from: date.optional(), until: date.optional(), after: z.string().trim().max(200).optional() })
  .refine((r) => r.end > r.start, "The closing time must be after the opening time");
export type HoursRow = z.infer<typeof rowSchema>;
export const closingSchema = z
  .object({ id: z.string().max(40), place: z.enum(["winery", "js", "both"]), from: date, to: date, reason: z.string().trim().min(1, "Say why, such as winter break").max(80) })
  .refine((c) => c.to >= c.from, "The last day must be on or after the first day");
export const specialSchema = z.object({ id: z.string().max(40), place: z.enum(["winery", "js"]), date, start: time, end: time }).refine((r) => r.end > r.start, "The closing time must be after the opening time");

export const HOLIDAYS = { newyear: "New Year’s Day", july4: "July 4", thanksgivingeve: "Thanksgiving Eve", thanksgiving: "Thanksgiving", christmaseve: "Christmas Eve", christmas: "Christmas Day", newyearseve: "New Year’s Eve" } as const;
export type Holiday = keyof typeof HOLIDAYS;
const rule = z.enum(["usual", "closed", "ask"]);
export type HolidayRule = z.infer<typeof rule>;

export const contentSchema = z
  .object({
    text: z.record(z.string().max(60), z.string().trim().max(900)),
    photo: z.record(z.string().max(60), photo),
    activities: z.record(z.string().max(40), activitySchema),
    menus: z.record(z.string().max(20), z.object({ name: z.string().trim().min(1).max(60), place: z.enum(["winery", "js"]), url: z.string().max(4000).regex(/^\/api\/toast\/public\/(menu\/[\w-]+\/embed|embed-config\/[\w-]+)(\?|$)/, "Use the embed address from Toast Menu Printer") })),
    hours: z.array(rowSchema).max(60),
    holidays: z.record(z.enum(Object.keys(HOLIDAYS) as [Holiday, ...Holiday[]]), z.object({ winery: rule, js: rule })),
    closings: z.array(closingSchema).max(60),
    special: z.array(specialSchema).max(120),
    facts: z.string().max(8000),
    template: z.string().max(40),
    custom: z.array(z.object({ id: z.string().max(40), from: z.string().max(200), recipe: recipeSchema })).max(30),
  })
  .superRefine((c, ctx) => {
    if (!TEMPLATES[c.template] && !c.custom.some((t) => t.id === c.template)) ctx.addIssue({ code: "custom", message: "That template no longer exists" });
    c.hours.forEach((r) => { if (!c.activities[r.activity]) ctx.addIssue({ code: "custom", message: "One of the hours rows has no activity" }); });
  });
export type WebsiteContent = z.infer<typeof contentSchema>;

export const recipeOf = (c: WebsiteContent, id = c.template): Recipe => settle(c.custom.find((t) => t.id === id)?.recipe ?? TEMPLATES[id] ?? TEMPLATES.estate);

// ==================== What staff can edit on the page ====================

const FIELDS = ["title", "price", "short", "body", "button"] as const;
/** Every line of text on the site by its address, such as text.home.title or activities.tour.price. */
export function editableText(c: WebsiteContent): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(c.text)) out[`text.${k}`] = v;
  for (const [id, a] of Object.entries(c.activities)) {
    for (const f of FIELDS) out[`activities.${id}.${f}`] = a[f];
    a.facts.forEach((f, i) => (out[`activities.${id}.facts.${i}`] = f));
  }
  return out;
}

/** Puts one edit in place. Addresses that aren't on the site are refused. */
export function applyEdit(c: WebsiteContent, path: string, value: string): WebsiteContent {
  const next: WebsiteContent = structuredClone(c);
  if (!(path in editableText(c))) throw new Error("That part of the page can't be edited here");
  const [area, ...rest] = path.split(".");
  if (area === "text") next.text[rest.join(".")] = value;
  else {
    const a = next.activities[rest[0]];
    if (rest[1] === "facts") {
      if (value.trim()) a.facts[Number(rest[2])] = value;
      else a.facts.splice(Number(rest[2]), 1);
    } else a[rest[1] as (typeof FIELDS)[number]] = value;
  }
  return next;
}

/** Swaps a photo. The address is photo.<name>, activities.<id>.photo, or activities.<id>.photos.<n>. */
export function applyPhoto(c: WebsiteContent, path: string, value: { src: string; alt: string }): WebsiteContent {
  const next: WebsiteContent = structuredClone(c);
  const a = /^activities\.(\w+)\.photo$/.exec(path)?.[1];
  const g = /^activities\.(\w+)\.photos\.(\d+)$/.exec(path);
  const p = /^photo\.([\w.]+)$/.exec(path)?.[1];
  if (a && next.activities[a]) next.activities[a].photo = value;
  else if (g && next.activities[g[1]]?.photos?.[Number(g[2])]) next.activities[g[1]].photos![Number(g[2])] = value;
  else if (p && next.photo[p]) next.photo[p] = value;
  else throw new Error("That photo can't be changed here");
  return next;
}

// ==================== What the page and the Ask box receive ====================

export type MenuItem = { name: string; price?: string; desc?: string; pair?: string; drink?: string; tags?: string[] };
export type MenuSection = { name: string; note?: string; items: MenuItem[] };
export type Drink = { name: string; group: string; price: string; desc: string };
export type Happening = { id: string; kind: "music" | "event" | "truck"; date: string; start: string; end: string; title: string; detail: string; where: string; price: string; link: string; image: string };
export type Feeds = { menus: Record<string, MenuSection[]>; drinks: Drink[]; happenings: Happening[] };
export type PlanItem = { id: string; activity: string; place: "winery" | "js" | "music"; title: string; start: number; end: number; when: string; detail: string; happening?: Happening };
export type DayPlan = { date: string; label: string; season: "winter" | "spring" | "summer" | "fall"; winery: { open: boolean | null; why?: string }; js: { open: boolean | null; why?: string }; items: PlanItem[]; notes: string[]; alerts?: { place: "all" | "winery" | "knoll" | "pavilion" | "js"; text: string }[]; nextJs?: string };

export type WebsiteState = { content: WebsiteContent; draftVersion: number; publishedAt: string | null; publishedBy: string | null; hasUnpublishedChanges: boolean; aiReady: boolean };
export type WebsiteHistoryItem = { id: number; action: string; summary: string; createdBy: string | null; createdAt: string };

/** Photos that come with the site. Staff can also use the Media Library. */
export const PHOTOS: Record<string, string> = {
  aerialfall: "The whole farm from above in fall color", valleyview: "The view over the vines to Bolton’s steeple", winter: "Snow over the farm, with red and blue chairs by the gazebo", sunrise: "An old apple tree in the snow at sunrise", blossom: "Apple blossoms by the pond", harvestrow: "Picking bins between rows of vines", fallmaples: "Maples in full color above the winery", vineschurch: "Vines with fall hills beyond", aerial: "The winery and ponds from above", knoll: "Tables and umbrellas on The Knoll", terrace: "The covered Terrace Bar", tastingbar: "The long wooden tasting bar", tour: "A guide pouring wine for a tour group", pavilion80: "The Pavilion with its timber arches", toast: "Glasses poured in the Pavilion", bottles: "Nashoba wine bottles", distillery2: "The copper stills", taps: "Beer taps and a Nashoba growler", barrels: "Oak barrels in the cellar", charcuterie: "A charcuterie board", schnitzel: "Jägerschnitzel with a glass of red wine", steak: "Sliced steak with sweet potato and asparagus", flatbread: "Flatbread with squash, prosciutto and arugula", fish: "Seared fish over pearl couscous", shortrib: "Braised short rib", benedict: "Eggs Benedict and a sparkling cocktail", eggs: "A farmhouse breakfast", waffles: "Chicken and waffles", jscandle: "J’s dining room by candlelight", jsroom: "J’s dining room with its fireplace", jspatio: "The patio at J’s", farmhouse: "J’s farmhouse with ivy on the chimney", jswinter: "J’s farmhouse with snow on the roof", arborceremony: "A fall ceremony under a white arbor (photo: Samantha Melanson)", lawnceremony: "A ceremony on the lawn, seen from a distance",
};
