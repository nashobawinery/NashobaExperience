export const MARKETING_BASELINE_YEAR = 2026;
export const MARKETING_GOAL_YEAR = 2027;
export const MARKETING_GROWTH = 0.25;

export type MarketingLeverStatus = "not_started" | "underway" | "working";

export type MarketingLever = {
  id: string;
  title: string;
  aim: string;
  status: MarketingLeverStatus;
  note: string;
};

export type MarketingQuarter = {
  quarter: string;
  focus: string;
};

export type MarketingPlan = {
  year: number;
  growthTargetPct: number;
  tribe: string;
  promise: string;
  remarkable: string;
  willNot: string;
  levers: MarketingLever[];
  quarters: MarketingQuarter[];
};

export function goalFromBaseline(baseline: number, growth = MARKETING_GROWTH): number {
  return Math.round(baseline * (1 + growth) * 100) / 100;
}

export const DEFAULT_MARKETING_PLAN: MarketingPlan = {
  year: MARKETING_GOAL_YEAR,
  growthTargetPct: 25,
  tribe: "Repeat guests, club members, and the friends they bring. Wholesale partners who can tell the farm story.",
  promise: "A season on the Nashoba farm: the tasting, the orchard, the gathering, and a bottle that carries that day home.",
  remarkable: "The farm and the season are the reason to come and the reason to talk about it. Music, food, harvest, and the pour are the ritual.",
  willNot: "We will not compete as the cheapest bottle, or train guests to wait for a discount.",
  levers: [
    {
      id: "return",
      title: "Bring the tribe back",
      aim: "Give first-time guests and lapsed regulars a specific reason to return, and give regulars a reason to bring someone.",
      status: "not_started",
      note: "",
    },
    {
      id: "visit",
      title: "Make the visit worth more",
      aim: "Tasting, a bottle to go, and club membership should feel like one ritual, so a visit leaves with more than a glass.",
      status: "not_started",
      note: "",
    },
    {
      id: "slower-days",
      title: "Give slower days a reason",
      aim: "Music, food trucks, and weekday gatherings fill days that a tasting alone does not.",
      status: "not_started",
      note: "",
    },
    {
      id: "same-story",
      title: "Tell the same story off the farm",
      aim: "Wholesale, online, labels, and the website should say what the tasting room says.",
      status: "not_started",
      note: "",
    },
  ],
  quarters: [
    { quarter: "Q1", focus: "Winter ritual and the club. Invite regulars back, and give them a reason to bring a friend." },
    { quarter: "Q2", focus: "Spring return. The orchard opens, and first visits from last fall get a reason to come again." },
    { quarter: "Q3", focus: "Harvest. This is the season people remark on. Fill the calendar and send people home with the story." },
    { quarter: "Q4", focus: "Holidays and gifts. Bottles, gatherings, and wholesale orders that carry the farm story." },
  ],
};
