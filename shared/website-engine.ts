import { HOLIDAYS, type DayPlan, type Feeds, type Holiday, type PlanItem, type WebsiteContent } from "./website";

/** Works out what is open and happening on any date. The page, the notices and the Ask box all use this one file. */

const pad = (n: number) => String(n).padStart(2, "0");
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(parse(s).getTime()) && iso(parse(s)) === s;
export const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(parse(s));
export const longDate = (s: string) => fmt(s, { weekday: "long", month: "long", day: "numeric" });
const monthDay = (s: string) => fmt(s, { month: "long", day: "numeric" });
const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
export const clock = (m: number) => { const h = Math.floor(m / 60) % 24, x = m % 60; return (h % 12 || 12) + (x ? ":" + pad(x) : "") + (h < 12 ? " am" : " pm"); };
export const span = (a: number, b: number) => (a < 720 === b < 720 ? clock(a).replace(/ [ap]m/, "") : clock(a)) + " to " + clock(b);
/** The date and time at the winery, wherever the server is. */
export function nowInBolton(at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const dow = (s: string) => parse(s).getUTCDay();

function thanksgiving(y: number) {
  const first = new Date(Date.UTC(y, 10, 1, 12)).getUTCDay();
  return `${y}-11-${pad(1 + ((4 - first + 7) % 7) + 21)}`;
}
function holidayOn(s: string): Holiday | undefined {
  const md = s.slice(5), t = thanksgiving(Number(s.slice(0, 4)));
  if (s === t) return "thanksgiving";
  if (s === addDays(t, -1)) return "thanksgivingeve";
  return ({ "01-01": "newyear", "07-04": "july4", "12-24": "christmaseve", "12-25": "christmas", "12-31": "newyearseve" } as Record<string, Holiday>)[md];
}
const SEASON = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"] as const;
const NAME = { winery: "The winery", js: "J’s" } as const;

export function createEngine(c: WebsiteContent, feeds: Pick<Feeds, "happenings">) {
  /** Whether one place is open on a date, before looking at its weekly hours. */
  function place(s: string, p: "winery" | "js"): { open: boolean | null; why?: string } {
    const shut = c.closings.find((x) => (x.place === p || x.place === "both") && s >= x.from && s <= x.to);
    if (shut) {
      const back = nextOpen(addDays(shut.to, 1), p);
      const dates = shut.from === shut.to ? `on ${monthDay(shut.from)}` : `from ${monthDay(shut.from)} through ${monthDay(shut.to)}`;
      return { open: false, why: `${NAME[p]} is closed for ${shut.reason} ${dates}.${back ? ` It opens again ${longDate(back)}.` : ""}` };
    }
    if (c.special.some((x) => x.place === p && x.date === s)) return { open: true };
    const h = holidayOn(s), rule = h && c.holidays[h]?.[p];
    if (h && rule === "closed") return { open: false, why: `${NAME[p]} is closed on ${HOLIDAYS[h]}.` };
    const rows = rowsOn(s, p);
    if (!rows.length) {
      const days = Array.from(new Set(c.hours.filter((r) => r.place === p && active(r, s)).flatMap((r) => r.days)));
      const off = [1, 2, 3, 4, 5, 6, 0].filter((d) => !days.includes(d)).map((d) => ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][d]);
      if (!days.length) return { open: null, why: `${p === "js" ? "J’s" : "Winery"} hours for this date haven’t been posted yet.` };
      return { open: false, why: `${NAME[p]} is closed on ${off.length > 1 ? off.slice(0, -1).join(", ") + " and " + off[off.length - 1] : off[0]}.` };
    }
    if (h && rule === "ask") return { open: null, why: `${p === "js" ? "J’s" : "Winery"} hours for ${HOLIDAYS[h]} haven’t been posted yet.` };
    return { open: true };
  }
  const active = (r: WebsiteContent["hours"][number], s: string) => (!r.from || s >= r.from) && (!r.until || s <= r.until);
  const rowsOn = (s: string, p: "winery" | "js") => c.hours.filter((r) => r.place === p && r.days.includes(dow(s)) && active(r, s));
  function nextOpen(s: string, p: "winery" | "js", deep = 0): string | undefined {
    for (let i = 0; i < 150; i++) {
      const d = addDays(s, i);
      if (c.closings.some((x) => (x.place === p || x.place === "both") && d >= x.from && d <= x.to)) continue;
      if (deep > 3 || place(d, p).open) return d;
    }
  }

  function day(s: string): DayPlan {
    const winery = place(s, "winery"), js = place(s, "js"), items: PlanItem[] = [];
    for (const p of ["winery", "js"] as const) {
      if (!(p === "winery" ? winery : js).open) continue;
      const sp = c.special.find((x) => x.place === p && x.date === s);
      let rows = rowsOn(s, p);
      if (sp && !rows.length) rows = c.hours.filter((r) => r.place === p && active(r, s)).slice(0, 1);
      rows.forEach((r, i) => {
        // Special hours replace the place's opening hours, and everything else that day is kept inside them.
        const lead = i === 0 && sp;
        const start = lead ? mins(sp.start) : Math.max(mins(r.start), sp ? mins(sp.start) : 0);
        const end = lead ? mins(sp.end) : Math.min(mins(r.end), sp ? mins(sp.end) : 1440);
        const a = c.activities[r.activity];
        if (a && end > start) items.push({ id: r.id, activity: r.activity, place: p, title: a.title, start, end, when: span(start, end), detail: a.short });
      });
    }
    if (winery.open !== false)
      for (const h of feeds.happenings.filter((x) => x.date === s)) {
        const start = mins(h.start), end = h.end ? mins(h.end) : start + 60;
        items.push({ id: h.id, activity: h.id, place: "music", title: h.title, start, end, when: h.end ? span(start, end) : clock(start), detail: h.detail, happening: h });
      }
    items.sort((a, b) => a.start - b.start || b.end - a.end);
    const notes = [winery.why, js.why].filter(Boolean) as string[];
    // For two months after something ends, say what comes next, unless a new line for it has been added.
    for (const r of c.hours)
      if (r.after && r.until && s > r.until && s <= addDays(r.until, 60) && r.days.includes(dow(s)) && !items.some((i) => i.activity === r.activity) && !notes.includes(r.after)) notes.push(r.after);
    return { date: s, label: longDate(s), season: SEASON[Number(s.slice(5, 7)) - 1], winery, js, items, notes, nextJs: js.open ? undefined : nextOpen(addDays(s, 1), "js") };
  }

  const near = (d: string, t: string) => (d === t ? "today" : d === addDays(t, 1) ? "tomorrow" : d < addDays(t, 7) ? fmt(d, { weekday: "long" }) : longDate(d));
  function status(p: "winery" | "js", now = nowInBolton()): { open: boolean; text: string } {
    const mine = day(now.date).items.filter((i) => i.place === p), st = place(now.date, p);
    if (st.open === null) return { open: false, text: st.why! };
    const from = Math.min(...mine.map((i) => i.start)), to = Math.max(...mine.map((i) => i.end));
    if (st.open && p === "js") {
      const live = mine.find((i) => now.min >= i.start && now.min < i.end), later = mine.find((i) => now.min < i.start);
      if (live) return { open: true, text: `Seating now until ${clock(live.end)}` };
      if (later) return { open: false, text: `Opens today at ${clock(later.start)}` };
    } else if (st.open) {
      if (now.min >= from && now.min < to) return { open: true, text: `Open now until ${clock(to)}` };
      if (now.min < from) return { open: false, text: `Opens today at ${clock(from)}` };
    }
    const d = nextOpen(addDays(now.date, 1), p);
    const first = d && day(d).items.find((i) => i.place === p);
    return { open: false, text: d && first ? `Closed now. Next open ${near(d, now.date)} at ${clock(first.start)}` : "Closed now" };
  }

  /** Closings to announce at the top of the page, from two weeks before they start. */
  function notices(now = nowInBolton()): string[] {
    return c.closings.filter((x) => x.to >= now.date && addDays(x.from, -14) <= now.date).map((x) => {
      const p = x.place === "js" ? "js" : "winery", back = nextOpen(addDays(x.to, 1), p), who = x.place === "both" ? "The winery and J’s" : NAME[p];
      const verb = x.place === "both" ? (x.from > now.date ? "will be" : "are") : x.from > now.date ? "will be" : "is";
      return `${who} ${verb} closed for ${x.reason} ${x.from === x.to ? `on ${monthDay(x.from)}` : `from ${monthDay(x.from)} through ${monthDay(x.to)}`}.${back ? ` We open again ${longDate(back)}.` : ""}${x.place === "js" ? " The winery stays open." : ""}`;
    });
  }
  /** The usual week for one place, with matching days joined together. */
  function week(p: "winery" | "js", from = nowInBolton().date) {
    const order = [1, 2, 3, 4, 5, 6, 0], names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const out: { from: number; to: number; text: string }[] = [];
    for (const d of order) {
      const rows = c.hours.filter((r) => r.place === p && r.days.includes(d) && active(r, from));
      const lines = p === "js" ? rows.map((r) => `${c.activities[r.activity].title.replace(/ at J’s$/, "").replace(/^Lunch$/, "Lunch reservations").replace(/^Dinner$/, "Dinner reservations").replace(/^Sunday brunch$/, "Brunch reservations")} ${span(mins(r.start), mins(r.end))}`) : rows.length ? [span(Math.min(...rows.map((r) => mins(r.start))), Math.max(...rows.map((r) => mins(r.end))))] : [];
      const text = lines.join("\n") || "Closed", last = out[out.length - 1];
      if (last?.text === text) last.to = d;
      else out.push({ from: d, to: d, text });
    }
    return out.map((x) => ({ days: x.from === x.to ? names[x.from] : `${names[x.from]} to ${names[x.to]}`, text: x.text }));
  }
  return { day, status, notices, nextOpen, week };
}
export type Engine = ReturnType<typeof createEngine>;
