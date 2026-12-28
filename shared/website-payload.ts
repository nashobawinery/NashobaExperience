import { recipeOf, themeVars, type Feeds, type WebsiteContent } from "./website";
import { addDays, createEngine, nowInBolton } from "./website-engine";

export const SITE_PATHS = { winery: "/nashoba", js: "/js-restaurant" } as const;

/** The database doesn't keep the order of named things, so the order guests see is set here. New ones go last. */
const ORDER = ["tasting", "tour", "pavilion", "plates", "group", "shop", "dinner", "lunch", "brunch", "weekend", "weekday"];
const inOrder = <T>(x: Record<string, T>): [string, T][] => Object.entries(x).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

/** Everything the web page needs, in one answer. The AI's fact sheet and unused templates stay on the server. */
export function buildPayload(c: WebsiteContent, feeds: Feeds, templateId?: string, now = nowInBolton()) {
  const engine = createEngine(c, feeds), recipe = recipeOf(c, templateId);
  return {
    paths: SITE_PATHS, recipe, colors: { winery: themeVars(recipe, false), js: themeVars(recipe, true) },
    text: c.text, photo: c.photo, activities: Object.fromEntries(inOrder(c.activities)), menuNames: Object.fromEntries(inOrder(c.menus).map(([k, m]) => [k, { name: m.name, place: m.place }])),
    menus: feeds.menus, drinks: feeds.drinks, happenings: feeds.happenings.filter((h) => h.date >= now.date),
    now, season: engine.day(now.date).season, notices: engine.notices(now),
    status: { winery: engine.status("winery", now), js: engine.status("js", now) }, week: { winery: engine.week("winery", now.date), js: engine.week("js", now.date) },
    days: Object.fromEntries(Array.from({ length: 21 }, (_, i) => addDays(now.date, i)).map((d) => [d, engine.day(d)])),
  };
}
export type WebsitePayload = ReturnType<typeof buildPayload>;
