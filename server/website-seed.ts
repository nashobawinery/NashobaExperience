import type { Activity, WebsiteContent } from "@shared/website";
import { PHOTOS } from "@shared/website";

/** Starting content. Loaded once into the draft. After that, everything is changed in Media Center > Website. */
const p = (n: string) => ({ src: `/website/img/${n}.jpg`, alt: PHOTOS[n] ?? "" });
const TASTING = "https://tables.toasttab.com/nashoba-valley-winery/experience/tasting-at-our-formal-tasting-bar-2";
const TOUR = "https://tables.toasttab.com/nashoba-valley-winery/experience/summer-winery-production-tours";
const TABLE = "/js-restaurant/reserve";
const KNOLL = "https://toast.app/r/nashoba-valley-winery";
const pics = (...names: string[]) => names.map(p);
const js = (title: string, short: string, body: string, photo: string, menu: string): Activity => ({
  title, price: "", short, body, photo: p(photo), menu, button: "Reserve a table", link: TABLE,
  facts: ["These are reservation times", "Book up to 30 days ahead", "Most tables seat up to 4, with a few for 5 to 8", "Email us about allergies before you visit"],
});
/** The diet marks set in Toast Menu Printer when this was written. Paste a new embed address in Media Center to update them. */
const TAGS: Record<string, Record<string, string[]>> = {"dinner": {"852f923a-24ce-4fa5-a5cd-11a6b2c8a200": ["V", "GF"], "367efdcc-3f8e-4dd5-85ef-c9dd9ca09f86": ["GF"], "64837122-0768-4cc3-bf83-e67be706fa9c": ["GF"], "82e2a355-3961-4861-8495-92b7cff7f2ec": ["GF"], "6ed4aac0-c99a-4868-a5bd-228a08dab571": ["GF"], "c4670f62-4e44-4915-9ea8-ea619d21d49f": ["GF"], "a3474406-ebfb-4221-b1ae-4b378158c982": ["GF"], "f34bf76b-ca09-41df-8dfe-b464cca93141": ["GF"], "cb7f029d-b8e2-480a-a6af-91db03757a5a": ["GFO"]}, "lunch": {"9aee2b15-541b-46ef-8494-526b9accab53": ["GFO"], "59c43c6b-9299-4bf0-bb0f-d0fcb8bea510": ["GF"], "6dd620d9-20c1-4422-a95d-95889020bbf6": ["GFO"]}, "brunch": {"c3b10735-2f51-4bb7-a9d8-e22458aa3e94": ["GFO"], "b15e50d1-8adb-4346-b714-92d81b40e444": ["GFO"], "6155e5d7-bbba-4964-a541-0fdf3c00a136": ["GFO"], "9245b816-4fbf-4e41-b7d8-d6c1ac0ef8f2": ["GF"], "4605c9a9-a2b8-424f-b06a-ff20e75c249d": ["GF"], "cafb2118-e178-406d-bf95-b919be53155a": ["V", "GFO"]}};
const styles = (tags?: string) => (tags && TAGS[tags] ? `itemstyles=${encodeURIComponent(JSON.stringify(Object.fromEntries(Object.entries(TAGS[tags]).map(([id, allergens]) => [id, { allergens }]))))}` : "");
const embed = (menu: string, groups: string[], tags?: string) =>
  `/api/toast/public/menu/${menu}/embed?template=fine-dining&groupGuid=${groups.join("%2C")}` +
  (styles(tags) ? `&${styles(tags)}` : "");
/** Follows the saved Toast Menu Printer page, so a later change there shows on the website. */
const printer = (slug: string, tags?: string) => `/api/toast/public/embed-config/${slug}${styles(tags) ? `?${styles(tags)}` : ""}`;
const days = (id: string, activity: string, place: "winery" | "js", d: number[], start: string, end: string, until?: string) => ({ id, activity, place, days: d, start, end, ...(until ? { until, after: NEXT_MENU } : {}) });
const WINTER = "2027-03-31";
const NEXT_MENU = "Our winter menu ended March 31. A new menu is on its way.";

export const websiteSeed: WebsiteContent = {
  text: {
    "home.title": "Come taste the farm", "home.intro": "Wine, beer, cider and spirits, all made on one family farm in Bolton, Massachusetts.",
    "today.title": "What’s happening", "today.intro": "Choose a day, then tap anything to read more and book.",
    "walk.vineyard": "The vineyard", "walk.vineyard.text": "It starts here, on 50 acres of orchard and vineyard above the town of Bolton.",
    "walk.orchard": "The orchard", "walk.orchard.text": "Antique apple trees that grow into wine, cider, vodka and gin.",
    "walk.cellar": "The cellar", "walk.cellar.text": "Grape wines, and the fruit wines we’ve been known for since 1978.",
    "walk.stills": "The stills", "walk.stills.text": "Brandy, whiskey, rum, gin and our apple vodka, all from copper stills on the farm.",
    "walk.brewery": "The brewery", "walk.brewery.text": "Bolton Beer Works lagers and ales, poured steps from the tanks.",
    "walk.table": "The table", "walk.table.text": "And J’s, our farmhouse restaurant, where it all comes together.",
    "taste.title": "Tastings and tours", "taste.intro": "Tastings are for guests 21 and over. Reserve ahead for weekends.",
    "eat.title": "Eat at the winery", "eat.intro": "Lunch in the heated Pavilion on weekends, and plates at the tasting bar on weekdays. Our winter menu runs through March 31, and a new menu follows.",
    "jteaser.title": "Dinner at J’s", "jteaser.text": "Our farm-to-table restaurant is in the 1923 farmhouse. USA Today readers ranked it No. 3 among America’s winery restaurants in 2024.",
    "music.title": "Live music", "music.intro": "Free to enjoy. Tap a date to read about the band.",
    "drinks.title": "Find your bottle", "drinks.intro": "We make everything on this list. Prices are by the bottle or can at our shop.",
    "events.title": "Private Functions", "events.text": "Five places on the farm, from a lunch for 20 to a wedding for 120.",
    "visit.title": "Plan your visit", "visit.find": "100 Wattaquadock Hill Road, Bolton, MA 01740. About a mile west of Route 495. Parking is free, and there’s no entrance fee.",
    "visit.dogs": "Well-behaved dogs on a leash are welcome outdoors. Only service dogs can come inside.", "visit.rewards": "Earn a point for every $10 you spend here. Ten points take $5 off.", "visit.apples": "Finished for the season. See you in the orchard next fall.",
    "js.title": "A table in the farmhouse", "js.intro": "Farm-to-table cooking in a restored 1923 farmhouse, with wine, beer and spirits made on the same farm.",
    "js.menus": "Our menus", "js.menus.intro": "Tap a pairing to read about the wine we’d pour with it.",
    "js.open": "When we’re open", "js.open.intro": "J’s keeps its own hours, separate from the winery’s.",
    "js.kitchen": "From our kitchen", "js.kitchen.intro": "The menu changes with the season, so some plates here may not be on it today.",
    "js.story": "Our farmhouse", "js.story.text": "J’s opened in 1998, long before farm to table was a phrase. Executive Chef Matt Sciabarrasi has led the kitchen since 2014, with Sous Chef James Gross. Produce and herbs come from the farm and its neighbors.",
    "js.award": "USA Today’s 10Best Readers’ Choice Awards ranked J’s No. 3 among America’s winery restaurants in 2024, after top 10 finishes in 2017 and 2019.",
    "js.know": "Before you come", "js.reserve": "Reservations can be booked up to 30 days ahead of today. When booking a reservation for Friday and Saturday dinner, we will request a credit card to hold the table. Nothing is charged at the time of making the reservation. However, if you cancel within 48 hours of your reservation time or simply do not show up for your reservation, a charge of $5.00 per person will be made at the time of cancellation or no-show.",
    "js.large": "Most of our tables seat up to 4. We take a few for 5 to 8 people, so book those early.", "js.allergies": "Email support@nashobawinery.com before your visit, and tell your server when you arrive.",
    "js.cake": "Please tell us when you book. We cut, plate and serve it for $4 a person.", "js.find": "92 Wattaquadock Hill Road, Bolton, MA 01740.",
    "js.private": "Have J’s to yourselves", "js.private.text": "Rehearsal dinners, showers and small weddings for up to 52 guests.",
  },
  photo: {
    "winter.1": p("winter"), "winter.2": p("sunrise"), "winter.3": p("toast"), "spring.1": p("blossom"), "spring.2": p("aerial"), "spring.3": p("terrace"),
    "summer.1": p("knoll"), "summer.2": p("aerial"), "summer.3": p("jspatio"), "fall.1": p("aerialfall"), "fall.2": p("fallmaples"), "fall.3": p("harvestrow"),
    "walk.vineyard": p("harvestrow"), "walk.orchard": p("blossom"), "walk.cellar": p("barrels"), "walk.stills": p("distillery2"), "walk.brewery": p("taps"), "walk.table": p("jscandle"),
    jteaser: p("schnitzel"), events: p("arborceremony"), music: p("pavilion80"), "js.winter": p("jswinter"), "js.warm": p("farmhouse"), "js.2": p("schnitzel"), "js.3": p("jscandle"), "js.room": p("jsroom"), "js.story": p("farmhouse"), "js.private": p("jsroom"),
    "k.1": p("steak"), "k.2": p("benedict"), "k.3": p("flatbread"), "k.4": p("fish"), "k.5": p("shortrib"), "k.6": p("eggs"), "k.7": p("waffles"),
  },
  activities: {
    tasting: { title: "The tasting bar", price: "$24 a person", short: "Eight tastings of your choice with a host, and a glass to keep.", body: "Take a seat at our long wooden bar. A host pours eight tastings of your choice: wine, beer, hard cider or spirits, all made here. Ask anything you like, and take home the Nashoba glass. Tastings are offered daily, until 45 minutes before closing.", facts: ["About 45 minutes", "21 and over only", "Up to 6 people in a booking", "A spirit counts as two tastings", "Bookings can’t be refunded or moved"], photo: p("tastingbar"), photos: pics("tastingbar", "toast", "bottles", "charcuterie", "taps"), button: "Book a tasting", link: TASTING, menu: "weekday" },
    tour: { title: "The winery tour", price: "$20 a person", short: "From grape to glass, with five wines to taste on the way.", body: "Our knowledgeable tour guides take you through the whole process, from grape to glass, explaining every step. You will see the areas where wine is produced and stored. Along the tour, guests 21 and over enjoy five pre-selected wine tastings. Tours are offered on weekends at 1:00 pm and 3:00 pm.", facts: ["Weekends at 1:00 pm and 3:00 pm", "45 to 60 minutes, for up to 24 people", "Dress warmly, because the cellar is cold", "Guests under 21 and non-tasters pay $10 on arrival", "Please arrive at least 10 minutes before the tour", "No dogs on tours"], photo: p("tour"), photos: pics("tour", "barrels", "harvestrow", "distillery2", "taps", "tastingbar"), button: "Book a tour", link: TOUR },
    knoll: { title: "The Knoll", price: "", short: "Outdoor tables, drinks made here, and a casual lunch menu.", body: "The Knoll is our outdoor dining area, with tables looking over the farm. Come for wines, beers, ciders and canned cocktails made here, or stay for charcuterie boards, sandwiches, flatbreads, salads, hot dogs, fries, chicken fingers and more. The menu is served from 11 am to 4 pm. There is no requirement to buy food, but outside food is not permitted. Reservations aren’t required, but they’re recommended on busy weekends. We don’t take same-day Knoll reservations; walk-ins are welcome, and we’ll always do our best to find you a seat. Orders are usually placed with the QR code at the table, or a server can bring a paper menu. Drinks come to the table, and food is ready for pickup when you get a text.", facts: ["Closed for winter; the 2027 opening date is not set", "Outdoor seating, weather permitting", "Menu served 11 am to 4 pm", "Tables can be reserved for free", "No same-day Knoll reservations: walk-ins after that", "Groups of 7 or more should book ahead", "Outdoor seating up to 18 guests", "Well-behaved leashed dogs are welcome outdoors"], photo: p("knoll"), photos: pics("knoll", "aerial", "terrace", "valleyview", "toast", "pavilion80"), button: "Reserve a table", link: KNOLL, menu: "knoll" },
    pavilion: { title: "Lunch in the Pavilion", price: "", short: "Heated and indoors, with the bar and casual tastings.", body: "Settle in under the timber arches for a hot lunch, a glass of something made here and, on many weekends, live music. At the bar, $16 buys five tokens to taste as you like.", facts: ["No reservations: seats are first come, first served", "Casual tastings are $16 for 5 tokens, 21 and over", "Only service dogs indoors"], photo: p("pavilion80"), photos: pics("pavilion80", "toast", "charcuterie", "flatbread"), button: "", link: "", menu: "weekend" },
    plates: { title: "Plates at the tasting bar", price: "", short: "Cheese and charcuterie boards, pretzel bites and a falafel plate.", body: "On winter weekdays the kitchen sends small plates to the tasting bar, good for sharing with a glass of wine.", facts: ["No reservation needed for food"], photo: p("charcuterie"), button: "", link: "", menu: "weekday" },
    shop: { title: "The wine shop", price: "", short: "Wines, spirits, beer, cider and gifts, all from the farm.", body: "Everything we make, in one room, with staff who can help you choose. Pick up a bottle for tonight or put together a gift.", facts: ["Free parking and no entrance fee", "21 and over to buy alcohol"], photo: p("bottles"), button: "Shop online", link: "/nashoba/store" },
    group: { title: "Group tastings", price: "Weekdays, outdoors", short: "Bring your team to the Terrace Bar for eight wines overlooking the vines.", body: "Rent the Terrace Bar for a private tasting with your own host. Eight wines, chosen for you, with the vineyard and orchard in front of you. Add cheese plates or lunch if you’d like to stay longer.", facts: ["Outdoors, in the warm months", "Book at least two weeks ahead"], photo: p("terrace"), button: "See group options", link: "/private-events" },
    lunch: js("Lunch at J’s", "Soups, sandwiches and Chef Matt’s Jägerschnitzel in the farmhouse.", "A proper sit-down lunch in the farmhouse. Come for the soups and sandwiches, or for the Jägerschnitzel, Chef Matt’s signature dish.", "schnitzel", "lunch"),
    dinner: js("Dinner at J’s", "Farm-to-table cooking by candlelight.", "Our farm-to-table menu, served in the wood-paneled rooms of the 1923 farmhouse. Every dish comes with a suggestion for what to pour, all of it made on this farm.", "jscandle", "dinner"),
    brunch: js("Sunday brunch at J’s", "Crème brûlée French toast, farmhouse plates and cider mimosas.", "Slow Sunday mornings in the farmhouse, with our signature crème brûlée French toast, hearty farmhouse plates and an apple cider mimosa.", "benedict", "brunch"),
  },
  menus: {
    dinner: { name: "Dinner", place: "js", url: printer("v4Y9EIo", "dinner") },
    lunch: { name: "Lunch", place: "js", url: printer("F6qK5pbV", "lunch") },
    brunch: { name: "Sunday brunch", place: "js", url: printer("REgjZLvN", "brunch") },
    weekend: { name: "Weekend lunch", place: "winery", url: printer("jAm4laBd") },
    weekday: { name: "Weekday plates", place: "winery", url: printer("VEoHcITA") },
    knoll: { name: "The Knoll", place: "winery", url: printer("HNQVknbA") },
  },
  hours: [
    days("shop1", "shop", "winery", [0, 1, 2, 3], "11:00", "17:00"), days("shop2", "shop", "winery", [4, 5, 6], "11:00", "18:00"),
    days("taste1", "tasting", "winery", [0, 1, 2, 3], "11:30", "16:15"), days("taste2", "tasting", "winery", [4, 5, 6], "11:30", "17:15"),
    days("pav", "pavilion", "winery", [0, 6], "11:00", "16:30", WINTER), days("plates", "plates", "winery", [1, 2, 3, 4, 5], "11:00", "16:00", WINTER),
    days("tour1", "tour", "winery", [0, 6], "13:00", "14:00"), days("tour2", "tour", "winery", [0, 6], "15:00", "16:00"),
    days("lunch", "lunch", "js", [3, 4, 5, 6], "11:30", "14:00"), days("dinner", "dinner", "js", [4, 5, 6], "17:00", "20:00"), days("brunch", "brunch", "js", [0], "10:00", "14:00"),
  ],
  holidays: { newyear: { winery: "ask", js: "closed" }, july4: { winery: "ask", js: "closed" }, thanksgivingeve: { winery: "ask", js: "closed" }, thanksgiving: { winery: "ask", js: "closed" }, christmaseve: { winery: "ask", js: "usual" }, christmas: { winery: "closed", js: "closed" }, newyearseve: { winery: "ask", js: "closed" } },
  closings: [{ id: "winter27", place: "js", from: "2026-12-30", to: "2027-01-10", reason: "winter break" }, { id: "nyd27", place: "winery", from: "2027-01-01", to: "2027-01-01", reason: "New Year’s Day" }],
  special: [{ id: "nye26", place: "winery", date: "2026-12-31", start: "11:00", end: "18:00" }],
  facts: `The Knoll, our outdoor tables, is closed for winter. Its 2027 opening date is not set. The Terrace Bar is outdoors too.
Apple picking has finished for the season and is back next fall.
Dogs: well-behaved dogs on a leash are welcome outdoors on the grounds. Only service dogs indoors, including the Pavilion.
Loyalty: 1 point for each $10 spent on site, and 10 points is $5 off.
Outside food is not permitted at The Knoll. Outside cakes are welcome at J's with notice, for $4 a person.
J's: Reservations can be booked up to 30 days ahead. Friday and Saturday dinner reservations need a credit card to hold the table. Nothing is charged when the reservation is made. If the guest cancels within 48 hours or does not show up, $5.00 a person is charged. All reservations are indoors; patio seats are offered on the day if the weather allows.
Private Functions: weddings and private gatherings in five places, up to 120 guests in the Pavilion and up to 52 at J's. Public Events & Festivals are days open to everyone, such as Sip and Shop.
Allergies: guests should email support@nashobawinery.com before visiting and tell their server.`,
  template: "estate",
  custom: [],
};

const OLD_PRIVATE_FACTS = "Private events: weddings and events in five places, up to 120 guests in the Pavilion and up to 52 at J's.";
const NEW_PRIVATE_FACTS = "Private Functions: weddings and private gatherings in five places, up to 120 guests in the Pavilion and up to 52 at J's. Public Events & Festivals are days open to everyone, such as Sip and Shop.";
const OLD_JS_RESERVE = "Book up to 30 days ahead. Friday and Saturday dinners need a card, and we charge $5 a person if you cancel within 48 hours or don’t come.";
const OLD_JS_FACTS = "J's: Friday and Saturday dinner reservations need a card, and $5 a person is charged for a no-show or for cancelling within 48 hours. All reservations are indoors; patio seats are offered on the day if the weather allows.";
const NEW_JS_FACTS = "J's: Reservations can be booked up to 30 days ahead. Friday and Saturday dinner reservations need a credit card to hold the table. Nothing is charged when the reservation is made. If the guest cancels within 48 hours or does not show up, $5.00 a person is charged. All reservations are indoors; patio seats are offered on the day if the weather allows.";
const OLD_TOUR = "Walk through the rooms where our wine is made and stored. Your guide explains each step from grape to glass, and pours five wines along the way.";
const OLD_TOUR_FACTS = ["45 to 60 minutes, for up to 24 people", "Dress warmly, because the cellar is cold", "Guests under 21 and non-tasters pay a lower price on arrival", "No dogs on tours"];
const OLD_TASTING = "Take a seat at our long wooden bar. A host pours eight tastings of your choice: wine, beer, hard cider or spirits, all made here. Ask anything you like, and take home the Nashoba glass.";

/** Adds the Knoll page, highlight photos and Menu Printer links to a site that was saved before them. Staff edits stay as they are. */
export function withVisitPages(c: WebsiteContent): WebsiteContent {
  const next: WebsiteContent = structuredClone(c);
  for (const [id, a] of Object.entries(websiteSeed.activities)) {
    if (!next.activities[id]) next.activities[id] = structuredClone(a);
    else if (next.activities[id].photos == null && a.photos?.length) next.activities[id].photos = structuredClone(a.photos);
  }
  if (next.activities.tour?.body === OLD_TOUR) {
    next.activities.tour.body = websiteSeed.activities.tour.body;
    next.activities.tour.short = websiteSeed.activities.tour.short;
  }
  if (next.activities.tour && next.activities.tour.facts.join("\n") === OLD_TOUR_FACTS.join("\n")) next.activities.tour.facts = [...websiteSeed.activities.tour.facts];
  if (next.activities.tasting?.body === OLD_TASTING) next.activities.tasting.body = websiteSeed.activities.tasting.body;
  if (next.text["js.reserve"] === OLD_JS_RESERVE) next.text["js.reserve"] = websiteSeed.text["js.reserve"];
  if (next.facts.includes(OLD_JS_FACTS)) next.facts = next.facts.replace(OLD_JS_FACTS, NEW_JS_FACTS);
  if (next.text["events.title"] === "Weddings and events") next.text["events.title"] = websiteSeed.text["events.title"];
  if (next.facts.includes(OLD_PRIVATE_FACTS)) next.facts = next.facts.replace(OLD_PRIVATE_FACTS, NEW_PRIVATE_FACTS);
  next.hours = next.hours.map((row) => row.activity === "dinner" && row.end === "19:30" ? { ...row, end: "20:00" } : row);
  for (const [k, m] of Object.entries(websiteSeed.menus)) {
    if (!next.menus[k]) next.menus[k] = structuredClone(m);
    else if (next.menus[k].url.startsWith("/api/toast/public/menu/")) next.menus[k] = { ...next.menus[k], url: m.url };
  }
  return next;
}
