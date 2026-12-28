import { z } from "zod";

/**
 * Content model for the page-turning event book (Media Center > Special Events > Event Book).
 * The AI editor changes this data only. It never writes HTML, and every change must pass this schema.
 */

export const EVENT_BOOK_SLUG = "celebrate";
/** The scrolling web page made from the same content. */
export const EVENT_PAGE_SLUG = "private-events";
/** The promotional page. Its pages carry site: "why" and never appear in the web page or flip book above. */
export const EVENT_WHY_SLUG = "why-nashoba";

/** Photos that ship with the app in public/event-book/img. Key = file name without .jpg. */
export const EVENT_BOOK_PHOTOS: Record<string, string> = {
  set1: "The Pavilion set for a wedding",
  set2: "The Pavilion with round tables and an open floor",
  sunset: "Bride and groom walking hand in hand across the lawn at sunset",
  orchardceremony: "Wedding ceremony beside the apple trees in bloom",
  lawnceremony: "Wedding ceremony on the lawn with the hills and church steeple behind",
  dance: "Guests dancing in the Pavilion",
  cake: "Three-tier wedding cake with fresh roses",
  harvestrow: "Rows of vines at harvest with yellow picking bins",
  fallvines: "Vineyard rows leading to bright fall maples under a blue sky",
  vineschurch: "Nashoba vines with the hills and a white church steeple behind",
  blossom: "Apple blossoms over the picnic lawn",
  aerial: "The winery, lawns and vineyard from above",
  garden: "Garden with flowers and pumpkins outside J’s Restaurant",
  barrels: "Oak wine barrels",
  still: "Copper distilling columns",
  taps: "Brewery taps and a Nashoba growler",
  bottles: "Nashoba Maiden’s Blush and Chardonnay bottles",
  dish: "Grilled chop with carrots",
  charcuterie: "Charcuterie board with fruit and cheese",
  jsroom: "J’s Restaurant dining room with a lit fireplace and white tablecloths",
  jspatio: "J’s own patio beside the restaurant, with white tablecloths under the vines",
  patio: "The winery patio, covered in vines and set for a shower",
  distillery: "Copper stills and columns in the distillery",
  terrace: "The Terrace Bar beside the vineyard",
  arborceremony: "A fall ceremony under the white arbor, with Bolton’s steeple beyond (photo: Samantha Melanson)",
  toast: "Glasses poured and waiting for a toast in the Pavilion",
  jscandle: "J’s Restaurant set by candlelight for a wedding",
  pavilion80: "The Pavilion set for 80 guests, with room to dance",
  fallmaples: "Maples in full fall color above the winery roofs",
  cupcakes: "A cupcake tower dressed with autumn leaves",
  sink: "Granite vanity and framed mirror",
  stalls: "Private stall with stone tile",
};

const text = z.string().max(1200);
const short = z.string().max(200);

/** A bundled photo name, or a photo from the Media Library. */
const image = z
  .string()
  .refine(
    (v) => Object.prototype.hasOwnProperty.call(EVENT_BOOK_PHOTOS, v) || /^\/api\/media-library\/[\w-]+\/file$/.test(v),
    { message: "Unknown photo. Use a listed photo name or a Media Library photo." },
  );
const photo = z.object({ image, alt: short });

export const eventBookBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("script"), text: short }),
  z.object({ type: z.literal("heading"), text: short, foil: z.boolean().optional() }),
  z.object({ type: z.literal("subheading"), text: short }),
  z.object({ type: z.literal("text"), text, small: z.boolean().optional() }),
  z.object({ type: z.literal("section"), heading: short, text, small: z.boolean().optional() }),
  z.object({
    type: z.literal("stats"),
    sideBySide: z.boolean().optional(),
    items: z.array(z.object({ value: short, label: short })).min(1).max(4),
  }),
  z.object({
    type: z.literal("table"),
    head: z.array(short).min(1).max(4),
    rows: z.array(z.array(short).min(1).max(4)).min(1).max(14),
  }),
  z.object({ type: z.literal("list"), items: z.array(short).min(1).max(14) }),
  z.object({ type: z.literal("photos"), photos: z.array(photo).min(1).max(3) }),
  z.object({
    type: z.literal("columns"),
    items: z.array(z.object({ heading: short, text })).min(2).max(2),
  }),
  z.object({ type: z.literal("quote"), text: z.string().max(300), by: short }),
  z.object({ type: z.literal("contact"), email: z.string().email(), address: text }),
  z.object({ type: z.literal("note"), text: z.string().max(400) }),
]);

const base = {
  id: z.string().regex(/^[a-z0-9-]{2,40}$/, "Page ids use lowercase letters, numbers and dashes"),
  /** When set, this page gets a button in the menu across the top. */
  chapter: z.string().max(24).nullish(),
  /** Sparkles when the reader reaches this page. */
  sparkle: z.boolean().optional(),
  /** Set on pages of the separate "Why Nashoba" page. */
  site: z.literal("why").nullish(),
};

export const eventBookPageSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("cover"), photo, script: short, title: short, text: short }),
  z.object({ ...base, kind: z.literal("photo"), photo, caption: short }),
  z.object({ ...base, kind: z.literal("two-photos"), photos: z.array(photo).length(2) }),
  z.object({
    ...base,
    kind: z.literal("text"),
    theme: z.enum(["paper", "wine"]),
    align: z.enum(["top", "middle", "centered"]).default("top"),
    blocks: z.array(eventBookBlockSchema).min(1).max(12),
  }),
]);

export const eventBookContentSchema = z
  .object({ title: short, pages: z.array(eventBookPageSchema).min(4).max(90) })
  .superRefine((book, ctx) => {
    const seen = new Set<string>();
    for (const page of book.pages) {
      if (seen.has(page.id)) ctx.addIssue({ code: "custom", message: `Two pages share the id "${page.id}"` });
      seen.add(page.id);
      if (page.kind === "text") {
        for (const block of page.blocks) {
          if (block.type === "table" && block.rows.some((r) => r.length !== block.head.length)) {
            ctx.addIssue({ code: "custom", message: `A table on page "${page.id}" has rows that don't match its columns` });
          }
        }
      }
    }
    if (book.pages[0]?.kind !== "cover") ctx.addIssue({ code: "custom", message: "The first page must be the cover" });
    if (book.pages[0]?.site) ctx.addIssue({ code: "custom", message: "The first page must belong to the web page" });
    const why = book.pages.filter((p) => p.site === "why");
    if (why.length && why[0].kind !== "cover") ctx.addIssue({ code: "custom", message: "The first Why Nashoba page must be its cover" });
    if (book.pages.filter((p) => p.kind === "cover").length > (why.length ? 2 : 1)) ctx.addIssue({ code: "custom", message: "Only the first page can be a cover" });
  });

export type EventBookPage = z.infer<typeof eventBookPageSchema>;
export type EventBookContent = z.infer<typeof eventBookContentSchema>;

export interface EventBookChange {
  pageId: string;
  pageName: string;
  type: "changed" | "added" | "removed" | "moved";
  before: string[];
  after: string[];
}

export interface EventBookState {
  content: EventBookContent;
  draftVersion: number;
  publishedAt: string | null;
  publishedBy: string | null;
  hasUnpublishedChanges: boolean;
  aiReady: boolean;
}

export interface EventBookHistoryItem {
  id: number;
  action: string;
  summary: string;
  instruction: string | null;
  createdBy: string | null;
  createdAt: string;
}

export function pageName(page: EventBookPage): string {
  if (page.kind === "cover") return page.site ? "Why Nashoba cover" : "Cover";
  if (page.kind === "photo") return page.caption || page.photo.alt;
  if (page.kind === "two-photos") return "Photo page";
  const h = page.blocks.find((b) => b.type === "heading");
  return h && h.type === "heading" ? h.text : page.id;
}
