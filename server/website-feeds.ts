import type { Drink, Feeds, Happening, MenuItem, MenuSection, WebsiteContent } from "@shared/website";

/**
 * The live parts of the website: Toast menus, the bottle list, music, special events and food trucks.
 * These come from the app's own public pages, so the website always shows what the rest of the app shows.
 */
const local = (path: string) => `http://127.0.0.1:${process.env.PORT || 5000}${path}`;
const KEEP = 60_000;
const saved = new Map<string, { at: number; value: any }>();

/** Reads one of the app's public pages, at most once a minute. If a read fails, the last good copy is used. */
async function read(path: string): Promise<any> {
  const old = saved.get(path);
  if (old && Date.now() - old.at < KEEP) return old.value;
  try {
    const r = await fetch(local(path), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    const value = await r.json();
    if (saved.size > 100) saved.clear();
    saved.set(path, { at: Date.now(), value });
    return value;
  } catch (e) {
    console.error(`[Website] Reading ${path} failed:`, (e as Error).message);
    if (old) old.at = Date.now() - KEEP / 2;
    return old?.value ?? null;
  }
}

export const tidy = (s: unknown) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").replace(/\s+([,.;])/g, "$1").trim();
const money = (v: unknown) => { const n = Number(v); return n > 0 ? "$" + (Number.isInteger(n) ? n : n.toFixed(2)) : ""; };
const sentenceCase = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s).replace(/\bj's\b/gi, "J’s");
/** Whole sentences, up to a length, so a long description never stops mid-thought. */
export function shorten(text: string, max: number): string {
  const t = tidy(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "));
  return end > max / 3 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" ")) + "…";
}

function sizes(raw: unknown): string {
  try {
    const list = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(list)) return "";
    return list.map((s: any) => [tidy(s.name ?? s.label ?? s.size), money(s.price)].filter(Boolean).join(" ")).filter(Boolean).join(" · ");
  } catch {
    return "";
  }
}

type PrinterConfig = { slug: string; name: string; menuGuids: string[]; groupGuids: string[]; itemPrintStyles?: string; updatedAt?: string };
const printerSlug = (url: string) => /\/api\/toast\/public\/embed-config\/([\w-]+)/.exec(url)?.[1] ?? "";
const menuGuidOf = (url: string) => /\/api\/toast\/public\/menu\/([\w-]+)/.exec(url)?.[1] ?? "";
const stylesOf = (url: string) => { try { return new URL(url, "http://x").searchParams.get("itemstyles") || ""; } catch { return ""; } };

async function loadMenu(url: string): Promise<{ data: any; embed: string }> {
  const slug = printerSlug(url);
  const printer = slug ? await read(`/api/toast/public/embed-config/${slug}/data`) as PrinterConfig | null : null;
  const guids = printer?.menuGuids?.length ? printer.menuGuids : [menuGuidOf(url)].filter(Boolean);
  const groups = printer?.groupGuids?.length ? printer.groupGuids.join(",") : (new URL(url, "http://x").searchParams.get("groupGuid") || "");
  const parts = await Promise.all(guids.map((g) => read(`/api/toast/public/menu/${g}`)));
  const data = { groups: parts.flatMap((p) => p?.groups ?? []) };
  const styles = printer?.itemPrintStyles || stylesOf(url);
  return { data, embed: `/api/toast/public/menu/${guids[0] || "menu"}/embed?${groups ? `groupGuid=${encodeURIComponent(groups)}` : ""}${styles ? `&itemstyles=${encodeURIComponent(styles)}` : ""}` };
}

/** Turns a Toast menu into sections. Items without a price that are written in capitals are headings on the menu. */
export function readMenu(data: any, embedUrl: string): MenuSection[] {
  const q = new URL(embedUrl, "http://x").searchParams;
  const wanted = (q.get("groupGuid") ?? "").split(",").filter(Boolean);
  let styles: Record<string, any> = {};
  try { styles = JSON.parse(q.get("itemstyles") ?? "{}"); } catch { /* no diet marks */ }
  const groups = ((data?.groups ?? []) as any[]).filter((g) => !g.hidden && (!wanted.length || wanted.includes(g.groupGuid)));
  if (wanted.length) groups.sort((a, b) => wanted.indexOf(a.groupGuid) - wanted.indexOf(b.groupGuid));
  const out: MenuSection[] = [];
  for (const g of groups) {
    // A group called something like "Winter Menu M-F" is a label for staff, so it isn't shown to guests.
    const label = tidy(g.name).replace(/\s*\([^)]*\)$/, "");
    let section: MenuSection = { name: /\bmenu\b/i.test(label) && !/kid|child/i.test(label) ? "" : sentenceCase(label), items: [] };
    out.push(section);
    for (const i of (g.items ?? []) as any[]) {
      if (i.hidden) continue;
      const name = tidy(i.name).replace(/\s*\((TB|pav)\)/i, ""), price = sizes(i.sizePrices) || (i.hidePrice ? "" : money(i.price)), desc = tidy(i.description);
      const heading = !price && !Number(i.price) && (name === name.toUpperCase() || !desc);
      if (heading) { section = { name: sentenceCase(name), ...(desc ? { note: desc } : {}), items: [] }; out.push(section); continue; }
      const item: MenuItem = { name };
      if (price) item.price = price;
      if (desc) item.desc = desc;
      const pair = tidy(i.suggestedPairing);
      if (pair) item.pair = pair;
      const tags = styles[i.itemGuid]?.allergens;
      if (Array.isArray(tags) && tags.length) item.tags = tags.map(String).slice(0, 5);
      section.items.push(item);
    }
  }
  return out.filter((s) => s.items.length);
}

const FRUIT = /apple|berry|cherry|pear|peach|plum|cyser|mead|amora|azule|blush/i;
function readDrinks(list: any): Drink[] {
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : []).flatMap((w: any) => {
    const name = tidy(w.name).replace(/\s*\(j\)|\s*12oz\.? can/gi, ""), c = w.category;
    if (!name || !money(w.price) || seen.has(name.toLowerCase())) return [];
    seen.add(name.toLowerCase());
    const group = c === "spirits" || /vermouth/i.test(name) ? "Spirits" : c !== "wine" || /seltzer|cider/i.test(name) ? "Beer, cider and cans" : FRUIT.test(name) ? "Fruit wine" : "Grape wine";
    return [{ name, group, price: money(w.price), desc: shorten(String(w.description ?? ""), 220) }];
  });
}
/** Links each food pairing to the bottle it names, when the bottle is on the list. */
function linkPairings(menus: Feeds["menus"], drinks: Drink[]) {
  const find = (p: string) => { const q = p.toLowerCase(); return drinks.find((d) => [q, q + " wine", q.replace(/ wine$/, "")].includes(d.name.toLowerCase()))?.name; };
  for (const i of Object.values(menus).flat().flatMap((s) => s.items)) { const d = i.pair && find(i.pair); if (d) i.drink = d; }
}

const picture = (...urls: unknown[]) => (urls.find((u) => typeof u === "string" && /^(\/[\w-]|https:\/\/)/.test(u) && u.length < 600) as string) ?? "";
const web = (u: unknown) => (typeof u === "string" && /^https:\/\/[^\s"'<>]+$/.test(u.trim()) ? u.trim() : "");
const hhmm = (t: unknown) => /^\d\d:\d\d/.exec(String(t ?? ""))?.[0] ?? "";
const ymd = (d: unknown) => /^\d{4}-\d\d-\d\d/.exec(String(d ?? ""))?.[0] ?? "";
function readHappenings(music: any, events: any, trucks: any): Happening[] {
  const rows = (x: any) => (Array.isArray(x) ? x : []);
  const join = (...p: string[]) => p.filter(Boolean).join(". ").replace(/([.!?…])\. /g, "$1 ");
  const out: Happening[] = [
    ...rows(music).map((m: any) => ({ id: `music-${m.id}`, kind: "music" as const, date: ymd(m.eventDate), start: hhmm(m.startTime), end: hhmm(m.endTime), title: `Live music: ${tidy(m.musicianName) || tidy(m.title)}`, detail: join(tidy(m.musicianGenre), shorten(m.description || m.musicianBio || "", 700)), where: tidy(m.location), price: "Free to enjoy", link: "", image: picture(m.imageUrl, m.musicianImageUrl) })),
    ...rows(events).map((e: any) => ({ id: `event-${e.id}`, kind: "event" as const, date: ymd(e.eventDate), start: hhmm(e.startTime), end: hhmm(e.endTime), title: tidy(e.title), detail: shorten(e.description || "", 1400), where: tidy(e.location), price: money(e.price) || tidy(e.price), link: web(e.shopifyUrl), image: picture(e.imageUrl) })),
    ...rows(trucks).map((t: any) => ({ id: `truck-${t.id}`, kind: "truck" as const, date: ymd(t.eventDate), start: hhmm(t.startTime), end: hhmm(t.endTime), title: `Food truck: ${tidy(t.truckName) || tidy(t.title)}`, detail: join(tidy(t.cuisineType), shorten(t.description || t.truckDescription || "", 700)), where: tidy(t.location), price: "", link: "", image: picture(t.imageUrl, t.truckImageUrl) })),
  ];
  return out.filter((h) => h.date && h.start && h.title).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

/** Puts the app's own data into the shape the website uses. */
export function shapeFeeds(c: WebsiteContent, raw: { wines: any; music: any; events: any; trucks: any; menus: Record<string, any> }): Feeds {
  const feeds: Feeds = { drinks: readDrinks(raw.wines), happenings: readHappenings(raw.music, raw.events, raw.trucks), menus: Object.fromEntries(Object.keys(c.menus).map((k) => [k, readMenu(raw.menus[k], raw.menus[k]?.embed || c.menus[k].url)])) };
  linkPairings(feeds.menus, feeds.drinks);
  return feeds;
}

export async function loadFeeds(c: WebsiteContent): Promise<Feeds> {
  const keys = Object.keys(c.menus);
  const [wines, music, events, trucks] = await Promise.all([
    read("/api/public/display/wines"), read("/api/public/music-calendar"), read("/api/public/special-events"), read("/api/public/food-truck-calendar"),
  ]);
  const loaded = await Promise.all(keys.map((k) => loadMenu(c.menus[k].url)));
  return shapeFeeds(c, { wines, music, events, trucks, menus: Object.fromEntries(keys.map((k, i) => [k, { ...(loaded[i].data || {}), embed: loaded[i].embed }])) });
}
