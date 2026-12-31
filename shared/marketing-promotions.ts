import { MARKETING_BASELINE_YEAR, MARKETING_GOAL_YEAR } from "./marketing-program";

export const MARKETING_PROMOTION_CHANNELS = ["online", "in_store", "both"] as const;
export const MARKETING_OFFER_TYPES = ["bundle", "percent", "shipping", "gift", "access", "visit"] as const;
export const MARKETING_PROMOTION_STATUSES = ["planned", "ready", "live", "done", "cancelled"] as const;

export type MarketingPromotionChannel = (typeof MARKETING_PROMOTION_CHANNELS)[number];
export type MarketingOfferType = (typeof MARKETING_OFFER_TYPES)[number];
export type MarketingPromotionStatus = (typeof MARKETING_PROMOTION_STATUSES)[number];

export type MarketingPromotionChecklist = {
  email: boolean;
  sms: boolean;
  social: boolean;
  onsite: boolean;
  shopifyOfferLive: boolean;
  toastOfferLive: boolean;
};

export type MarketingPromotion = {
  id: number;
  year: number;
  name: string;
  startDate: string;
  endDate: string;
  offer: string;
  salesChannel: MarketingPromotionChannel;
  audience: string;
  offerType: MarketingOfferType;
  status: MarketingPromotionStatus;
  earlyAccessStart: string | null;
  earlyAccessEnd: string | null;
  shippingCutoff: string | null;
  prepNotes: string;
  setupNotes: string;
  promoCode: string | null;
  checklist: MarketingPromotionChecklist;
  resultNotes: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export type MarketingPromotionSeed = Omit<MarketingPromotion, "id" | "createdAt" | "updatedAt" | "checklist"> & {
  checklist?: Partial<MarketingPromotionChecklist>;
};

export type MarketingPromotionRevenue = {
  startDate: string;
  endDate: string;
  toast: number;
  shopify: number;
  wholesale: number;
  other: number;
  total: number;
  daysRecorded: number;
};

const EMPTY_CHECKLIST: MarketingPromotionChecklist = {
  email: false,
  sms: false,
  social: false,
  onsite: false,
  shopifyOfferLive: false,
  toastOfferLive: false,
};

export function emptyPromotionChecklist(): MarketingPromotionChecklist {
  return { ...EMPTY_CHECKLIST };
}

export function isPromotionChannel(value: unknown): value is MarketingPromotionChannel {
  return MARKETING_PROMOTION_CHANNELS.includes(value as MarketingPromotionChannel);
}

export function isOfferType(value: unknown): value is MarketingOfferType {
  return MARKETING_OFFER_TYPES.includes(value as MarketingOfferType);
}

export function isPromotionStatus(value: unknown): value is MarketingPromotionStatus {
  return MARKETING_PROMOTION_STATUSES.includes(value as MarketingPromotionStatus);
}

export function isoDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const text = String(value).trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function shiftIsoDateByYears(iso: string, years: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const nextYear = year + years;
  const lastDay = new Date(Date.UTC(nextYear, month, 0)).getUTCDate();
  const safeDay = Math.min(day, lastDay);
  return `${nextYear}-${String(month).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
}

export function priorYearWindow(startDate: string, endDate: string, yearsBack = MARKETING_GOAL_YEAR - MARKETING_BASELINE_YEAR) {
  return {
    startDate: shiftIsoDateByYears(startDate, -yearsBack),
    endDate: shiftIsoDateByYears(endDate, -yearsBack),
  };
}

function isOpenStatus(status: MarketingPromotionStatus) {
  return status !== "cancelled" && status !== "done";
}

export function pickLiveAndNext(promotions: MarketingPromotion[], today: string) {
  const open = promotions.filter((row) => isOpenStatus(row.status));
  const liveMatches = open
    .filter((row) => row.startDate <= today && today <= row.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.id - b.id);
  const nextMatches = open
    .filter((row) => row.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);
  return {
    live: liveMatches[0] ?? null,
    next: nextMatches[0] ?? null,
  };
}

export const SEED_2027_PROMOTIONS: MarketingPromotionSeed[] = [
  {
    year: 2027,
    name: "New Year Cellar",
    startDate: "2027-01-01",
    endDate: "2027-01-10",
    offer: "Subscriber early access Jan 1–2, then a mixed-case offer. Spell out whether the New Year percents replace or add to the standing 6- and 12-bottle tiers.",
    salesChannel: "both",
    audience: "Email subscribers first, then tasting-room and online guests",
    offerType: "percent",
    status: "planned",
    earlyAccessStart: "2027-01-01",
    earlyAccessEnd: "2027-01-02",
    shippingCutoff: null,
    prepNotes: "One of two true sale moments this year. Confirm stacking with standing bottle tiers: 3–5 bottles 5%, 6–11 bottles 10%, 12–23 bottles 15%, 24+ bottles 24%.",
    setupNotes: "Set the online offer in Shopify. Reuse Toast retail-event discounts where they already fit. Do not change website-shop checkout.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Valentine's Day",
    startDate: "2027-02-01",
    endDate: "2027-02-14",
    offer: "Two-bottle gift set, with in-store pickup. Ship-by Feb 10.",
    salesChannel: "both",
    audience: "Gift buyers and email subscribers",
    offerType: "gift",
    status: "planned",
    earlyAccessStart: "2027-01-30",
    earlyAccessEnd: "2027-01-31",
    shippingCutoff: "2027-02-10",
    prepNotes: "Use a two-bottle gift set rather than repeating a standing 6+ shipping line. Put the ship-by date on email, SMS, social, and on-site.",
    setupNotes: "Build the gift set in Shopify and Toast. Pickup stays in the tasting room.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Discover Nashoba",
    startDate: "2027-03-05",
    endDate: "2027-03-14",
    offer: "Six-bottle discovery bundle.",
    salesChannel: "both",
    audience: "New and returning guests",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: "2027-03-03",
    earlyAccessEnd: "2027-03-04",
    shippingCutoff: null,
    prepNotes: "Lead with the farm story and a mixed six-pack. Coordinate email, SMS, social, and on-site.",
    setupNotes: "Create the discovery bundle in Shopify and as a Toast package if the tasting room will sell it.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Easter table",
    startDate: "2027-03-20",
    endDate: "2027-03-28",
    offer: "Short gift bundle for the Easter table, as a follow-on if Discover Nashoba needs one.",
    salesChannel: "both",
    audience: "Holiday hosts and gift buyers",
    offerType: "gift",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: "2027-03-24",
    prepNotes: "Discover Nashoba ends Mar 14 and Easter is Mar 28. Keep this window short.",
    setupNotes: "Optional Shopify and Toast gift bundle. Skip if Discover already covers the table.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Spring Wine Collection",
    startDate: "2027-04-09",
    endDate: "2027-04-18",
    offer: "Featured spring wines plus an in-store flight.",
    salesChannel: "both",
    audience: "Tasting-room guests and club members",
    offerType: "visit",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: null,
    prepNotes: "Pair the featured bottles with a flight guests can book or walk into.",
    setupNotes: "Feature the spring wines on Shopify. Keep the flight on Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "AVA First Anniversary",
    startDate: "2027-04-23",
    endDate: "2027-04-26",
    offer: "Nashoba Valley AVA wines and the farm story. Anniversary Friday Apr 23 through the weekend.",
    salesChannel: "both",
    audience: "Club members, local guests, and AVA followers",
    offerType: "visit",
    status: "planned",
    earlyAccessStart: "2027-04-21",
    earlyAccessEnd: "2027-04-22",
    shippingCutoff: null,
    prepNotes: "The Nashoba Valley AVA took effect April 23, 2026, so 2027 is the first anniversary. Offer AVA bottles with a tasting rather than a shipping markdown.",
    setupNotes: "Feature AVA wines in Shopify and the tasting room. No new public percent-off.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Mother's Day",
    startDate: "2027-05-01",
    endDate: "2027-05-09",
    offer: "Mother's Day gift bundle. Ship-by May 5.",
    salesChannel: "both",
    audience: "Gift buyers and email subscribers",
    offerType: "gift",
    status: "planned",
    earlyAccessStart: "2027-04-29",
    earlyAccessEnd: "2027-04-30",
    shippingCutoff: "2027-05-05",
    prepNotes: "Put the ship-by date on every gift message. In-store pickup can run through May 9.",
    setupNotes: "Build the gift bundle in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Memorial Day weekend",
    startDate: "2027-05-27",
    endDate: "2027-05-31",
    offer: "Visit plus a bottle to go.",
    salesChannel: "in_store",
    audience: "Holiday weekend visitors",
    offerType: "visit",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: null,
    prepNotes: "Mother's Day ends May 9 and Memorial Day is May 31. Use this window for a visit, not a new public sale.",
    setupNotes: "Tasting-room only. Toast can ring the bottle-to-go with standing tiers.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Father's Day and Summer Sipping",
    startDate: "2027-06-11",
    endDate: "2027-06-20",
    offer: "Summer six-pack and a gift for Dad. Father's Day falls on June 20.",
    salesChannel: "both",
    audience: "Gift buyers, summer visitors, and email subscribers",
    offerType: "gift",
    status: "planned",
    earlyAccessStart: "2027-06-09",
    earlyAccessEnd: "2027-06-10",
    shippingCutoff: "2027-06-16",
    prepNotes: "Name Father's Day in the campaign. Summer Sipping already covers June 20.",
    setupNotes: "Build the summer six-pack and Dad gift in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Red, White and Blue",
    startDate: "2027-07-01",
    endDate: "2027-07-05",
    offer: "Three-bottle Red, White and Blue bundle.",
    salesChannel: "both",
    audience: "Holiday weekend guests and email subscribers",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: "2027-06-29",
    earlyAccessEnd: "2027-06-30",
    shippingCutoff: "2027-06-30",
    prepNotes: "Keep the bundle as the offer. Coordinate email, SMS, social, and on-site around July 4.",
    setupNotes: "Create the three-bottle bundle in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Summer Send-Off",
    startDate: "2027-08-13",
    endDate: "2027-08-22",
    offer: "Last summer releases and a visit.",
    salesChannel: "both",
    audience: "Summer guests and email subscribers",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: "2027-08-11",
    earlyAccessEnd: "2027-08-12",
    shippingCutoff: null,
    prepNotes: "Use last-of-summer releases rather than repeating a standing 6+ shipping line.",
    setupNotes: "Feature the last summer releases in Shopify and the tasting room.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Labor Day weekend",
    startDate: "2027-09-03",
    endDate: "2027-09-06",
    offer: "Harvest visit over Labor Day weekend.",
    salesChannel: "in_store",
    audience: "Holiday weekend visitors",
    offerType: "visit",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: null,
    prepNotes: "Split the Labor Day visit from the estate harvest bundle so September is not one long window.",
    setupNotes: "Tasting-room visit. No separate Shopify discount required.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Estate Harvest Collection",
    startDate: "2027-09-10",
    endDate: "2027-09-30",
    offer: "Estate harvest bundle.",
    salesChannel: "both",
    audience: "Club members and harvest-season guests",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: "2027-09-08",
    earlyAccessEnd: "2027-09-09",
    shippingCutoff: null,
    prepNotes: "Starts after Labor Day so the visit weekend and the bundle each have their own urgency.",
    setupNotes: "Create the estate bundle in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Taste of Fall",
    startDate: "2027-10-01",
    endDate: "2027-10-31",
    offer: "In-store seasonal tasting, with weekend take-home bundles.",
    salesChannel: "in_store",
    audience: "October visitors",
    offerType: "visit",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: null,
    prepNotes: "Keep the visit focus. Weekend take-home bundles give guests something to carry out.",
    setupNotes: "Tasting and weekend bundles stay on Toast. No sitewide markdown.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Thanksgiving",
    startDate: "2027-11-12",
    endDate: "2027-11-24",
    offer: "Seasonal Thanksgiving bundles. Ship-by before the holiday.",
    salesChannel: "both",
    audience: "Holiday hosts and gift buyers",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: "2027-11-10",
    earlyAccessEnd: "2027-11-11",
    shippingCutoff: "2027-11-20",
    prepNotes: "Thanksgiving is Thursday, Nov 25. Run the window through Nov 24 and publish the ship-by date.",
    setupNotes: "Build seasonal bundles in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Black Friday weekend",
    startDate: "2027-11-26",
    endDate: "2027-11-28",
    offer: "Cellar-case offer. Club early access Thanksgiving night. Spell out whether the percents replace or add to the standing bottle tiers.",
    salesChannel: "both",
    audience: "Club members Thanksgiving night, then the public",
    offerType: "percent",
    status: "planned",
    earlyAccessStart: "2027-11-25",
    earlyAccessEnd: "2027-11-25",
    shippingCutoff: null,
    prepNotes: "Second true sale moment of the year. Reuse the existing Toast Black Friday discount where it already fits.",
    setupNotes: "Set the online cellar-case offer in Shopify. Ring Toast with the existing Black Friday discount.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Cyber Monday",
    startDate: "2027-11-29",
    endDate: "2027-12-02",
    offer: "Subscriber offer for Cyber Monday through Dec 2.",
    salesChannel: "online",
    audience: "Email subscribers",
    offerType: "access",
    status: "planned",
    earlyAccessStart: "2027-11-29",
    earlyAccessEnd: "2027-12-02",
    shippingCutoff: null,
    prepNotes: "End Cyber Monday on Dec 2 so Holiday Gifting can own December. Prefer subscriber early access over a public markdown.",
    setupNotes: "Online only. Set the subscriber offer in Shopify. Do not add a website-shop promo-code field.",
    promoCode: null,
    resultNotes: "",
  },
  {
    year: 2027,
    name: "Holiday Gifting",
    startDate: "2027-12-01",
    endDate: "2027-12-24",
    offer: "Gift bundles at several price points. Ship-by around Dec 15.",
    salesChannel: "both",
    audience: "Gift buyers, club members, and email subscribers",
    offerType: "gift",
    status: "planned",
    earlyAccessStart: "2027-11-29",
    earlyAccessEnd: "2027-11-30",
    shippingCutoff: "2027-12-15",
    prepNotes: "Holiday Gifting owns December after Cyber Monday. Put the shipping cutoff on every gift message.",
    setupNotes: "Build gift bundles at several price points in Shopify and Toast.",
    promoCode: null,
    resultNotes: "",
  },
];
