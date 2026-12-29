import { Router } from "express";
import { db } from "../db";
import { sql, eq, and, inArray, or } from "drizzle-orm";
import { isPlatformAuthenticated, requirePlatformRole } from "../platformAuth";
import { toastMenus, toastMenuGroups, toastMenuItems, staffPrintMenus, toastMenuEmbedConfigs, toastProductMap, products } from "@shared/schema";
import { chooseText } from "@shared/toast-menu-text";
import {
  toastApiRequest,
  toastApiWrite,
  getToastToken,
  getRestaurants,
  getRestaurantInfo,
  getMenus,
  syncOrdersBatch,
  syncGuestFromOrder,
  refreshSegments,
} from "./toast-api";

/** In-menu "section" lines stored in Toast as normal items (no item type to style). */
type ToastItemLike = {
  type?: string | null;
  price?: string | null;
  description?: string | null;
  sizePrices?: string | null;
  imageUrl?: string | null;
  name: string;
  suggestedPairing?: string | null;
  isSpecial?: boolean | null;
  hidePrice?: boolean | null;
};

// Names that clearly denote a course/section heading rather than a dish, even
// if a stray description/pairing/price got attached to the row in Toast.
const COURSE_LABEL_WORDS = new Set([
  "starters", "starter", "appetizers", "appetisers", "appetizer", "apps",
  "mains", "main", "main courses", "main course", "entrees", "entrées", "entree", "entrée",
  "desserts", "dessert", "sides", "side", "side dishes", "salads", "salad",
  "soups", "soup", "soups & salads", "soups and salads", "small plates", "large plates",
  "shareables", "sharables", "specials", "today's specials", "todays specials",
  "beverages", "drinks", "cocktails", "wine", "wines", "beer", "beers",
  "sandwiches", "burgers", "pizzas", "pizza", "pasta", "pastas", "flatbreads",
  "brunch", "lunch", "dinner", "breakfast", "kids", "kids menu",
  "cheese", "charcuterie", "raw bar", "from the sea", "from the land", "to share",
]);

type CustomPrintLine = {
  kind: "banner" | "header" | "note" | "course" | "course-note";
  text: string;
  placement: string;
  align: "left" | "center" | "right";
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
};

type ItemPrintStyles = Record<string, number>;
type ItemAllergenMap = Record<string, string[]>;

const ALLOWED_ALLERGEN_TAGS = new Set(["GF", "GFO", "V", "VG", "DF", "NF"]);

const KNOLL_LEAF_ICON =
  `<svg class="dietary-leaf" viewBox="0 0 16 16" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 1.5 C4.5 4 3 7 3.5 10.5 C5.5 10 7 8.5 8 7 C9 8.5 10.5 10 12.5 10.5 C13 7 11.5 4 8 1.5 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7 V14" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`;

function normalizeMenuLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Inline engraved (vector) flourishes. They use currentColor so they inherit the ornament color in both screen and print. */
const ORNAMENT_SVG_STYLE = 'height:auto;display:inline-block;vertical-align:middle';
const MENU_ORNAMENT_SVGS: Record<string, string> = {
  "svg-scroll": `<svg viewBox="0 0 260 28" style="width:min(260px,60%);${ORNAMENT_SVG_STYLE}" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M14 14 C 54 14 74 4 98 13 C 110 17 120 17 130 14"/><path d="M246 14 C 206 14 186 4 162 13 C 150 17 140 17 130 14"/></g><path d="M122 14 L130 7 L138 14 L130 21 Z" fill="currentColor"/><circle cx="14" cy="14" r="1.8" fill="currentColor"/><circle cx="246" cy="14" r="1.8" fill="currentColor"/></svg>`,
  "svg-filigree": `<svg viewBox="0 0 280 30" style="width:min(280px,66%);${ORNAMENT_SVG_STYLE}" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M18 15 C 52 15 60 6 78 10 C 90 13 86 23 76 20 C 68 18 72 10 86 13 C 108 18 120 16 140 15"/><path d="M262 15 C 228 15 220 6 202 10 C 190 13 194 23 204 20 C 212 18 208 10 194 13 C 172 18 160 16 140 15"/></g><path d="M132 15 L140 8 L148 15 L140 22 Z" fill="currentColor"/></svg>`,
  "svg-leaf": `<svg viewBox="0 0 260 30" style="width:min(260px,62%);${ORNAMENT_SVG_STYLE}" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M16 15 C 56 15 92 15 120 15"/><path d="M244 15 C 204 15 168 15 140 15"/></g><g fill="currentColor"><path d="M86 15 C 88 8 100 6 104 12 C 100 14 92 14 86 15 Z"/><path d="M174 15 C 172 8 160 6 156 12 C 160 14 168 14 174 15 Z"/><path d="M122 15 L130 8 L138 15 L130 22 Z"/></g><circle cx="16" cy="15" r="1.6" fill="currentColor"/><circle cx="244" cy="15" r="1.6" fill="currentColor"/></svg>`,
  "svg-deco": `<svg viewBox="0 0 260 26" style="width:min(260px,58%);${ORNAMENT_SVG_STYLE}" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><line x1="20" y1="13" x2="104" y2="13"/><line x1="240" y1="13" x2="156" y2="13"/><path d="M104 13 L116 6 L116 20 Z" fill="currentColor" stroke="none"/><path d="M156 13 L144 6 L144 20 Z" fill="currentColor" stroke="none"/></g><circle cx="130" cy="13" r="4"/><circle cx="130" cy="13" r="1.6" fill="currentColor"/></svg>`,
};

/** Decorative header dividers ("scrolls") that can appear under the title/header. */
const MENU_ORNAMENTS: Record<string, string> = {
  none: "",
  line: "&mdash;",
  floral: "&#10086;",
  "floral-trio": "&#10087; &#10086; &#10087;",
  fleur: "&#9884;",
  stars: "&#10038; &#10038; &#10038;",
  diamonds: "&#10070; &#10070; &#10070;",
  swirl: "&#10078;&nbsp;&#10086;&nbsp;&#10079;",
  wave: "&#12316;&#12316;&#12316;",
  ...MENU_ORNAMENT_SVGS,
};

/**
 * Resolve the ornament HTML for a menu header.
 * If no explicit style is provided, fine-dining defaults to a simple line and
 * other templates default to no ornament (preserving prior behavior).
 */
function resolveMenuOrnament(styleParam: string | undefined, template: string): string {
  const style = (styleParam || "").trim();
  const resolved = style || (template === "fine-dining" ? "line" : "none");
  const content = MENU_ORNAMENTS[resolved] ?? MENU_ORNAMENTS.line;
  return content ? `<div class="ornament">${content}</div>` : "";
}

/** Default pickup note shown in the Knoll template footer box when no custom footer is set. */
const KNOLL_DEFAULT_FOOTER =
  "We will send a text when your food is ready for pick up at the Snack Shack counter. Please have your order # ready. Drinks will be delivered to your table.";

const KNOLL_LUNCH_BANNER_TITLE = "LUNCH ON THE KNOLL";

function stripHtmlToPlain(text: string): string {
  return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Detect legacy in-column "Lunch on the Knoll" content (custom lines or Toast rows). */
function isKnollLunchBannerTitleText(plain: string): boolean {
  const t = plain.toUpperCase().replace(/\s+/g, " ").trim();
  return t.includes("LUNCH ON THE KNOLL") || t === KNOLL_LUNCH_BANNER_TITLE;
}

function isKnollLunchBannerNoteText(plain: string): boolean {
  const t = plain.toUpperCase();
  return t.includes("SERVING LUNCH DAILY") || t.includes("PHYSICAL GIFT CARD");
}

function isKnollLunchBannerToastItem(item: { name?: string | null; description?: string | null }): boolean {
  const name = stripHtmlToPlain(item.name || "");
  if (isKnollLunchBannerTitleText(name)) return true;
  // Toast sometimes stores the whole lunch blurb as a single header/description row.
  const desc = stripHtmlToPlain(item.description || "");
  return isKnollLunchBannerTitleText(desc) || (isKnollLunchBannerNoteText(desc) && name.length <= 40 && !/\d/.test(name));
}

/**
 * Remove lunch-banner custom print lines from the column flow. If the dedicated
 * banner query params are empty, promote the first matching title/note so older
 * saves still render as a full-width intro banner.
 */
function migrateKnollLunchBannerLines(
  lines: CustomPrintLine[],
  bannerTitle: string,
  bannerNote: string,
): { lines: CustomPrintLine[]; bannerTitle: string; bannerNote: string } {
  let title = bannerTitle;
  let note = bannerNote;
  const titleNorm = stripHtmlToPlain(title).toUpperCase();
  const noteNorm = stripHtmlToPlain(note).toUpperCase();
  const kept: CustomPrintLine[] = [];
  for (const line of lines) {
    const plain = stripHtmlToPlain(line.text);
    const plainUp = plain.toUpperCase();
    // Include course lines — those are easy to "lose" in the UI (edited only via heading icon).
    const isTitleKind = line.kind === "banner" || line.kind === "header" || line.kind === "course";
    const isNoteKind = line.kind === "note" || line.kind === "banner" || line.kind === "course-note";
    const titleLike =
      (isTitleKind && isKnollLunchBannerTitleText(plain)) ||
      (isTitleKind && !!titleNorm && (plainUp === titleNorm || plainUp.includes(titleNorm)));
    const noteLike =
      (isNoteKind && isKnollLunchBannerNoteText(plain)) ||
      (isNoteKind && !!noteNorm && (plainUp === noteNorm || plainUp.includes(noteNorm)));
    if (titleLike) {
      if (!title) title = plain;
      continue;
    }
    if (noteLike) {
      if (!note) note = plain;
      continue;
    }
    kept.push(line);
  }
  return { lines: kept, bannerTitle: title, bannerNote: note };
}

/** Real NVW mark from client/public — same asset used across the app (/nvw-logo.png). */
function buildKnollLogoHtml(req: { protocol: string; get: (name: string) => string | undefined }): string {
  const host = (req.get("host") || "").replace(/"/g, "");
  const proto = (req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
  const src = host ? `${proto}://${host}/nvw-logo.png` : "/nvw-logo.png";
  return `<div class="knoll-logo">
  <img src="${src}" alt="Nashoba Valley Winery" class="knoll-logo-img" />
</div>`;
}

type KnollTypoElem = { font: string; size: number; bold: boolean; italic: boolean };

const KNOLL_HEADER_COLORS: Record<string, string> = {
  pink: "#ec4899",
  black: "#111111",
  navy: "#1e3a5f",
  burgundy: "#7f1d1d",
  forest: "#14532d",
  teal: "#0f766e",
  charcoal: "#374151",
  orange: "#c2410c",
  plum: "#6b21a8",
};

function resolveKnollHeaderColor(raw: string | undefined): string {
  const key = (raw || "pink").trim().toLowerCase();
  if (KNOLL_HEADER_COLORS[key]) return KNOLL_HEADER_COLORS[key];
  // Allow a safe custom hex (#RGB or #RRGGBB)
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(key)) return key;
  return KNOLL_HEADER_COLORS.pink;
}

function buildKnollCss(opts: {
  gFontsUrl: string;
  typo: Record<string, KnollTypoElem>;
  ptRem: (pt: number) => string;
  fw: (b: boolean) => string;
  fst: (i: boolean) => string;
  columnCount: number;
  scale: number;
  dietaryTagsCss: string;
  customPrintLineCss: string;
  hdrTypo: KnollTypoElem;
  hdr2Typo: KnollTypoElem;
  ftrTypo: KnollTypoElem;
  bannerTypo: KnollTypoElem;
  bannerNoteTypo: KnollTypoElem;
  headerColor: string;
}): string {
  const { gFontsUrl, typo, ptRem, fw, fst, columnCount, scale, dietaryTagsCss, customPrintLineCss, hdrTypo, hdr2Typo, ftrTypo, bannerTypo, bannerNoteTypo, headerColor } = opts;
  const cols = Math.max(1, columnCount);
  return `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #fff; color: #111; min-height: 100vh; font-size: 14px; }
        .menu-container { max-width: 8.5in; margin: 0 auto; padding: 16px 20px 20px; }
        .knoll-header-bar { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 8px; background: ${headerColor}; color: #fff; padding: 10px 14px; margin: 0 0 14px; }
        .knoll-header-side { letter-spacing: 0.04em; opacity: 0.95; line-height: 1.2; }
        .knoll-header-left { text-align: left; justify-self: start; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; }
        .knoll-header-right { text-align: right; justify-self: end; font-family: '${hdr2Typo.font}', sans-serif; font-size: ${ptRem(hdr2Typo.size)}rem; font-weight: ${fw(hdr2Typo.bold)}; font-style: ${fst(hdr2Typo.italic)}; }
        .menu-title { font-family: '${typo.title.font}', sans-serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; letter-spacing: 0.14em; text-transform: uppercase; color: #fff; margin: 0; line-height: 1.1; }
        .menu-subtitle, .ornament { display: none; }
        .custom-header { display: none; }
        /* Outside the column container on purpose — column-span:all is unreliable in Chromium print. */
        .knoll-intro-banner { display: block; width: 100%; max-width: 100%; box-sizing: border-box; border: 1.5px solid #111; padding: 10px 14px; margin: 0 0 14px; text-align: center; break-inside: avoid; }
        .knoll-intro-banner-title { font-family: '${bannerTypo.font}', sans-serif; font-size: ${ptRem(bannerTypo.size)}rem; font-weight: ${fw(bannerTypo.bold)}; font-style: ${fst(bannerTypo.italic)}; text-transform: uppercase; letter-spacing: 0.06em; color: #111; line-height: 1.2; }
        .knoll-intro-banner-note { font-family: '${bannerNoteTypo.font}', sans-serif; font-size: ${ptRem(bannerNoteTypo.size)}rem; font-weight: ${fw(bannerNoteTypo.bold)}; font-style: ${fst(bannerNoteTypo.italic)}; color: #333; margin-top: 4px; line-height: 1.4; }
        .menu-groups-container { column-count: ${cols}; column-gap: 24px; column-rule: 1.5px solid #111; column-fill: balance; }
        /* Allow groups to split across columns — Knoll often has one Toast group with many course headers inside. */
        .menu-group { break-inside: auto; page-break-inside: auto; margin-bottom: 14px; }
        .group-name { font-family: '${typo.group.font}', sans-serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-transform: uppercase; letter-spacing: 0.06em; text-align: left; color: #111; margin: 0 0 2px; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1.5px; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
        .group-divider { display: none; }
        .group-note { font-family: '${typo.desc.font}', sans-serif; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; font-style: italic; color: #333; margin: 0 0 6px; line-height: 1.2; break-after: avoid; page-break-after: avoid; }
        .custom-print-line--course { text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700 !important; text-align: center !important; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1.5px; margin: 8px 0 0; break-inside: avoid; break-after: avoid; page-break-after: avoid; color: #111; }
        .custom-print-line--course-note { text-align: center !important; font-style: italic !important; font-weight: 400 !important; margin: 0 0 6px; line-height: 1.2; color: #333; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
        .custom-print-line--banner, .custom-print-line--header { text-transform: uppercase; letter-spacing: 0.05em; margin: 10px 0 4px; }
        .menu-item { text-align: left; margin-bottom: 8px; break-inside: avoid; }
        .item-header { display: flex; align-items: baseline; gap: 4px; width: 100%; }
        .item-name { font-family: '${typo.item.font}', sans-serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; text-transform: uppercase; letter-spacing: 0.03em; color: #111; flex: 0 1 auto; max-width: 72%; }
        .item-dots { flex: 1 1 auto; border-bottom: 1px dotted #555; margin: 0 4px 0.2em; min-width: 12px; height: 0; align-self: flex-end; opacity: 0.75; }
        .item-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; color: #111; white-space: nowrap; flex: 0 0 auto; }
        .item-sizes { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; color: #333; margin-top: 2px; }
        .size-entry { white-space: nowrap; }
        .size-sep { margin: 0 5px; opacity: 0.4; }
        .item-description { font-family: '${typo.desc.font}', sans-serif; font-size: ${ptRem(typo.desc.size)}rem; font-weight: ${fw(typo.desc.bold)}; font-style: ${fst(typo.desc.italic)}; color: #333; margin-top: 1px; line-height: 1.25; }
        .item-pairing { font-family: '${typo.pairing.font}', sans-serif; font-size: ${ptRem(typo.pairing.size)}rem; font-weight: ${fw(typo.pairing.bold)}; font-style: ${fst(typo.pairing.italic)}; color: #444; margin-top: 0; line-height: 1.2; }
        .item-pairing::before { content: "Pairing: "; }
        .item-image-wrap { display: none; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tags { margin-left: 2px; flex: 0 0 auto; display: inline-flex; align-items: center; gap: 2px; }
        .dietary-tag { width: 1.4em; height: 1.4em; border-radius: 50%; padding: 0; display: inline-flex; align-items: center; justify-content: center; font-size: 0.55rem; font-weight: 700; letter-spacing: 0; background: #fff; color: #111; border: 1.5px solid #111; margin-left: 0; line-height: 1; }
        .dietary-tag--leaf { border-color: #166534; color: #166534; }
        .dietary-leaf { width: 0.85em; height: 0.85em; display: block; }
        .special-badge { background: #111; color: #fff; border: none; border-radius: 2px; }
        .knoll-footer { margin-top: 12px; width: 100%; }
        .knoll-footer-row { display: flex; flex-direction: column; align-items: stretch; gap: 10px; width: 100%; }
        .knoll-logo { display: flex; flex-direction: column; align-items: center; flex: 0 0 auto; align-self: center; order: 2; }
        .knoll-logo-img { width: 72px; height: auto; max-height: 72px; object-fit: contain; display: block; }
        .knoll-note-box { background: #111; color: #fff; padding: 12px 14px; width: 100%; max-width: none; box-sizing: border-box; flex: 0 0 auto; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; line-height: 1.4; text-align: left; order: 1; }
        .footer { text-align: left; margin-top: 10px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #666; letter-spacing: 0.02em; line-height: 1.45; }
        .custom-footer { display: none; }
        .page-break { border-top: 2px dashed #ccc; padding-top: 16px; margin-top: 8px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #999; }
        .item-page-break { border-top: 2px dashed #ccc; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #999; }
        @page { size: letter; margin: 0.35in 0.4in; }
        @media print {
          html { font-size: ${Math.round(scale * 0.85)}%; }
          body { background: white; color: #111; display: block; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .menu-container { padding: 0; max-width: none; }
          .knoll-header-bar { -webkit-print-color-adjust: exact; print-color-adjust: exact; margin-bottom: 10px; }
          .menu-groups-container { column-count: ${cols}; column-gap: 22px; column-rule: 1.5px solid #111; column-fill: balance; }
          .menu-group { margin-bottom: 10px; break-inside: auto; page-break-inside: auto; }
          .menu-item { margin-bottom: 6px; break-inside: avoid; page-break-inside: avoid; }
          .group-name, .custom-print-line--course, .custom-print-line--course-note { break-after: avoid; page-break-after: avoid; }
          .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.95).toFixed(3)}rem; }
          .item-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.95).toFixed(3)}rem; }
          .item-price { font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.95).toFixed(3)}rem; }
          .item-description { font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; }
          .knoll-note-box { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; }
          .page-break::before { display: none; }
          .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; }
          .item-page-break::before { display: none; }
        }
        @media (max-width: 600px) {
          .menu-groups-container { column-count: 1; column-rule: none; }
          .knoll-header-bar { grid-template-columns: 1fr; text-align: center; gap: 4px; }
          .knoll-header-left, .knoll-header-right { text-align: center; justify-self: center; }
          .knoll-footer-row { flex-direction: column; align-items: stretch; }
          .knoll-note-box { max-width: none; width: 100%; }
        }`;
}

function isToastInMenuSectionRow(item: ToastItemLike): boolean {
  if (item.isSpecial) return false;
  const t = (item.type || "").toLowerCase();
  if (t) {
    if (/\b(header|heading|subheader|subgroup|separator|label|section|divider|title)\b/.test(t)) return true;
    if (t.includes("groupheader") || t.includes("menuhead") || t === "subgroup") return true;
  }
  const p = item.price;
  const num = p != null && p !== "" ? parseFloat(p) : NaN;
  // A visible, real (non-hidden) price means this is a dish, never a heading.
  const hasVisiblePrice = !isNaN(num) && num > 0 && !item.hidePrice;
  if (hasVisiblePrice) return false;
  const raw = (item.name || "").trim();
  const lower = raw.toLowerCase();
  // Strong heading signals — honored even if a stray description, pairing, or
  // hidden price got attached to the row (e.g. a "MAINS" course label).
  const isAllCaps = raw.length >= 2 && raw.length <= 40 && raw === raw.toUpperCase() && /[A-Z]/.test(raw) && !/\d/.test(raw);
  if (isAllCaps || COURSE_LABEL_WORDS.has(lower)) return true;
  // Otherwise require a clean, price-less row with no description/extras.
  const noOrZeroPrice = p == null || p === "" || (!isNaN(num) && num === 0);
  if (!noOrZeroPrice) return false;
  if (item.description?.trim()) return false;
  if (item.sizePrices) return false;
  if (item.imageUrl) return false;
  if (item.suggestedPairing?.trim()) return false;
  if (raw.length < 2 || raw.length > 100) return false;
  if (raw.length > 40) return false;
  if (/\$\s*\d/.test(raw) || /^\d+(\.\d+)?$/.test(raw)) return false;
  return true;
}

function parseCustomPrintLines(value: unknown): CustomPrintLine[] {
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((line): CustomPrintLine => ({
        kind: ["banner", "header", "note", "course", "course-note"].includes(line?.kind) ? line.kind : "banner",
        text: typeof line?.text === "string" ? line.text.trim() : "",
        placement: typeof line?.placement === "string" ? line.placement : "after-title",
        align: ["left", "center", "right"].includes(line?.align) ? line.align : "center",
        font: typeof line?.font === "string" ? line.font.replace(/[^a-zA-Z0-9 ]/g, "").trim().slice(0, 60) || "Jost" : "Jost",
        size: typeof line?.size === "number" ? Math.min(72, Math.max(8, line.size)) : 14,
        bold: !!line?.bold,
        italic: !!line?.italic,
      }))
      .filter((line) => line.text.length > 0 && line.text.length <= 1000 && line.placement.length <= 160)
      .slice(0, 40);
  } catch {
    return [];
  }
}

function renderCustomPrintLines(lines: CustomPrintLine[], placement: string): string {
  return lines
    .filter((line) => line.placement === placement)
    .map((line) => {
      const style = [
        `text-align:${line.align}`,
        `font-family:'${line.font}', sans-serif`,
        `font-size:${(line.size / 12).toFixed(3)}rem`,
        `font-weight:${line.bold ? "700" : "400"}`,
        `font-style:${line.italic ? "italic" : "normal"}`,
      ].join(";");
      return `<div class="custom-print-line custom-print-line--${line.kind}" style="${style}">${sanitizeMenuDescriptionHtml(line.text)}</div>`;
    })
    .join("");
}

function parseItemPrintMeta(value: unknown): { scales: ItemPrintStyles; allergens: ItemAllergenMap } {
  const scales: ItemPrintStyles = {};
  const allergens: ItemAllergenMap = {};
  if (typeof value !== "string" || !value.trim()) return { scales, allergens };
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { scales, allergens };
    for (const [itemGuid, raw] of Object.entries(parsed)) {
      if (typeof itemGuid !== "string" || itemGuid.length > 160) continue;
      if (typeof raw === "number" || typeof raw === "string") {
        const scale = Number(raw);
        if (!Number.isNaN(scale) && scale >= 0.7 && scale <= 1.8) scales[itemGuid] = scale;
        continue;
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const obj = raw as { scale?: unknown; allergens?: unknown };
      const scale = Number(obj.scale);
      if (!Number.isNaN(scale) && scale >= 0.7 && scale <= 1.8) scales[itemGuid] = scale;
      if (Array.isArray(obj.allergens)) {
        const tags = obj.allergens
          .map((t) => String(t || "").toUpperCase().trim())
          .filter((t) => ALLOWED_ALLERGEN_TAGS.has(t))
          .slice(0, 8);
        if (tags.length > 0) allergens[itemGuid] = [...new Set(tags)];
      }
    }
    return { scales, allergens };
  } catch {
    return { scales, allergens };
  }
}

/** @deprecated use parseItemPrintMeta — kept for scale-only call sites during transition */
function parseItemPrintStyles(value: unknown): ItemPrintStyles {
  return parseItemPrintMeta(value).scales;
}

function parseItemAllergensParam(value: unknown): ItemAllergenMap {
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const allergens: ItemAllergenMap = {};
    for (const [itemGuid, raw] of Object.entries(parsed)) {
      if (typeof itemGuid !== "string" || itemGuid.length > 160 || !Array.isArray(raw)) continue;
      const tags = raw
        .map((t) => String(t || "").toUpperCase().trim())
        .filter((t) => ALLOWED_ALLERGEN_TAGS.has(t))
        .slice(0, 8);
      if (tags.length > 0) allergens[itemGuid] = [...new Set(tags)];
    }
    return allergens;
  } catch {
    return {};
  }
}

function mergeDietaryTags(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const tag of list) {
      const t = String(tag || "").toUpperCase().trim();
      if (!t || seen.has(t) || !ALLOWED_ALLERGEN_TAGS.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function renderDietaryTagsHtml(tags: string[], template: string): string {
  if (tags.length === 0) return "";
  const parts = tags.map((t) => {
    if (template === "knoll" && (t === "V" || t === "VG")) {
      return `<span class="dietary-tag dietary-tag--leaf" title="${t === "V" ? "Vegan" : "Vegetarian"}">${KNOLL_LEAF_ICON}</span>`;
    }
    return `<span class="dietary-tag" title="${t}">${t}</span>`;
  });
  return `<span class="dietary-tags">${parts.join("")}</span>`;
}

/** Descriptions: allow the same light HTML as custom headers (incl. <i> / <em>), plus <br>. */
function sanitizeMenuDescriptionHtml(str: string): string {
  const safeTags = ['br', 'b', 'strong', 'i', 'em', 'u'];
  const saved: string[] = [];
  let result = str;
  safeTags.forEach(tag => {
    const re = new RegExp(`</?${tag}\\b[^>]*>`, 'gi');
    result = result.replace(re, (m) => { const p = `___HTAG${saved.length}___`; saved.push(m); return p; });
  });
  result = result.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  saved.forEach((tag, i) => { result = result.split(`___HTAG${i}___`).join(tag); });
  return result;
}

const router = Router();
const isAuthenticated = isPlatformAuthenticated;
const isAdmin = requirePlatformRole(['super_admin']);
let ensureEmbedConfigColumnsPromise: Promise<void> | null = null;

function ensureEmbedConfigColumns(): Promise<void> {
  if (!ensureEmbedConfigColumnsPromise) {
    ensureEmbedConfigColumnsPromise = db.execute(sql`
      ALTER TABLE toast_menu_embed_configs
      ADD COLUMN IF NOT EXISTS custom_print_lines text,
      ADD COLUMN IF NOT EXISTS custom_title text,
      ADD COLUMN IF NOT EXISTS hide_title boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS item_print_styles text,
      ADD COLUMN IF NOT EXISTS hide_course_headings boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS ornament varchar(30) DEFAULT 'auto',
      ADD COLUMN IF NOT EXISTS ornament_position varchar(20) DEFAULT 'below-title',
      ADD COLUMN IF NOT EXISTS typography text,
      ADD COLUMN IF NOT EXISTS header2 text,
      ADD COLUMN IF NOT EXISTS footer2 text
    `).then(() => undefined);
  }
  return ensureEmbedConfigColumnsPromise;
}

export async function ensureToastMenuTextColumns(): Promise<void> {
  await db.execute(sql`ALTER TABLE toast_menu_items ADD COLUMN IF NOT EXISTS toast_description text`);
  await db.execute(sql`ALTER TABLE toast_menu_items ADD COLUMN IF NOT EXISTS toast_pairing text`);
}

router.get("/status", isAuthenticated, async (_req, res) => {
  try {
    const hasClientId = !!process.env.TOAST_CLIENT_ID;
    const hasClientSecret = !!process.env.TOAST_CLIENT_SECRET;
    const configured = hasClientId && hasClientSecret;

    let authenticated = false;
    let restaurants: any[] = [];

    if (configured) {
      try {
        await getToastToken();
        authenticated = true;
        restaurants = await getRestaurants();
      } catch (err: any) {
        console.error("[Toast API] Status check auth error:", err.message);
      }
    }

    const lastSync = await db.execute(sql`
      SELECT MAX(updated_at) as last_sync
      FROM toast_guests
      WHERE updated_at > imported_at
    `);

    const syncStats = await db.execute(sql`
      SELECT
        COUNT(*) as total_guests,
        COUNT(CASE WHEN updated_at > imported_at THEN 1 END) as api_synced,
        COUNT(CASE WHEN email1 IS NOT NULL AND email1 != '' THEN 1 END) as with_email,
        COUNT(CASE WHEN phone1 IS NOT NULL AND phone1 != '' THEN 1 END) as with_phone
      FROM toast_guests
    `);

    const stats: any = syncStats.rows[0];

    res.json({
      configured,
      authenticated,
      restaurants: restaurants.map((r: any) => ({
        guid: r.restaurantGuid,
        name: r.restaurantName,
        location: r.locationName || null,
      })),
      lastSync: lastSync.rows[0]?.last_sync || null,
      stats: {
        totalGuests: Number(stats.total_guests),
        apiSynced: Number(stats.api_synced),
        withEmail: Number(stats.with_email),
        withPhone: Number(stats.with_phone),
      },
    });
  } catch (error: any) {
    console.error("[Toast API] Status error:", error.message);
    res.status(500).json({ error: "Failed to check Toast API status" });
  }
});

router.get("/restaurants", isAuthenticated, async (_req, res) => {
  try {
    const restaurants = await getRestaurants();
    res.json({
      restaurants: restaurants.map((r: any) => ({
        guid: r.restaurantGuid,
        name: r.restaurantName,
        location: r.locationName || null,
        managementGroupGuid: r.managementGroupGuid || null,
      })),
    });
  } catch (error: any) {
    console.error("[Toast API] Restaurants error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

router.get("/restaurants/:guid", isAuthenticated, async (req, res) => {
  try {
    const info = await getRestaurantInfo(req.params.guid);
    res.json(info);
  } catch (error: any) {
    console.error("[Toast API] Restaurant info error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

router.post("/sync/orders", isAdmin, async (req, res) => {
  try {
    const { restaurantGuid, startDate, endDate } = req.body;

    if (!restaurantGuid || !startDate || !endDate) {
      return res.status(400).json({
        error: "restaurantGuid, startDate, and endDate are required",
      });
    }

    console.log(`[Toast Sync] Starting order sync for ${restaurantGuid}: ${startDate} to ${endDate}`);
    const result = await syncOrdersBatch(restaurantGuid, startDate, endDate);
    console.log(`[Toast Sync] Complete:`, result);

    res.json({
      message: "Order sync complete",
      ...result,
    });
  } catch (error: any) {
    console.error("[Toast Sync] Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

router.post("/sync/segments", isAdmin, async (_req, res) => {
  try {
    const updated = await refreshSegments();
    res.json({ message: "Segments refreshed", updated });
  } catch (error: any) {
    console.error("[Toast Sync] Segment refresh error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

router.post("/webhook", async (req, res) => {
  res.status(200).json({ received: true });

  try {
    const event = req.body;
    const eventType = event.eventType || event.type;

    console.log(`[Toast Webhook] Received event: ${eventType}`);

    if (eventType === "ORDER_COMPLETED" || eventType === "ORDER_PAID") {
      const order = event.order || event.data?.order;
      if (order) {
        const result = await syncGuestFromOrder(order);
        console.log(`[Toast Webhook] Guest sync result:`, result);
      }
    }
  } catch (err: any) {
    console.error("[Toast Webhook] Processing error:", err.message);
  }
});

router.get("/sync/history", isAuthenticated, async (_req, res) => {
  try {
    const history = await db.execute(sql`
      SELECT
        DATE(updated_at) as sync_date,
        COUNT(*) as records_updated,
        COUNT(CASE WHEN updated_at > imported_at AND DATE(updated_at) = DATE(imported_at) THEN 1 END) as new_records
      FROM toast_guests
      WHERE updated_at > imported_at
      GROUP BY DATE(updated_at)
      ORDER BY sync_date DESC
      LIMIT 30
    `);

    res.json({ history: history.rows });
  } catch (error: any) {
    console.error("[Toast API] Sync history error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

// ===================== Toast Menu Routes =====================

router.get("/menus/debug-raw", isAuthenticated, async (req, res) => {
  try {
    const restaurantGuid = req.query.restaurantGuid as string;
    if (!restaurantGuid) return res.status(400).json({ error: "restaurantGuid required" });
    const rawResponse = await getMenus(restaurantGuid);
    let menuList: any[] = Array.isArray(rawResponse) ? rawResponse : (rawResponse as any).menus || [];
    const result: any[] = [];
    for (const menu of menuList.slice(0, 3)) {
      const groups = menu.menuGroups || menu.groups || [];
      for (const group of groups.slice(0, 3)) {
        const items = group.menuItems || group.items || [];
        for (const item of items.slice(0, 5)) {
          result.push({ menu: menu.name, group: group.name, item: item.name, price: item.price, pricingStrategy: item.pricingStrategy, menuItemPrices: item.menuItemPrices, modifierGroups: item.modifierGroups?.slice(0, 1), allKeys: Object.keys(item) });
        }
      }
    }
    res.json(result);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get("/menus/available", isAuthenticated, async (req, res) => {
  try {
    const restaurantGuid = req.query.restaurantGuid as string;
    if (!restaurantGuid) {
      return res.status(400).json({ error: "restaurantGuid is required" });
    }

    console.log(`[Toast Menus] Fetching available menus for restaurant ${restaurantGuid}`);
    const rawResponse = await getMenus(restaurantGuid);

    let menuList: any[] = [];
    if (Array.isArray(rawResponse)) {
      menuList = rawResponse;
    } else if (rawResponse && typeof rawResponse === "object") {
      const obj = rawResponse as Record<string, any>;
      menuList = obj.menus || obj.data || [rawResponse];
    }

    const totalCount = menuList.length;
    menuList = menuList.filter((menu: any) => !menu.archived && !menu.deleted && !menu.deletedDate);
    console.log(`[Toast Menus] Filtered to ${menuList.length} active menus (${totalCount - menuList.length} archived/deleted excluded)`);

    const available = menuList.map((menu: any) => ({
      guid: menu.guid || menu.id || menu.menuId || "",
      name: menu.name || "Unnamed Menu",
      groupCount: (menu.menuGroups || menu.groups || menu.subgroups || []).length,
      itemCount: (menu.menuGroups || menu.groups || menu.subgroups || []).reduce(
        (acc: number, g: any) => acc + (g.menuItems || g.items || []).length, 0
      ),
    })).filter((m: any) => m.guid);

    console.log(`[Toast Menus] Found ${available.length} available menus`);
    res.json(available);
  } catch (error: any) {
    console.error("[Toast Menus] Available menus error:", error.message);
    res.status(500).json({ error: error.message || "Failed to fetch available menus" });
  }
});

export type ToastMenuSyncInput = {
  restaurantGuid: string;
  menuGuids?: string[] | null;
  groupGuids?: string[] | null;
  itemGuids?: string[] | null;
};

export type ToastMenuSyncResult = {
  success: true;
  menuCount: number;
  groupCount: number;
  itemCount: number;
  syncedAt: string;
};

export async function syncToastMenus({ restaurantGuid, menuGuids, groupGuids, itemGuids }: ToastMenuSyncInput): Promise<ToastMenuSyncResult> {
  if (!restaurantGuid) {
    throw Object.assign(new Error("restaurantGuid is required"), { status: 400 });
  }

  await ensureToastMenuTextColumns();

  const selectedGuids: string[] | null = Array.isArray(menuGuids) && menuGuids.length > 0 ? menuGuids : null;
  const selectedGroupGuids: string[] | null = Array.isArray(groupGuids) && groupGuids.length > 0 ? groupGuids : null;
  const selectedItemGuids: string[] | null = Array.isArray(itemGuids) && itemGuids.length > 0 ? itemGuids : null;
  const empty = (): ToastMenuSyncResult => ({ success: true, menuCount: 0, groupCount: 0, itemCount: 0, syncedAt: new Date().toISOString() });

  console.log(`[Toast Menus] Starting menu sync for restaurant ${restaurantGuid}${selectedGuids ? ` (${selectedGuids.length} selected)` : " (all)"}`);
  const rawResponse = await getMenus(restaurantGuid);

  let modifierGroupRefMap: Record<string, any> = {};
  let modifierOptionRefMap: Record<string, any> = {};

  if (Array.isArray(rawResponse)) {
    const firstKeys = rawResponse.length > 0 ? Object.keys(rawResponse[0]).join(", ") : "(empty)";
    console.log(`[Toast Menus] Raw response: ARRAY of ${rawResponse.length} items. First element keys: ${firstKeys}`);
  } else if (rawResponse && typeof rawResponse === "object") {
    console.log(`[Toast Menus] Raw response: OBJECT with keys: ${Object.keys(rawResponse).join(", ")}`);
  }

  let menuList: any[] = [];
  if (Array.isArray(rawResponse)) {
    menuList = rawResponse;
    if (menuList.length > 0 && (menuList[0].menus || menuList[0].modifierGroupReferences)) {
      const allMenus: any[] = [];
      for (const restaurantObj of menuList) {
        const menus = restaurantObj.menus || restaurantObj.data || [];
        allMenus.push(...menus);
        Object.assign(modifierGroupRefMap, restaurantObj.modifierGroupReferences || {});
        Object.assign(modifierOptionRefMap, restaurantObj.modifierOptionReferences || {});
      }
      menuList = allMenus;
    }
  } else if (rawResponse && typeof rawResponse === "object") {
    const obj = rawResponse as Record<string, any>;
    menuList = obj.menus || obj.data || [rawResponse];
    modifierGroupRefMap = obj.modifierGroupReferences || {};
    modifierOptionRefMap = obj.modifierOptionReferences || {};
  }

  const hasModifierMaps = Object.keys(modifierGroupRefMap).length > 0;
  console.log(`[Toast Menus] Modifier reference maps loaded: ${Object.keys(modifierGroupRefMap).length} groups, ${Object.keys(modifierOptionRefMap).length} options`);

  const priorToFilter = menuList.length;
  menuList = menuList.filter((menu: any) => !menu.archived && !menu.deleted && !menu.deletedDate);
  if (priorToFilter !== menuList.length) {
    console.log(`[Toast Menus] Excluded ${priorToFilter - menuList.length} archived/deleted menus from sync`);
  }

  if (menuList.length === 0) {
    console.warn("[Toast Menus] No menus found in response. Saved menus were left unchanged.");
    return empty();
  }

  if (selectedGuids) {
    const found = new Set(menuList.map((menu: any) => menu.guid || menu.id || menu.menuId || "").filter(Boolean));
    const missing = selectedGuids.filter((guid) => !found.has(guid));
    if (missing.length) {
      console.warn(`[Toast Menus] Selected menu missing from Toast, left unchanged: ${missing.join(", ")}`);
    }
    menuList = menuList.filter((menu: any) => selectedGuids.includes(menu.guid || menu.id || menu.menuId || ""));
    if (menuList.length === 0) {
      console.warn("[Toast Menus] None of the selected menus were in the Toast response. Saved menus were left unchanged.");
      return empty();
    }
  }

  console.log(`[Toast Menus] Syncing ${menuList.length} menus`);
  console.log(`[Toast Menus] First menu keys: ${Object.keys(menuList[0]).join(", ")}`);

  const existingItems = await db.select({
    itemGuid: toastMenuItems.itemGuid,
    hidden: toastMenuItems.hidden,
    hidePrice: toastMenuItems.hidePrice,
    isSpecial: toastMenuItems.isSpecial,
    suggestedPairing: toastMenuItems.suggestedPairing,
    description: toastMenuItems.description,
    sizePrices: toastMenuItems.sizePrices,
    toastDescription: toastMenuItems.toastDescription,
    toastPairing: toastMenuItems.toastPairing,
  }).from(toastMenuItems).where(eq(toastMenuItems.restaurantGuid, restaurantGuid));
  const existingByGuid = new Map(existingItems.map((item) => [item.itemGuid, item]));
  console.log(`[Toast Menus] Loaded ${existingByGuid.size} saved items`);

  type PendingItem = {
    itemGuid: string; groupGuid: string; menuGuid: string; restaurantGuid: string; name: string;
    description: string | null; price: string | null; posName: string | null; sku: string | null; plu: string | null;
    type: string | null; visibility: string; imageUrl: string | null; hidden: boolean; hidePrice: boolean; isSpecial: boolean;
    sizePrices: string | null; suggestedPairing: string | null; toastDescription: string | null; toastPairing: string | null; displayOrder: number;
  };
  const pendingMenus: Array<{ menuGuid: string; restaurantGuid: string; name: string; description: string | null; orderable: boolean; visibility: string }> = [];
  const pendingGroups: Array<{ groupGuid: string; menuGuid: string; restaurantGuid: string; name: string; description: string | null; displayOrder: number; visibility: string }> = [];
  const pendingItems: PendingItem[] = [];
  const sizePriceQueue: Array<{ itemGuid: string; sizeGroupGuid: string; itemName: string }> = [];

  for (const menu of menuList) {
    const menuGuid = menu.guid || menu.id || menu.menuId || "";
    const menuName = menu.name || "Unnamed Menu";
    if (!menuGuid) {
      console.warn(`[Toast Menus] Skipping menu with no GUID: ${menuName}`);
      continue;
    }

    pendingMenus.push({
      menuGuid,
      restaurantGuid,
      name: menuName,
      description: menu.description || null,
      orderable: menu.orderable !== false,
      visibility: JSON.stringify(menu.visibility || []),
    });

    const allGroups = menu.menuGroups || menu.groups || menu.subgroups || [];
    const groups = allGroups.filter((g: any) => !g.archived && !g.deleted && !g.deletedDate);
    if (groups.length > 0) {
      console.log(`[Toast Menus] Menu "${menuName}" has ${groups.length} active groups (${allGroups.length - groups.length} archived excluded). First group keys: ${Object.keys(groups[0]).join(", ")}`);
    }

    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      const groupGuid = group.guid || group.id || group.groupId || "";
      const groupName = group.name || "Unnamed Group";
      if (!groupGuid) continue;
      if (selectedGroupGuids && !selectedGroupGuids.includes(groupGuid)) continue;

      pendingGroups.push({
        groupGuid,
        menuGuid,
        restaurantGuid,
        name: groupName,
        description: group.description || null,
        displayOrder: gi,
        visibility: JSON.stringify(group.visibility || []),
      });

      const allItems = group.menuItems || group.items || [];
      const items = allItems.filter((it: any) => !it.archived && !it.deleted && !it.deletedDate);
      for (let ii = 0; ii < items.length; ii++) {
        const item = items[ii];
        const itemGuid = item.guid || item.id || item.itemId || "";
        const itemName = item.name || "Unnamed Item";
        if (!itemGuid) continue;
        if (selectedItemGuids && !selectedItemGuids.includes(itemGuid)) continue;

        let price: string | null = null;
        let sizePrices: string | null = null;
        if (ii === 0 && gi === 0) console.log(`[Toast Sync] First item keys: ${Object.keys(item).join(", ")}`);

        const strategy: string = item.pricingStrategy || "";
        if (strategy === "SIZE_PRICE") {
          const sizeGroupGuid: string = item.pricingRules?.sizeSpecificPricingGuid || "";
          const portionSizes = (item.portions || [])
            .filter((p: any) => p.name && (p.price != null || p.modifier != null))
            .map((p: any) => ({
              name: String(p.name || p.displayName || ""),
              price: String(Number(p.price ?? p.modifier ?? 0).toFixed(2)),
            }))
            .filter((s: any) => s.name);

          if (portionSizes.length > 0) {
            sizePrices = JSON.stringify(portionSizes);
            price = portionSizes[0].price;
            console.log(`[Toast Sync] SIZE_PRICE portions resolved "${itemName}": ${portionSizes.map((s: any) => `${s.name}=$${s.price}`).join(", ")}`);
          } else if (sizeGroupGuid && hasModifierMaps) {
            const sizeGroupRef: number | undefined = item.pricingRules?.sizeSpecificPricingRef;
            const sizeGroup = (sizeGroupRef != null
              ? modifierGroupRefMap[String(sizeGroupRef)]
              : Object.values(modifierGroupRefMap).find((g: any) => g.guid === sizeGroupGuid)
            ) as any;
            if (sizeGroup) {
              const optionRefIds: number[] = sizeGroup.modifierOptionReferences || [];
              const sizeOptions = optionRefIds
                .map((refId: number) => modifierOptionRefMap[String(refId)])
                .filter(Boolean)
                .map((opt: any) => ({
                  name: String(opt.name || opt.posName || ""),
                  price: String(Number(opt.price ?? 0).toFixed(2)),
                }))
                .filter((s: any) => s.name);
              if (sizeOptions.length > 0) {
                sizePrices = JSON.stringify(sizeOptions);
                price = sizeOptions[0].price;
                console.log(`[Toast Sync] SIZE_PRICE inline resolved "${itemName}": ${sizeOptions.map((s: any) => `${s.name}=$${s.price}`).join(", ")}`);
              } else {
                console.log(`[Toast Sync] SIZE_PRICE "${itemName}": sizeGroup ${sizeGroupGuid} found but ${optionRefIds.length} option refs had no data — queuing config API`);
                sizePriceQueue.push({ itemGuid, sizeGroupGuid, itemName });
              }
            } else {
              console.log(`[Toast Sync] SIZE_PRICE "${itemName}": sizeGroupGuid ${sizeGroupGuid} not in modifierGroupRefMap (${Object.keys(modifierGroupRefMap).length} entries) — queuing config API`);
              sizePriceQueue.push({ itemGuid, sizeGroupGuid, itemName });
            }
          } else if (sizeGroupGuid) {
            sizePriceQueue.push({ itemGuid, sizeGroupGuid, itemName });
          } else {
            console.log(`[Toast Sync] SIZE_PRICE "${itemName}": no portions, no sizeGroupGuid — cannot resolve price`);
          }
        } else if (item.price != null && item.price !== "") {
          price = String(item.price);
        } else if (item.prices && item.prices.length > 0) {
          const firstPrice = item.prices[0];
          if (item.prices.length > 1 && item.prices.every((p: any) => p.name)) {
            sizePrices = JSON.stringify(
              item.prices.map((p: any) => ({
                name: String(p.name),
                price: String(Number(p.price ?? p.amount ?? 0).toFixed(2)),
              }))
            );
          }
          price = String(Number(firstPrice.price ?? firstPrice.amount ?? 0).toFixed(2));
        }

        const saved = existingByGuid.get(itemGuid);
        let rawDesc = item.description || "";
        let extractedPairing: string | null = null;
        const pairingMatch = rawDesc.match(/(?:^|\n)\s*Suggested\s+Pairing[:\s]+(.+?)(?:\s*\$\d+)?\s*$/im);
        if (pairingMatch) {
          extractedPairing = pairingMatch[1].trim();
          rawDesc = rawDesc.replace(/(?:^|\n)\s*Suggested\s+Pairing[:\s]+.+?(?:\s*\$\d+)?\s*$/im, "").trim();
        }
        const cleanDesc = rawDesc || null;
        const description = chooseText(saved ? { text: saved.description, fromToast: saved.toastDescription } : undefined, cleanDesc);
        const pairing = chooseText(saved ? { text: saved.suggestedPairing, fromToast: saved.toastPairing } : undefined, extractedPairing);

        pendingItems.push({
          itemGuid,
          groupGuid,
          menuGuid,
          restaurantGuid,
          name: itemName,
          description: description.text,
          price,
          posName: item.posName || null,
          sku: item.sku || null,
          plu: item.plu || null,
          type: item.type || null,
          visibility: JSON.stringify(item.visibility || []),
          imageUrl: item.imageUrl || item.image || null,
          hidden: saved?.hidden ?? false,
          hidePrice: saved?.hidePrice ?? false,
          isSpecial: saved?.isSpecial ?? false,
          sizePrices: sizePrices ?? saved?.sizePrices ?? null,
          suggestedPairing: pairing.text,
          toastDescription: description.fromToast,
          toastPairing: pairing.fromToast,
          displayOrder: ii,
        });
      }
    }
  }

  if (sizePriceQueue.length > 0) {
    console.log(`[Toast Sync] Resolving size prices for ${sizePriceQueue.length} SIZE_PRICE items...`);
    const uniqueGuids = [...new Set(sizePriceQueue.map((q) => q.sizeGroupGuid))];
    const optGroupMap: Record<string, Array<{ name: string; price: string }>> = {};

    for (const guid of uniqueGuids) {
      try {
        const optGroup = await toastApiRequest(`/config/v2/menuOptionGroups/${guid}`, restaurantGuid);
        const rawOptions: any[] = optGroup.modifierOptions || optGroup.items || optGroup.menuItems || optGroup.options || [];
        const sizeOptions: Array<{ name: string; price: string }> = [];
        for (const opt of rawOptions) {
          if (typeof opt === "string") {
            const optData = Object.values(modifierOptionRefMap).find((o: any) => o.guid === opt) as any;
            if (optData?.name) sizeOptions.push({ name: String(optData.name), price: String(Number(optData.price ?? 0).toFixed(2)) });
          } else if (opt?.name) {
            sizeOptions.push({ name: String(opt.name), price: String(Number(opt.price ?? opt.amount ?? 0).toFixed(2)) });
          } else if (opt?.guid) {
            const optData = Object.values(modifierOptionRefMap).find((o: any) => o.guid === opt.guid) as any;
            if (optData?.name) sizeOptions.push({ name: String(optData.name), price: String(Number(optData.price ?? opt.price ?? 0).toFixed(2)) });
          }
        }
        if (sizeOptions.length > 0) optGroupMap[guid] = sizeOptions;
        else console.log(`[Toast Sync] No named options for group ${guid}. Response keys: ${Object.keys(optGroup).join(", ")}. First option: ${JSON.stringify(rawOptions[0])}`);
      } catch (e: any) {
        console.warn(`[Toast Sync] Failed to fetch option group ${guid}: ${e.message}`);
      }
    }

    let sizeResolved = 0;
    for (const { itemGuid, sizeGroupGuid, itemName } of sizePriceQueue) {
      const sizeOptions = optGroupMap[sizeGroupGuid];
      const pending = pendingItems.find((row) => row.itemGuid === itemGuid);
      if (sizeOptions && sizeOptions.length > 0 && pending) {
        pending.sizePrices = JSON.stringify(sizeOptions);
        pending.price = sizeOptions[0].price;
        console.log(`[Toast Sync] SIZE_PRICE resolved for "${itemName}": ${sizeOptions.map((s: any) => `${s.name}=$${s.price}`).join(", ")}`);
        sizeResolved++;
      }
    }
    console.log(`[Toast Sync] Size price resolution complete: ${sizeResolved}/${sizePriceQueue.length} items resolved`);
  }

  const menusToWrite = selectedItemGuids || selectedGroupGuids ? [] : pendingMenus;
  const groupsToWrite = selectedItemGuids ? [] : pendingGroups;
  const presentMenuGuids = pendingMenus.map((m) => m.menuGuid);

  await db.transaction(async (tx) => {
    if (selectedItemGuids) {
      for (const iGuid of selectedItemGuids) {
        await tx.delete(toastMenuItems).where(and(eq(toastMenuItems.restaurantGuid, restaurantGuid), eq(toastMenuItems.itemGuid, iGuid)));
      }
    } else if (selectedGroupGuids) {
      for (const gGuid of selectedGroupGuids) {
        await tx.delete(toastMenuItems).where(and(eq(toastMenuItems.restaurantGuid, restaurantGuid), eq(toastMenuItems.groupGuid, gGuid)));
        await tx.delete(toastMenuGroups).where(and(eq(toastMenuGroups.restaurantGuid, restaurantGuid), eq(toastMenuGroups.groupGuid, gGuid)));
      }
    } else if (selectedGuids) {
      for (const guid of presentMenuGuids) {
        await tx.delete(toastMenuItems).where(and(eq(toastMenuItems.restaurantGuid, restaurantGuid), eq(toastMenuItems.menuGuid, guid)));
        await tx.delete(toastMenuGroups).where(and(eq(toastMenuGroups.restaurantGuid, restaurantGuid), eq(toastMenuGroups.menuGuid, guid)));
        await tx.delete(toastMenus).where(and(eq(toastMenus.restaurantGuid, restaurantGuid), eq(toastMenus.menuGuid, guid)));
      }
    } else {
      await tx.delete(toastMenuItems).where(eq(toastMenuItems.restaurantGuid, restaurantGuid));
      await tx.delete(toastMenuGroups).where(eq(toastMenuGroups.restaurantGuid, restaurantGuid));
      await tx.delete(toastMenus).where(eq(toastMenus.restaurantGuid, restaurantGuid));
    }

    for (const menu of menusToWrite) await tx.insert(toastMenus).values(menu);
    for (const group of groupsToWrite) await tx.insert(toastMenuGroups).values(group);
    for (const item of pendingItems) await tx.insert(toastMenuItems).values(item);
  });

  const result = {
    success: true as const,
    menuCount: menusToWrite.length,
    groupCount: groupsToWrite.length,
    itemCount: pendingItems.length,
    syncedAt: new Date().toISOString(),
  };
  console.log(`[Toast Menus] Sync complete: ${result.menuCount} menus, ${result.groupCount} groups, ${result.itemCount} items`);
  return result;
}

let toastMenuHourlyRunning = false;
export function initToastMenuHourlySync() {
  const run = async () => {
    if (toastMenuHourlyRunning) {
      console.log("[Toast Menus] Hourly sync skipped: last run still going");
      return;
    }
    toastMenuHourlyRunning = true;
    try {
      await ensureToastMenuTextColumns();
      const saved = await db.select({ restaurantGuid: toastMenus.restaurantGuid, menuGuid: toastMenus.menuGuid }).from(toastMenus);
      const byRestaurant = new Map<string, string[]>();
      for (const row of saved) {
        const list = byRestaurant.get(row.restaurantGuid) ?? [];
        if (!list.includes(row.menuGuid)) list.push(row.menuGuid);
        byRestaurant.set(row.restaurantGuid, list);
      }
      for (const restaurantGuid of Array.from(byRestaurant.keys())) {
        const menuGuids = byRestaurant.get(restaurantGuid) ?? [];
        try {
          await syncToastMenus({ restaurantGuid, menuGuids });
        } catch (err: any) {
          console.error(`[Toast Menus] Hourly sync failed for ${restaurantGuid}:`, err?.message || err);
        }
      }
    } catch (err: any) {
      console.error("[Toast Menus] Hourly sync failed:", err?.message || err);
    } finally {
      toastMenuHourlyRunning = false;
    }
  };
  setInterval(() => { run().catch((err) => console.error("[Toast Menus] Hourly sync failed:", err)); }, 60 * 60 * 1000);
  console.log("[Toast Menus] Hourly sync initialized");
}

router.post("/menus/sync", isAuthenticated, async (req, res) => {
  try {
    const { restaurantGuid, menuGuids, groupGuids, itemGuids } = req.body;
    if (!restaurantGuid) {
      return res.status(400).json({ error: "restaurantGuid is required" });
    }
    res.json(await syncToastMenus({ restaurantGuid, menuGuids, groupGuids, itemGuids }));
  } catch (error: any) {
    console.error("[Toast Menus] Sync error:", error.message);
    res.status(error.status === 400 ? 400 : 500).json({ error: error.message || "Failed to sync menus" });
  }
});

// Push internal product descriptions to Toast menu items for all mapped products
router.post("/descriptions/push", isAuthenticated, async (req, res) => {
  try {
    const { itemGuids } = req.body as { itemGuids?: string[] };

    // Get all mappings with a product assigned and not ignored
    const mappings = await db.select().from(toastProductMap)
      .where(and(eq(toastProductMap.isIgnored, false)));

    const mapped = mappings.filter(m => m.productId && m.itemGuid && m.restaurantGuid);
    const targetMappings = itemGuids && itemGuids.length > 0
      ? mapped.filter(m => itemGuids.includes(m.itemGuid))
      : mapped;

    if (targetMappings.length === 0) {
      return res.json({ pushed: 0, failed: 0, skipped: 0, results: [], message: "No mapped items to push" });
    }

    // Load all needed products
    const productIds = [...new Set(targetMappings.map(m => m.productId!))];
    const productList = await db.select({ id: products.id, name: products.name, description: products.description })
      .from(products)
      .where(inArray(products.id, productIds));
    const productMap = new Map(productList.map(p => [p.id, p]));

    // Group by restaurantGuid
    const byRestaurant = new Map<string, typeof targetMappings>();
    for (const m of targetMappings) {
      const rg = m.restaurantGuid!;
      if (!byRestaurant.has(rg)) byRestaurant.set(rg, []);
      byRestaurant.get(rg)!.push(m);
    }

    let pushed = 0;
    let failed = 0;
    let skipped = 0;
    const results: Array<{ itemName: string; itemGuid: string; status: string; detail?: string }> = [];

    for (const [restaurantGuid, items] of byRestaurant) {
      // Build payload: only include items where product has a description
      const payload = items.map(m => {
        const product = productMap.get(m.productId!);
        if (!product?.description?.trim()) return null;
        return {
          entityType: "MenuItem",
          guid: m.itemGuid,
          description: product.description.trim(),
        };
      }).filter(Boolean);

      const noDesc = items.filter(m => {
        const product = productMap.get(m.productId!);
        return !product?.description?.trim();
      });
      for (const m of noDesc) {
        skipped++;
        results.push({ itemName: m.itemName, itemGuid: m.itemGuid, status: "skipped", detail: "No description on internal product" });
      }

      if (payload.length === 0) continue;

      console.log(`[Toast Push] Pushing ${payload.length} item descriptions to restaurant ${restaurantGuid}`);
      const result = await toastApiWrite("/menus/v2/menuItems", "PUT", payload, restaurantGuid);

      if (result.ok) {
        for (const item of payload) {
          pushed++;
          const mapping = items.find(m => m.itemGuid === (item as any).guid);
          results.push({ itemName: mapping?.itemName || (item as any).guid, itemGuid: (item as any).guid, status: "success" });
        }
        console.log(`[Toast Push] Successfully pushed ${payload.length} descriptions`);
      } else {
        const errDetail = typeof result.data === "string" ? result.data : JSON.stringify(result.data);
        let userFriendlyError = `HTTP ${result.status}: ${errDetail.substring(0, 200)}`;
        if (result.status === 403 || result.status === 405) {
          userFriendlyError = `Toast API returned ${result.status} — your integration does not have menu write permission. Contact your Toast account representative to enable the Menu Management write scope.`;
        } else if (result.status === 404) {
          userFriendlyError = `Toast API returned 404 — the menu write endpoint is not available on your current integration tier. Contact your Toast account representative to enable menu write access.`;
        }
        console.error(`[Toast Push] Failed for restaurant ${restaurantGuid}: HTTP ${result.status} — ${errDetail}`);
        for (const item of payload) {
          failed++;
          const mapping = items.find(m => m.itemGuid === (item as any).guid);
          results.push({
            itemName: mapping?.itemName || (item as any).guid,
            itemGuid: (item as any).guid,
            status: "failed",
            detail: userFriendlyError,
          });
        }
      }
    }

    res.json({ pushed, failed, skipped, results });
  } catch (error: any) {
    console.error("[Toast Push] Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

router.get("/menus", isAuthenticated, async (req, res) => {
  try {
    const restaurantGuid = req.query.restaurantGuid as string | undefined;
    let query;
    if (restaurantGuid) {
      query = await db.select().from(toastMenus).where(eq(toastMenus.restaurantGuid, restaurantGuid));
    } else {
      query = await db.select().from(toastMenus);
    }
    res.json(query);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch menus" });
  }
});

router.get("/menu-groups", isAuthenticated, async (req, res) => {
  try {
    const menuGuid = req.query.menuGuid as string | undefined;
    const restaurantGuid = req.query.restaurantGuid as string | undefined;
    let results;
    if (menuGuid) {
      results = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.menuGuid, menuGuid))
        .orderBy(toastMenuGroups.displayOrder);
    } else if (restaurantGuid) {
      results = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.restaurantGuid, restaurantGuid))
        .orderBy(toastMenuGroups.displayOrder);
    } else {
      results = await db.select().from(toastMenuGroups).orderBy(toastMenuGroups.displayOrder);
    }
    res.json(results);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch menu groups" });
  }
});

router.get("/menu-items", isAuthenticated, async (req, res) => {
  try {
    const groupGuid = req.query.groupGuid as string | undefined;
    const menuGuid = req.query.menuGuid as string | undefined;
    const restaurantGuid = req.query.restaurantGuid as string | undefined;
    const search = req.query.search as string | undefined;

    let results;
    if (groupGuid) {
      results = await db.select().from(toastMenuItems)
        .where(eq(toastMenuItems.groupGuid, groupGuid))
        .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);
    } else if (menuGuid) {
      results = await db.select().from(toastMenuItems)
        .where(eq(toastMenuItems.menuGuid, menuGuid))
        .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);
    } else if (restaurantGuid) {
      results = await db.select().from(toastMenuItems)
        .where(eq(toastMenuItems.restaurantGuid, restaurantGuid))
        .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);
    } else {
      results = await db.select().from(toastMenuItems).orderBy(toastMenuItems.displayOrder, toastMenuItems.name);
    }

    if (search) {
      const q = search.toLowerCase();
      results = results.filter((item) =>
        item.name.toLowerCase().includes(q) ||
        (item.posName && item.posName.toLowerCase().includes(q)) ||
        (item.description && item.description.toLowerCase().includes(q))
      );
    }

    res.json(results);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch menu items" });
  }
});

router.get("/menus/sync-status", isAuthenticated, async (req, res) => {
  try {
    const result = await db.execute(sql`
      SELECT 
        restaurant_guid,
        COUNT(DISTINCT menu_guid) as menu_count,
        MAX(synced_at) as last_synced
      FROM toast_menus
      GROUP BY restaurant_guid
    `);
    const itemCounts = await db.execute(sql`
      SELECT restaurant_guid, COUNT(*) as item_count
      FROM toast_menu_items
      GROUP BY restaurant_guid
    `);
    const groupCounts = await db.execute(sql`
      SELECT restaurant_guid, COUNT(*) as group_count
      FROM toast_menu_groups
      GROUP BY restaurant_guid
    `);

    const statusMap: Record<string, any> = {};
    for (const row of result.rows as any[]) {
      statusMap[row.restaurant_guid] = {
        menuCount: Number(row.menu_count),
        lastSynced: row.last_synced,
        itemCount: 0,
        groupCount: 0,
      };
    }
    for (const row of itemCounts.rows as any[]) {
      if (statusMap[row.restaurant_guid]) {
        statusMap[row.restaurant_guid].itemCount = Number(row.item_count);
      }
    }
    for (const row of groupCounts.rows as any[]) {
      if (statusMap[row.restaurant_guid]) {
        statusMap[row.restaurant_guid].groupCount = Number(row.group_count);
      }
    }

    res.json(statusMap);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch sync status" });
  }
});

// ===================== Admin Item Overrides =====================

router.patch("/menu-items/:itemId/overrides", isAuthenticated, async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId);
    if (isNaN(itemId)) return res.status(400).json({ error: "Invalid item ID" });

    const { hidden, hidePrice, isSpecial, suggestedPairing, displayOrder, description, sizePrices } = req.body;
    const updates: Record<string, any> = {};
    if (typeof hidden === "boolean") updates.hidden = hidden;
    if (typeof hidePrice === "boolean") updates.hidePrice = hidePrice;
    if (typeof isSpecial === "boolean") updates.isSpecial = isSpecial;
    if (suggestedPairing !== undefined) updates.suggestedPairing = suggestedPairing || null;
    if (displayOrder !== undefined) updates.displayOrder = displayOrder != null ? Number(displayOrder) : null;
    if (description !== undefined) updates.description = description;
    if (sizePrices !== undefined) updates.sizePrices = sizePrices || null;

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No valid fields to update" });
    }

    const result = await db.update(toastMenuItems)
      .set(updates)
      .where(eq(toastMenuItems.id, itemId))
      .returning();

    if (result.length === 0) return res.status(404).json({ error: "Item not found" });
    res.json(result[0]);
  } catch (error: any) {
    console.error("[Toast Items] Override update error:", error.message);
    res.status(500).json({ error: "Failed to update item overrides" });
  }
});

router.patch("/menu-groups/:groupId/overrides", isAuthenticated, async (req, res) => {
  try {
    const groupId = parseInt(req.params.groupId);
    if (isNaN(groupId)) return res.status(400).json({ error: "Invalid group ID" });

    const { hidden } = req.body;
    if (typeof hidden !== "boolean") return res.status(400).json({ error: "hidden must be a boolean" });

    const result = await db.update(toastMenuGroups)
      .set({ hidden })
      .where(eq(toastMenuGroups.id, groupId))
      .returning();

    if (result.length === 0) return res.status(404).json({ error: "Group not found" });
    res.json(result[0]);
  } catch (error: any) {
    console.error("[Toast Groups] Override update error:", error.message);
    res.status(500).json({ error: "Failed to update group" });
  }
});

router.patch("/menu-items/batch-overrides", isAuthenticated, async (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Items array required" });
    }

    const results = [];
    for (const item of items) {
      const updates: Record<string, any> = {};
      if (typeof item.hidden === "boolean") updates.hidden = item.hidden;
      if (typeof item.hidePrice === "boolean") updates.hidePrice = item.hidePrice;
      if (item.suggestedPairing !== undefined) updates.suggestedPairing = item.suggestedPairing || null;
      if (item.displayOrder !== undefined) updates.displayOrder = item.displayOrder != null ? Number(item.displayOrder) : null;

      if (Object.keys(updates).length > 0 && item.id) {
        const result = await db.update(toastMenuItems)
          .set(updates)
          .where(eq(toastMenuItems.id, item.id))
          .returning();
        if (result.length > 0) results.push(result[0]);
      }
    }

    res.json({ updated: results.length, items: results });
  } catch (error: any) {
    console.error("[Toast Items] Batch override error:", error.message);
    res.status(500).json({ error: "Failed to batch update overrides" });
  }
});

// ===================== Public Routes (no auth - for embed/print) =====================

router.get("/public/menus-combined", async (req, res) => {
  try {
    const guidsParam = req.query.guids as string;
    const includeHidden = req.query.includeHidden === "true";
    if (!guidsParam) return res.status(400).json({ error: "guids required" });
    const guids = guidsParam.split(",").map(g => g.trim()).filter(Boolean);

    const results = [];
    for (const guid of guids) {
      const menu = await db.select().from(toastMenus)
        .where(or(eq(toastMenus.menuGuid, guid), eq(toastMenus.name, guid)))
        .limit(1);
      if (menu.length === 0) continue;

      const menuGuid = menu[0].menuGuid;
      const groups = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.menuGuid, menuGuid))
        .orderBy(toastMenuGroups.displayOrder);

      const allItems = await db.select().from(toastMenuItems)
        .where(eq(toastMenuItems.menuGuid, menuGuid))
        .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);

      const visibleItems = includeHidden ? allItems : allItems.filter((i) => !i.hidden);
      const visibleGroups = includeHidden ? groups : groups.filter((g) => !g.hidden);

      const groupsWithItems = visibleGroups.map((g) => ({
        ...g,
        items: visibleItems.filter((i) => i.groupGuid === g.groupGuid),
      }));

      results.push({
        menu: menu[0],
        groups: groupsWithItems,
        totalItems: visibleItems.length,
      });
    }

    res.json(results);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch combined menus" });
  }
});

router.get("/public/menu/:menuGuid", async (req, res) => {
  try {
    const { menuGuid } = req.params;
    const groupGuid = req.query.groupGuid as string | undefined;
    const includeHidden = req.query.includeHidden === "true";

    const menu = await db.select().from(toastMenus).where(eq(toastMenus.menuGuid, menuGuid)).limit(1);
    if (menu.length === 0) {
      return res.status(404).json({ error: "Menu not found" });
    }

    let groups;
    if (groupGuid) {
      groups = await db.select().from(toastMenuGroups)
        .where(and(eq(toastMenuGroups.menuGuid, menuGuid), eq(toastMenuGroups.groupGuid, groupGuid)))
        .orderBy(toastMenuGroups.displayOrder);
    } else {
      groups = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.menuGuid, menuGuid))
        .orderBy(toastMenuGroups.displayOrder);
    }

    const allItems = await db.select().from(toastMenuItems)
      .where(eq(toastMenuItems.menuGuid, menuGuid))
      .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);

    const visibleItems = includeHidden ? allItems : allItems.filter((i) => !i.hidden);
    const visibleGroups = includeHidden ? groups : groups.filter((g) => !g.hidden);

    const groupsWithItems = visibleGroups.map((g) => ({
      ...g,
      items: visibleItems.filter((i) => i.groupGuid === g.groupGuid),
    }));

    res.json({
      menu: menu[0],
      groups: groupsWithItems,
      totalItems: visibleItems.length,
    });
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch menu data" });
  }
});

router.get("/public/menu/:menuGuid/embed", async (req, res) => {
  try {
    const { menuGuid } = req.params;
    const template = (req.query.template as string) || "fine-dining";
    const isKnoll = template === "knoll";
    const knollHeaderColor = resolveKnollHeaderColor(req.query.headercolor as string | undefined);
    const groupGuidParam = req.query.groupGuid as string | undefined;
    const groupGuids = groupGuidParam ? groupGuidParam.split(",").map(g => g.trim()).filter(Boolean) : [];
    const rawScale = parseFloat(req.query.scale as string) || 100;
    const scale = Math.min(140, Math.max(60, rawScale));
    const rawPages = parseInt(req.query.pages as string) || 0;
    const pages = Math.min(10, Math.max(0, rawPages));
    const columnCount = pages > 0 ? pages : (isKnoll ? 2 : 1);
    const customHeader = (req.query.header as string) || "";
    const customFooter = (req.query.footer as string) || "";
    const customHeader2 = (req.query.header2 as string) || "";
    const customFooter2 = (req.query.footer2 as string) || "";
    let customPrintLines = parseCustomPrintLines(req.query.customlines);
    // Banner text comes only from query params — do not re-promote stripped custom
    // lines, or clearing the editor fields can never remove the banner.
    const knollBannerTitle = ((req.query.banner as string) || "").trim();
    const knollBannerNote = ((req.query.bannernote as string) || "").trim();
    if (isKnoll) {
      customPrintLines = migrateKnollLunchBannerLines(
        customPrintLines,
        knollBannerTitle,
        knollBannerNote,
      ).lines;
    }
    const customTitle = String(req.query.menutitle || req.query.title || "").trim();
    const hideTitle = req.query.hidetitle === "1";
    const itemPrintMeta = parseItemPrintMeta(req.query.itemstyles);
    const itemPrintStyles = itemPrintMeta.scales;
    const itemAllergens = {
      ...itemPrintMeta.allergens,
      ...parseItemAllergensParam(req.query.itemallergens),
    };

    const pagebreaksParam = req.query.pagebreaks as string | undefined;
    const pagebreakGuids = pagebreaksParam ? pagebreaksParam.split(",").map(g => g.trim()).filter(Boolean) : [];
    const hideDescriptions = req.query.hidedesc === "1";
    const hidePricing = req.query.hideprice === "1";
    const hideWinePairing = req.query.hidepairing === "1";
    const showImages = req.query.showimages === "1";
    const hideAllergyFooter = req.query.hideAllergyFooter === "1";
    const hideGroupHeadings = req.query.hidegroups === "1";
    const previewMode = req.query.preview === "print";
    /** When the Toast group name matches the page title, hide the duplicate cursive/secondary heading (pass hidedupgroup=0 to show). */
    const hidedupgroup = req.query.hidedupgroup !== "0";
    const nosectionrows = req.query.nosectionrows === "1";

    const _sf = (v: string | undefined, d: string) => { if (!v) return d; const s = v.replace(/[^a-zA-Z0-9 ]/g, "").trim(); return s.slice(0, 60) || d; };
    const _sp = (v: string | undefined, d: number) => { const n = parseFloat(v || ""); return isNaN(n) ? d : Math.min(144, Math.max(6, n)); };
    const typo = {
      title:    { font: _sf(req.query.titleFont as string,   isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.titleSz as string,   isKnoll ? 28 : 30), bold: isKnoll ? req.query.titleBold !== "0" : req.query.titleBold === "1",   italic: req.query.titleItalic === "1" },
      subtitle: { font: _sf(req.query.subFont as string,     isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.subSz as string,     isKnoll ? 12 : 26), bold: isKnoll ? req.query.subBold !== "0" : req.query.subBold === "1",     italic: req.query.subItalic === "1" },
      group:    { font: _sf(req.query.groupFont as string,   isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.groupSz as string,   isKnoll ? 12 : 20), bold: isKnoll ? req.query.groupBold !== "0" : req.query.groupBold === "1",   italic: req.query.groupItalic === "1" },
      item:     { font: _sf(req.query.itemFont as string,    isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.itemSz as string,    isKnoll ? 10 : 17), bold: isKnoll ? req.query.itemBold !== "0" : req.query.itemBold === "1",    italic: req.query.itemItalic === "1" },
      price:    { font: _sf(req.query.priceFont as string,   isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.priceSz as string,   isKnoll ? 10 : 13), bold: isKnoll ? req.query.priceBold !== "0" : req.query.priceBold === "1",   italic: req.query.priceItalic === "1" },
      desc:     { font: _sf(req.query.descFont as string,    isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.descSz as string,    isKnoll ? 8.5 : 14), bold: req.query.descBold === "1",    italic: req.query.descItalic === "1" },
      pairing:  { font: _sf(req.query.pairFont as string,    isKnoll ? "Montserrat" : "Allura"), size: _sp(req.query.pairSz as string,    isKnoll ? 8 : 16), bold: req.query.pairBold === "1",    italic: isKnoll ? req.query.pairItalic !== "0" : req.query.pairItalic === "1" },
      allergy:  { font: _sf(req.query.allergyFont as string, isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.allergySz as string, isKnoll ? 8 : 10), bold: req.query.allergyBold === "1", italic: req.query.allergyItalic === "1" },
    };
    const hdrTypo = { font: _sf(req.query.hdrFont as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.hdrSz as string, isKnoll ? 10 : 14), bold: req.query.hdrBold === "1", italic: req.query.hdrItalic === "1" };
    const ftrTypo = { font: _sf(req.query.ftrFont as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.ftrSz as string, isKnoll ? 9 : 12), bold: req.query.ftrBold === "1", italic: req.query.ftrItalic === "1" };
    const hdr2Typo = { font: _sf(req.query.hdr2Font as string, isKnoll ? "Montserrat" : "Allura"), size: _sp(req.query.hdr2Sz as string, isKnoll ? 10 : 18), bold: req.query.hdr2Bold === "1", italic: req.query.hdr2Italic === "1" };
    const ftr2Typo = { font: _sf(req.query.ftr2Font as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.ftr2Sz as string, isKnoll ? 9 : 12), bold: req.query.ftr2Bold === "1", italic: req.query.ftr2Italic === "1" };
    const bannerTypo = {
      font: _sf(req.query.bnrFont as string, isKnoll ? "Montserrat" : "Jost"),
      size: _sp(req.query.bnrSz as string, isKnoll ? 14 : 14),
      // Default bold when unset so older Knoll URLs keep a strong banner title.
      bold: req.query.bnrBold == null ? isKnoll : req.query.bnrBold === "1",
      italic: req.query.bnrItalic === "1",
    };
    const bannerNoteTypo = {
      font: _sf(req.query.bnNoteFont as string, isKnoll ? "Montserrat" : "Jost"),
      size: _sp(req.query.bnNoteSz as string, isKnoll ? 11 : 11),
      bold: req.query.bnNoteBold === "1",
      italic: req.query.bnNoteItalic === "1",
    };
    const ptRem = (pt: number) => (pt / 12).toFixed(3);
    const uf = [...new Set([typo.title.font, typo.subtitle.font, typo.group.font, typo.item.font, typo.price.font, typo.desc.font, typo.pairing.font, typo.allergy.font, hdrTypo.font, ftrTypo.font, hdr2Typo.font, ftr2Typo.font, bannerTypo.font, bannerNoteTypo.font, ...customPrintLines.map(line => line.font)])];
    const gFontsUrl = `https://fonts.googleapis.com/css2?${uf.map(f => `family=${f.replace(/ /g, "+")}:ital,wght@0,400;0,700;1,400;1,700`).join("&")}&display=swap`;
    const fw = (b: boolean) => b ? "700" : "400";
    const fst = (i: boolean) => i ? "italic" : "normal";

    const menu = await db.select().from(toastMenus).where(or(eq(toastMenus.menuGuid, menuGuid), eq(toastMenus.name, menuGuid))).limit(1);
    if (menu.length === 0) {
      return res.status(404).send("<html><body><p>Menu not found</p></body></html>");
    }

    // Use the actual GUID if name was provided
    const actualMenuGuid = menu[0].menuGuid;

    let groups;
    if (groupGuids.length > 0) {
      // Find group GUIDs if names were provided
      const resolvedGroupGuids = [];
      for (const g of groupGuids) {
        const found = await db.select({ groupGuid: toastMenuGroups.groupGuid })
          .from(toastMenuGroups)
          .where(and(
            eq(toastMenuGroups.menuGuid, actualMenuGuid),
            or(eq(toastMenuGroups.groupGuid, g), eq(toastMenuGroups.name, g))
          ))
          .limit(1);
        if (found.length > 0) resolvedGroupGuids.push(found[0].groupGuid);
      }

      if (resolvedGroupGuids.length > 0) {
        groups = await db.select().from(toastMenuGroups)
          .where(and(eq(toastMenuGroups.menuGuid, actualMenuGuid), inArray(toastMenuGroups.groupGuid, resolvedGroupGuids)))
          .orderBy(toastMenuGroups.displayOrder);
      } else {
        // Fallback to all if none resolved
        groups = await db.select().from(toastMenuGroups)
          .where(eq(toastMenuGroups.menuGuid, actualMenuGuid))
          .orderBy(toastMenuGroups.displayOrder);
      }
    } else {
      groups = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.menuGuid, actualMenuGuid))
        .orderBy(toastMenuGroups.displayOrder);
    }

    const allItems = await db.select().from(toastMenuItems)
      .where(eq(toastMenuItems.menuGuid, actualMenuGuid))
      .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);

    const visibleItems = allItems.filter((i) => !i.hidden);
    const visibleGroups = groups.filter((g) => !g.hidden);

    const menuData = menu[0];
    const groupsWithItems = visibleGroups.map((g) => ({
      ...g,
      items: visibleItems.filter((i) => i.groupGuid === g.groupGuid),
    }));

    const embedTitle = customTitle || (groupGuids.length === 1 && groups.length === 1
      ? groups[0].name
      : menuData.name);
    const shouldHideGroupHeading = hidedupgroup && (() => {
      const withItems = groupsWithItems.filter((g) => g.items.length > 0);
      if (withItems.length !== 1) return false;
      const gn = withItems[0].name;
      return normalizeMenuLabel(gn) === normalizeMenuLabel(embedTitle) || (!customTitle && normalizeMenuLabel(gn) === normalizeMenuLabel(menuData.name));
    })();

    const formatPrice = (price: string | null) => {
      if (!price) return "";
      const num = parseFloat(price);
      if (isNaN(num)) return "";
      if (isKnoll) {
        return Number.isInteger(num) || Math.abs(num - Math.round(num)) < 0.001
          ? String(Math.round(num))
          : num.toFixed(2);
      }
      return `$${num.toFixed(2)}`;
    };

    const escapeHtml = (str: string) =>
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const sanitizeHeaderHtml = (str: string) => {
      const safeTags = ['br', 'b', 'strong', 'i', 'em', 'u'];
      const saved: string[] = [];
      let result = str;
      safeTags.forEach(tag => {
        const re = new RegExp(`</?${tag}\\b[^>]*>`, 'gi');
        result = result.replace(re, (m) => { const p = `___HTAG${saved.length}___`; saved.push(m); return p; });
      });
      result = result.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      saved.forEach((tag, i) => { result = result.split(`___HTAG${i}___`).join(tag); });
      return result;
    };

    const extractDietaryTags = (name: string): string[] => {
      const tags: string[] = [];
      const patterns = [
        { regex: /\(GF\)/i, label: "GF" },
        { regex: /\(GFO\)/i, label: "GFO" },
        { regex: /\(V\)/i, label: "V" },
        { regex: /\(VG\)/i, label: "VG" },
        { regex: /\(DF\)/i, label: "DF" },
        { regex: /\(NF\)/i, label: "NF" },
        { regex: /gluten[- ]?free option/i, label: "GFO" },
        { regex: /gluten[- ]?free/i, label: "GF" },
        { regex: /vegan/i, label: "V" },
        { regex: /vegetarian/i, label: "VG" },
      ];
      for (const p of patterns) {
        if (p.regex.test(name)) tags.push(p.label);
      }
      const uniqueTags = [];
      const seen = new Set();
      for (const t of tags) {
        if (!seen.has(t)) {
          seen.add(t);
          uniqueTags.push(t);
        }
      }
      return uniqueTags;
    };

    const cleanItemName = (name: string): string => {
      return name.replace(/\s*\((GF|GFO|V|VG|DF|NF)\)\s*/gi, " ").trim();
    };

    let groupsHtml = "";
    for (const group of groupsWithItems) {
      if (group.items.length === 0) continue;
      let itemsHtml = "";
      for (const item of group.items) {
        // Knoll: Toast often has a "LUNCH ON THE KNOLL" row — never print it in a
        // column. Full-width content comes only from banner=/bannernote= fields.
        if (isKnoll && isKnollLunchBannerToastItem(item)) {
          continue;
        }
        // Print-only course headers / notes placed before this Toast item.
        itemsHtml += renderCustomPrintLines(customPrintLines, `before-item:${item.itemGuid}`);
        const price = formatPrice(item.price);
        const dietaryTags = mergeDietaryTags(extractDietaryTags(item.name), itemAllergens[item.itemGuid] || []);
        const cleanName = cleanItemName(item.name);
        const itemFontScale = itemPrintStyles[item.itemGuid] || 1;
        const itemScaleStyle = itemFontScale !== 1 ? ` style="--item-scale:${itemFontScale.toFixed(2)}"` : "";
        const itemNameStyle = itemFontScale !== 1 ? ` style="font-size:${(parseFloat(ptRem(typo.item.size)) * itemFontScale).toFixed(3)}rem"` : "";
        const isInMenuSection = !nosectionrows && isToastInMenuSectionRow(item);
        if (isInMenuSection) {
          // Render Toast "section header" rows (e.g. Starters, Mains) as real
          // course headings so they match the normal course headings instead of
          // appearing as an underlined sub-item. Keep any description (e.g.
          // "Your choice of:") as a note under the heading.
          const sectionScaleStyle = itemFontScale !== 1
            ? ` style="margin-top:0.55em;font-size:${(parseFloat(ptRem(typo.group.size)) * itemFontScale).toFixed(3)}rem"`
            : ` style="margin-top:0.55em"`;
          const sectionNote = !hideDescriptions && item.description?.trim()
            ? `<p class="group-note">${sanitizeMenuDescriptionHtml(item.description)}</p>`
            : "";
          if (template === "beverage") {
            itemsHtml += `
            <h2 class="bev-group-name"${sectionScaleStyle}>${escapeHtml(cleanName)}</h2>${sectionNote}`;
          } else {
            itemsHtml += `
            <h2 class="group-name"${sectionScaleStyle}>${escapeHtml(cleanName)}</h2>${sectionNote}`;
          }
          itemsHtml += renderCustomPrintLines(customPrintLines, `after-item:${item.itemGuid}`);
          if (pagebreakGuids.includes(item.itemGuid)) {
            itemsHtml += `<div class="item-page-break"></div>`;
          }
          continue;
        }

        const tagsHtml = renderDietaryTagsHtml(dietaryTags, template);
        const pairingHtml = item.suggestedPairing
          ? `<p class="item-pairing">${escapeHtml(item.suggestedPairing)}</p>`
          : "";

        const showDesc = !hideDescriptions && item.description;
        const showPairing = (!hideDescriptions && !hideWinePairing) ? pairingHtml : "";
        const showPrice = !hidePricing && !item.hidePrice;
        const imgSrc = showImages && item.imageUrl ? escapeHtml(item.imageUrl) : "";
        const itemImageHtml = imgSrc ? `<div class="item-image-wrap"><img src="${imgSrc}" class="item-img" alt="${escapeHtml(cleanName)}" onerror="this.parentNode.style.display='none'" loading="lazy" /></div>` : "";
        const bevImgHtml = imgSrc ? `<img src="${imgSrc}" class="bev-img" alt="${escapeHtml(cleanName)}" onerror="this.style.display='none'" loading="lazy" />` : "";
        const specialBadgeHtml = item.isSpecial ? `<span class="special-badge">Today's Special</span>` : "";

        let sizePriceHtml = "";
        if (showPrice && item.sizePrices) {
          try {
            const sizes: { name: string; price: string }[] = JSON.parse(item.sizePrices);
            if (sizes.length > 1) {
              sizePriceHtml = sizes.map(s => `<span class="size-entry">${escapeHtml(s.name)}&nbsp;${formatPrice(s.price)}</span>`).join('<span class="size-sep">&middot;</span>');
            }
          } catch {}
        }
        const showSinglePrice = showPrice && price && !sizePriceHtml;

        if (template === "beverage") {
          itemsHtml += `
            <div class="bev-item-row${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${bevImgHtml}
              <div class="bev-item">
                <span class="bev-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}</span>
                ${showSinglePrice ? `<span class="bev-price">${price}</span>` : sizePriceHtml ? `<span class="bev-price item-sizes">${sizePriceHtml}</span>` : ""}
              </div>
            </div>`;
        } else if (template === "fine-dining") {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${itemImageHtml}
              <h3 class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}${showSinglePrice ? ` <span class="item-price">${price}</span>` : ""}</h3>
              ${sizePriceHtml ? `<p class="item-sizes">${sizePriceHtml}</p>` : ""}
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        } else if (template === "knoll") {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              <div class="item-header">
                <span class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${specialBadgeHtml}</span>
                ${showSinglePrice || tagsHtml ? `<span class="item-dots" aria-hidden="true"></span>` : ""}
                ${showSinglePrice ? `<span class="item-price">${price}</span>` : ""}
                ${tagsHtml}
              </div>
              ${sizePriceHtml ? `<p class="item-sizes">${sizePriceHtml}</p>` : ""}
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        } else {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${itemImageHtml}
              <div class="item-header">
                <span class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}</span>
                ${showSinglePrice ? `<span class="item-price">${price}</span>` : sizePriceHtml ? `<span class="item-price item-sizes">${sizePriceHtml}</span>` : ""}
              </div>
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        }
        itemsHtml += renderCustomPrintLines(customPrintLines, `after-item:${item.itemGuid}`);
        if (pagebreakGuids.includes(item.itemGuid)) {
          itemsHtml += `<div class="item-page-break"></div>`;
        }
      }
      const hasPageBreak = pagebreakGuids.includes(group.groupGuid);
      // Knoll always shows course titles unless Hide Courses is checked.
      const showGroupSubheading = !hideGroupHeadings && (isKnoll || !shouldHideGroupHeading);
      const customBeforeGroupHtml = renderCustomPrintLines(customPrintLines, `before-group:${group.groupGuid}`);
      if (template === "beverage") {
        groupsHtml += `
          <div class="bev-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="bev-group-name">${escapeHtml(group.name)}</h2>` : ""}
            ${itemsHtml}
          </div>`;
      } else if (template === "knoll") {
        const groupNote = !hideDescriptions && group.description?.trim()
          ? `<p class="group-note">${sanitizeMenuDescriptionHtml(group.description)}</p>`
          : "";
        groupsHtml += `
          <div class="menu-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="group-name">${escapeHtml(group.name)}</h2>${groupNote}` : ""}
            ${itemsHtml}
          </div>`;
      } else {
        groupsHtml += `
          <div class="menu-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="group-name">${escapeHtml(group.name)}</h2>
            <div class="group-divider"></div>` : ""}
            ${itemsHtml}
          </div>`;
      }
    }

    let css = "";
    const dietaryTagsCss = `
        .dietary-tags { margin-left: 6px; }
        .dietary-tag { display: inline-block; font-size: 0.65rem; font-weight: 600; letter-spacing: 0.05em; padding: 1px 5px; border-radius: 3px; margin-left: 3px; vertical-align: middle; }
        .special-badge { display: inline-block; font-size: 0.6rem; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; padding: 2px 7px; border-radius: 3px; margin-left: 8px; vertical-align: middle; background: rgba(180,120,40,0.18); color: #b47828; border: 1px solid rgba(180,120,40,0.35); }
    `;
    const customPrintLineCss = `
        .custom-print-line { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; line-height: 1.45; margin: 12px 0; break-inside: avoid; }
        .custom-print-line--banner { text-transform: uppercase; letter-spacing: 0.08em; padding: 8px 12px; border-top: 1px solid currentColor; border-bottom: 1px solid currentColor; }
        .custom-print-line--header { text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
        .custom-print-line--note { font-size: ${(parseFloat(ptRem(hdrTypo.size)) * 0.9).toFixed(3)}rem; opacity: 0.86; }
        .custom-print-line--course { text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700 !important; text-align: center !important; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1.5px; margin: 8px 0 0; break-after: avoid; page-break-after: avoid; }
        .custom-print-line--course-note { text-align: center !important; font-style: italic !important; font-weight: 400 !important; margin: 0 0 6px; opacity: 0.92; line-height: 1.2; break-after: avoid; page-break-after: avoid; }
    `;
    if (template === "fine-dining") {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #1a1a18; color: #e8dcc8; min-height: 100vh; font-size: 16px; }
        .menu-container { max-width: 800px; margin: 0 auto; padding: 48px 32px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; letter-spacing: 0.12em; text-transform: uppercase; color: #d4b896; margin-bottom: 8px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; letter-spacing: 0.15em; text-transform: uppercase; color: #a08c6e; margin-bottom: 20px; }
        .ornament { text-align: center; font-size: 1.8rem; color: #a08c6e; margin: 16px 0; letter-spacing: 0.5em; }
        .menu-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .menu-group { break-inside: avoid; margin-bottom: 40px; }
        .group-name { font-family: '${typo.group.font}', cursive, serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-align: center; color: #d4b896; margin-bottom: 0; }
        .group-note { font-family: '${typo.desc.font}', sans-serif; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; font-style: italic; text-align: center; color: #b8a890; margin: 0 0 8px; line-height: 1.2; }
        .group-divider { width: 60px; height: 1px; background: #a08c6e; margin: 8px auto 24px; }
        .menu-item { text-align: center; margin-bottom: 10px; }
        .item-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; text-transform: uppercase; letter-spacing: 0.06em; color: #e8dcc8; }
        .item-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; color: #d4b896; margin-left: 10px; }
        .item-sizes { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; color: #c4a880; margin-top: 1px; display: block; }
        .size-entry { white-space: nowrap; }
        .size-sep { margin: 0 5px; opacity: 0.4; }
        .item-description { font-family: '${typo.desc.font}', sans-serif; font-size: ${ptRem(typo.desc.size)}rem; font-weight: ${fw(typo.desc.bold)}; font-style: ${fst(typo.desc.italic)}; color: #b8a890; margin-top: 1px; line-height: 1.25; max-width: 600px; margin-left: auto; margin-right: auto; }
        .item-pairing { font-family: '${typo.pairing.font}', cursive; font-size: ${ptRem(typo.pairing.size)}rem; font-weight: ${fw(typo.pairing.bold)}; font-style: ${fst(typo.pairing.italic)}; color: #a08c6e; margin-top: 0; line-height: 1.2; }
        .item-pairing::before { content: "Suggested Pairing: "; }
        .item-image-wrap { text-align: center; margin-bottom: 12px; }
        .item-img { width: 200px; height: 140px; object-fit: cover; border-radius: 4px; opacity: 0.9; }
        .menu-item--in-menu-section { text-align: center; margin: 20px 0 12px; }
        .item-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.18).toFixed(3)}rem; color: #e8c89a; font-weight: 600; text-decoration: underline; text-decoration-color: rgba(212, 184, 150, 0.6); text-underline-offset: 0.2em; letter-spacing: 0.12em; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: rgba(212, 184, 150, 0.15); color: #d4b896; border: 1px solid rgba(212, 184, 150, 0.3); font-size: 0.65rem; font-family: '${typo.price.font}', sans-serif; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #a08c6e; letter-spacing: 0.1em; margin-bottom: 14px; line-height: 1.35; }
        .footer { text-align: center; margin-top: 48px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #6b5f4f; letter-spacing: 0.08em; line-height: 1.7; }
        .custom-footer { margin-top: 12px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #a08c6e; }
        .page-break { border-top: 2px dashed #a08c6e; padding-top: 32px; margin-top: 16px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #1a1a18; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a08c6e; }
        .item-page-break { border-top: 2px dashed #a08c6e; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #1a1a18; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a08c6e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { background: white; color: #1a1a18; display: block; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; margin-bottom: 4px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; color: #444; margin-bottom: 16px; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; } .item-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; } .item-name--in-menu-section { color: #6b5a3a; font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.95).toFixed(3)}rem; } .item-description { color: #444; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.8).toFixed(3)}rem; } .item-price { color: #222; font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .menu-subtitle, .ornament { color: #444; } .ornament { margin: 8px 0; font-size: 1.2rem; } .group-divider { background: #333; margin-bottom: 10px; } .item-pairing { color: #555; font-size: ${(parseFloat(ptRem(typo.pairing.size)) * 0.8).toFixed(3)}rem; } .dietary-tag { background: #f0f0f0; color: #333; border-color: #ccc; } .menu-container { padding: 8px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-group { margin-bottom: 14px; } .menu-item { margin-bottom: 6px; } .footer { margin-top: auto; padding-top: 12px; color: #555; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #444; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .menu-groups-container { column-count: 1; } .menu-container { padding: 24px 16px; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.7).toFixed(3)}rem; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.7).toFixed(3)}rem; } }`;
    } else if (template === "beverage") {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #fff; color: #1c1917; min-height: 100vh; font-size: 14px; }
        .menu-container { max-width: 850px; margin: 0 auto; padding: 32px 24px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 4px; border-bottom: 2px solid #1c1917; padding-bottom: 8px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; color: #78716c; margin-bottom: 12px; }
        .bev-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .bev-group { break-inside: avoid; margin-bottom: 20px; }
        .bev-group-name { font-family: '${typo.group.font}', serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #1c1917; padding-bottom: 2px; margin-bottom: 6px; }
        .bev-item { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 1px 0; line-height: 1.4; flex: 1; }
        .bev-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; }
        .bev-item-row--in-menu-section { margin: 10px 0 6px; }
        .bev-item--in-menu-section { justify-content: center; }
        .bev-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.12).toFixed(3)}rem; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.2em; letter-spacing: 0.06em; }
        .bev-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; white-space: nowrap; }
        .bev-item-row { display: flex; align-items: center; gap: 8px; margin-bottom: 2px; }
        .bev-img { width: 40px; height: 40px; object-fit: cover; border-radius: 3px; flex-shrink: 0; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: #f0f0f0; color: #333; border: 1px solid #ddd; font-size: 0.6rem; }
        .footer { text-align: center; margin-top: 32px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #a8a29e; }
        .custom-footer { margin-top: 8px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #78716c; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #78716c; margin-bottom: 10px; line-height: 1.35; }
        .page-break { border-top: 2px dashed #d6d3d1; padding-top: 16px; margin-top: 8px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a8a29e; }
        .item-page-break { border-top: 2px dashed #d6d3d1; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a8a29e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { display: block; } .menu-container { padding: 4px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; padding-bottom: 4px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; margin-bottom: 12px; } .bev-group { margin-bottom: 10px; } .bev-group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; margin-bottom: 3px; } .bev-item { padding: 0; line-height: 1.3; } .bev-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; } .bev-price { font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .footer { margin-top: auto; padding-top: 8px; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #555; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .bev-groups-container { column-count: 1; } .menu-container { padding: 16px 12px; } }`;
    } else if (template === "knoll") {
      css = buildKnollCss({ gFontsUrl, typo, ptRem, fw, fst, columnCount, scale, dietaryTagsCss, customPrintLineCss, hdrTypo, hdr2Typo, ftrTypo, bannerTypo, bannerNoteTypo, headerColor: knollHeaderColor });
    } else {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #fafaf9; color: #1c1917; min-height: 100vh; font-size: 16px; }
        .menu-container { max-width: 700px; margin: 0 auto; padding: 40px 24px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; margin-bottom: 4px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; color: #78716c; margin-bottom: 16px; }
        .menu-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .menu-group { break-inside: avoid; margin-bottom: 16px; }
        .group-name { font-family: '${typo.group.font}', serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-transform: uppercase; letter-spacing: 0.05em; color: #44403c; margin-bottom: 0; }
        .group-note { font-family: '${typo.desc.font}', sans-serif; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; font-style: italic; color: #78716c; margin: 0 0 6px; line-height: 1.2; }
        .group-divider { width: 100%; height: 1px; background: #e7e5e4; margin-bottom: 8px; }
        .menu-item { padding: 4px 0; border-bottom: 1px solid #f5f5f4; }
        .item-header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
        .item-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; }
        .menu-item--in-menu-section { border-bottom: none; margin: 10px 0; padding: 0; }
        .item-header--in-menu-section { justify-content: center; }
        .item-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.15).toFixed(3)}rem; text-transform: uppercase; letter-spacing: 0.08em; text-decoration: underline; text-decoration-color: #a8a29e; text-underline-offset: 0.2em; color: #1c1917; }
        .item-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; color: #44403c; white-space: nowrap; }
        .item-sizes { font-size: 0.85em; color: #57534e; margin-top: 1px; }
        .size-entry { white-space: nowrap; }
        .size-sep { margin: 0 5px; opacity: 0.4; }
        .item-description { font-family: '${typo.desc.font}', sans-serif; font-size: ${ptRem(typo.desc.size)}rem; font-weight: ${fw(typo.desc.bold)}; font-style: ${fst(typo.desc.italic)}; color: #78716c; margin-top: 1px; line-height: 1.25; }
        .item-pairing { font-family: '${typo.pairing.font}', cursive; font-size: ${ptRem(typo.pairing.size)}rem; font-weight: ${fw(typo.pairing.bold)}; font-style: ${fst(typo.pairing.italic)}; color: #78716c; margin-top: 0; line-height: 1.2; }
        .item-pairing::before { content: "Suggested Pairing: "; font-weight: normal; }
        .item-image-wrap { margin-bottom: 10px; }
        .item-img { width: 100%; max-height: 220px; object-fit: cover; border-radius: 4px; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: #f5f5f4; color: #44403c; border: 1px solid #e7e5e4; font-size: 0.75rem; }
        .footer { text-align: center; margin-top: 40px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #a8a29e; }
        .custom-footer { margin-top: 12px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #78716c; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #78716c; margin-bottom: 12px; line-height: 1.35; }
        .page-break { border-top: 2px dashed #d6d3d1; padding-top: 24px; margin-top: 12px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #fafaf9; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a8a29e; }
        .item-page-break { border-top: 2px dashed #d6d3d1; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #fafaf9; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a8a29e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { display: block; } .menu-container { padding: 8px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; margin-bottom: 16px; } .menu-group { margin-bottom: 14px; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; } .group-divider { margin-bottom: 8px; } .menu-item { padding: 4px 0; } .item-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; } .item-price { font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .item-description { font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.8).toFixed(3)}rem; margin-top: 2px; } .item-pairing { font-size: ${(parseFloat(ptRem(typo.pairing.size)) * 0.8).toFixed(3)}rem; } .footer { margin-top: auto; padding-top: 12px; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #555; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .menu-groups-container { column-count: 1; } .menu-container { padding: 20px 16px; } }`;
    }

    css += `
        @media print {
          .menu-container { display: block !important; min-height: auto !important; }
          .menu-groups-container, .bev-groups-container { break-before: avoid; page-break-before: avoid; column-fill: balance; }
          /* Allow a large group to flow across pages so the menu starts right
             under the title instead of being pushed entirely onto page 2.
             Keep individual items intact and keep headings with their items. */
          .menu-group, .bev-group { break-inside: auto !important; page-break-inside: auto !important; }
          .menu-item, .bev-item, .menu-item--in-menu-section { break-inside: avoid; page-break-inside: avoid; }
          .group-name, .bev-group-name { break-after: avoid; page-break-after: avoid; }
          .footer { margin-top: 12px !important; break-before: avoid; page-break-before: avoid; }
        }`;

    if (previewMode) {
      // In-app live preview: apply the print stylesheet on screen so the iframe
      // shows exactly what will print (fonts, sizes, colors, spacing, layout).
      css = css.replace(/@media print \{/g, "@media all {");
      // Narrow iframes hit the mobile max-width rules and collapse to 1 column —
      // force letter-width print layout so preview matches the printed page.
      const previewCols = Math.max(1, columnCount);
      css += `
        html, body { min-width: 8.5in; width: 8.5in; max-width: 8.5in; overflow-x: hidden; }
        .menu-container { max-width: none !important; width: 100% !important; box-sizing: border-box; }
        .menu-groups-container, .bev-groups-container {
          column-count: ${previewCols} !important;
          ${previewCols > 1 ? "column-rule: 1.5px solid #111 !important;" : "column-rule: none !important;"}
          column-fill: balance !important;
        }
        .menu-group { break-inside: auto !important; page-break-inside: auto !important; }
        .group-name, .custom-print-line--course, .custom-print-line--course-note { display: block !important; visibility: visible !important; break-after: avoid !important; }
        .knoll-header-bar { grid-template-columns: 1fr auto 1fr !important; text-align: initial !important; }
        .knoll-header-left { text-align: left !important; justify-self: start !important; }
        .knoll-header-right { text-align: right !important; justify-self: end !important; }
        .knoll-intro-banner { display: block !important; width: 100% !important; max-width: none !important; box-sizing: border-box !important; }
      `;
    }

    const knollFooterText = customFooter.trim() || KNOLL_DEFAULT_FOOTER;
    const knollLogoHtml = isKnoll ? buildKnollLogoHtml(req) : "";
    const knollIntroBannerHtml = isKnoll && (knollBannerTitle || knollBannerNote)
      ? `<div class="knoll-intro-banner">
      ${knollBannerTitle ? `<div class="knoll-intro-banner-title">${sanitizeHeaderHtml(knollBannerTitle)}</div>` : ""}
      ${knollBannerNote ? `<div class="knoll-intro-banner-note">${sanitizeHeaderHtml(knollBannerNote)}</div>` : ""}
    </div>`
      : "";
    const groupsContainerClass = template === "beverage" ? "bev-groups-container" : "menu-groups-container";
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(embedTitle)}</title>
  <style>${css}</style>
</head>
<body>
  <div class="menu-container">
    ${(() => {
      if (isKnoll) {
        const left = customHeader.trim() ? sanitizeHeaderHtml(customHeader) : "Dine in at";
        const right = customHeader2.trim() ? sanitizeHeaderHtml(customHeader2) : "Open Daily 11-8";
        return `<div class="knoll-header-bar">
      <span class="knoll-header-side knoll-header-left">${left}</span>
      ${hideTitle ? "" : `<h1 class="menu-title">${escapeHtml(embedTitle)}</h1>`}
      <span class="knoll-header-side knoll-header-right">${right}</span>
    </div>`;
      }
      const ornamentPos = ((req.query.ornamentpos as string) || "below-title").trim();
      const ornamentHtml = resolveMenuOrnament(req.query.ornament as string | undefined, template);
      const titleHtml = hideTitle ? "" : `<h1 class="menu-title">${escapeHtml(embedTitle)}</h1>`;
      const subtitleHtml = template === "beverage" ? `<p class="menu-subtitle">Beverage List</p>` : template === "fine-dining" ? "" : `<p class="menu-subtitle">Menu</p>`;
      const customHeaderHtml = customHeader ? `<div class="custom-header">${sanitizeHeaderHtml(customHeader)}</div>` : "";
      const customHeader2Html = customHeader2 ? `<div class="custom-header" style="font-family:'${hdr2Typo.font}',sans-serif;font-size:${ptRem(hdr2Typo.size)}rem;font-weight:${fw(hdr2Typo.bold)};font-style:${fst(hdr2Typo.italic)};margin-top:-1.1em;">${sanitizeHeaderHtml(customHeader2)}</div>` : "";
      const seq: string[] = [];
      if (ornamentPos === "above-title") seq.push(ornamentHtml);
      if (titleHtml) seq.push(titleHtml);
      if (ornamentPos === "below-title") seq.push(ornamentHtml);
      if (subtitleHtml) seq.push(subtitleHtml);
      if (customHeaderHtml) seq.push(customHeaderHtml);
      if (customHeader2Html) seq.push(customHeader2Html);
      if (ornamentPos === "below-header") seq.push(ornamentHtml);
      return seq.filter(Boolean).join("\n    ");
    })()}
    ${knollIntroBannerHtml}
    ${renderCustomPrintLines(customPrintLines, "after-title")}
    <div class="${groupsContainerClass}">${groupsHtml}</div>
    ${isKnoll ? `<div class="knoll-footer">
      <div class="knoll-footer-row">
        <div class="knoll-note-box">${sanitizeHeaderHtml(knollFooterText)}</div>
        ${knollLogoHtml}
      </div>
    </div>` : ""}
    <div class="footer">
      ${!hideAllergyFooter ? `
        <p>Consumer Advisory: Consumption of undercooked meat, poultry, eggs, or seafood may increase the risk of food-borne illnesses.</p>
        <p>Alert your server if you have special dietary requirements.</p>
      ` : ""}
      ${!isKnoll && customFooter ? `<div class="custom-footer">${sanitizeHeaderHtml(customFooter)}</div>` : ""}
      ${customFooter2 ? `<div class="custom-footer" style="font-family:'${ftr2Typo.font}',sans-serif;font-size:${ptRem(ftr2Typo.size)}rem;font-weight:${fw(ftr2Typo.bold)};font-style:${fst(ftr2Typo.italic)};margin-top:4px;">${sanitizeHeaderHtml(customFooter2)}</div>` : ""}
    </div>
  </div>
  <script>
    function sendHeight() {
      var h = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, document.body.offsetHeight);
      window.parent.postMessage({ type: 'nashoba-menu-resize', height: h }, '*');
    }
    window.addEventListener('load', function() { sendHeight(); setTimeout(sendHeight, 300); setTimeout(sendHeight, 1000); });
    window.addEventListener('resize', sendHeight);
  </script>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
    res.send(html);
  } catch (error: any) {
    res.status(500).send("<html><body><p>Error loading menu</p></body></html>");
  }
});

router.get("/public/menu/:menuGuid/embed.js", async (req, res) => {
  try {
    const { menuGuid } = req.params;
    const params = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string") params.set(key, val);
    }
    const iframeSrc = `https://nashobawinery.org/api/toast/public/menu/${encodeURIComponent(menuGuid)}/embed?${params.toString()}`;
    const uid = `nashoba_menu_${Math.random().toString(36).slice(2, 9)}`;
    const js = `(function(){
  var s=document.currentScript||document.scripts[document.scripts.length-1];
  var w=document.createElement('div');
  w.id=${JSON.stringify(uid)};
  w.style.width='100%';
  var f=document.createElement('iframe');
  f.src=${JSON.stringify(iframeSrc)};
  f.style.cssText='width:100%;border:none;display:block;overflow:hidden;';
  f.height='900';
  f.setAttribute('scrolling','no');
  f.setAttribute('frameborder','0');
  w.appendChild(f);
  if(s&&s.parentNode){s.parentNode.insertBefore(w,s.nextSibling);}else{document.body.appendChild(w);}
  window.addEventListener('message',function(e){
    if(e.data&&e.data.type==='nashoba-menu-resize'&&typeof e.data.height==='number'){
      f.height=Math.ceil(e.data.height+32);
      f.style.height=Math.ceil(e.data.height+32)+'px';
    }
  });
})();`;
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    res.send(js);
  } catch (error: any) {
    res.status(500).send("/* Error generating embed widget */");
  }
});

router.get("/public/menus/embed", async (req, res) => {
  try {
    const menuGuidsParam = req.query.menus as string;
    if (!menuGuidsParam) {
      return res.status(400).send("<html><body><p>No menus specified</p></body></html>");
    }
    const menuIdentifiers = menuGuidsParam.split(",").map(g => g.trim()).filter(Boolean);
    if (menuIdentifiers.length === 0) {
      return res.status(400).send("<html><body><p>No menus specified</p></body></html>");
    }

    const template = (req.query.template as string) || "fine-dining";
    const isKnoll = template === "knoll";
    const knollHeaderColor = resolveKnollHeaderColor(req.query.headercolor as string | undefined);
    const rawScale = parseFloat(req.query.scale as string) || 100;
    const scale = Math.min(140, Math.max(60, rawScale));
    const rawPages = parseInt(req.query.pages as string) || 0;
    const pages = Math.min(10, Math.max(0, rawPages));
    const columnCount = pages > 0 ? pages : (isKnoll ? 2 : 1);
    const customHeader = (req.query.header as string) || "";
    const customFooter = (req.query.footer as string) || "";
    const customHeader2 = (req.query.header2 as string) || "";
    const customFooter2 = (req.query.footer2 as string) || "";
    let customPrintLines = parseCustomPrintLines(req.query.customlines);
    // Banner text comes only from query params — do not re-promote stripped custom
    // lines, or clearing the editor fields can never remove the banner.
    const knollBannerTitle = ((req.query.banner as string) || "").trim();
    const knollBannerNote = ((req.query.bannernote as string) || "").trim();
    if (isKnoll) {
      customPrintLines = migrateKnollLunchBannerLines(
        customPrintLines,
        knollBannerTitle,
        knollBannerNote,
      ).lines;
    }
    const itemPrintMeta = parseItemPrintMeta(req.query.itemstyles);
    const itemPrintStyles = itemPrintMeta.scales;
    const itemAllergens = {
      ...itemPrintMeta.allergens,
      ...parseItemAllergensParam(req.query.itemallergens),
    };

    const pagebreaksParam = req.query.pagebreaks as string | undefined;
    const pagebreakGuids = pagebreaksParam ? pagebreaksParam.split(",").map(g => g.trim()).filter(Boolean) : [];
    const hideDescriptions = req.query.hidedesc === "1";
    const hidePricing = req.query.hideprice === "1";
    const hideWinePairing = req.query.hidepairing === "1";
    const showImages = req.query.showimages === "1";
    const hideAllergyFooter = req.query.hideAllergyFooter === "1";
    const hideGroupHeadings = req.query.hidegroups === "1";
    const previewMode = req.query.preview === "print";
    const customTitle = String(req.query.menutitle || req.query.title || "").trim();
    const hideTitle = req.query.hidetitle === "1";
    const hidedupgroup = req.query.hidedupgroup !== "0";
    const nosectionrows = req.query.nosectionrows === "1";
    const groupGuidParam = req.query.groupGuid as string | undefined;
    const filterGroupGuids = groupGuidParam ? groupGuidParam.split(",").map(g => g.trim()).filter(Boolean) : [];

    const _sf = (v: string | undefined, d: string) => { if (!v) return d; const s = v.replace(/[^a-zA-Z0-9 ]/g, "").trim(); return s.slice(0, 60) || d; };
    const _sp = (v: string | undefined, d: number) => { const n = parseFloat(v || ""); return isNaN(n) ? d : Math.min(144, Math.max(6, n)); };
    const typo = {
      title:    { font: _sf(req.query.titleFont as string,   isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.titleSz as string,   isKnoll ? 28 : 30), bold: isKnoll ? req.query.titleBold !== "0" : req.query.titleBold === "1",   italic: req.query.titleItalic === "1" },
      subtitle: { font: _sf(req.query.subFont as string,     isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.subSz as string,     isKnoll ? 12 : 26), bold: isKnoll ? req.query.subBold !== "0" : req.query.subBold === "1",     italic: req.query.subItalic === "1" },
      group:    { font: _sf(req.query.groupFont as string,   isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.groupSz as string,   isKnoll ? 12 : 20), bold: isKnoll ? req.query.groupBold !== "0" : req.query.groupBold === "1",   italic: req.query.groupItalic === "1" },
      item:     { font: _sf(req.query.itemFont as string,    isKnoll ? "Montserrat" : "Cinzel"), size: _sp(req.query.itemSz as string,    isKnoll ? 10 : 17), bold: isKnoll ? req.query.itemBold !== "0" : req.query.itemBold === "1",    italic: req.query.itemItalic === "1" },
      price:    { font: _sf(req.query.priceFont as string,   isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.priceSz as string,   isKnoll ? 10 : 13), bold: isKnoll ? req.query.priceBold !== "0" : req.query.priceBold === "1",   italic: req.query.priceItalic === "1" },
      desc:     { font: _sf(req.query.descFont as string,    isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.descSz as string,    isKnoll ? 8.5 : 14), bold: req.query.descBold === "1",    italic: req.query.descItalic === "1" },
      pairing:  { font: _sf(req.query.pairFont as string,    isKnoll ? "Montserrat" : "Allura"), size: _sp(req.query.pairSz as string,    isKnoll ? 8 : 16), bold: req.query.pairBold === "1",    italic: isKnoll ? req.query.pairItalic !== "0" : req.query.pairItalic === "1" },
      allergy:  { font: _sf(req.query.allergyFont as string, isKnoll ? "Montserrat" : "Jost"),   size: _sp(req.query.allergySz as string, isKnoll ? 8 : 10), bold: req.query.allergyBold === "1", italic: req.query.allergyItalic === "1" },
    };
    const hdrTypo = { font: _sf(req.query.hdrFont as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.hdrSz as string, isKnoll ? 10 : 14), bold: req.query.hdrBold === "1", italic: req.query.hdrItalic === "1" };
    const ftrTypo = { font: _sf(req.query.ftrFont as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.ftrSz as string, isKnoll ? 9 : 12), bold: req.query.ftrBold === "1", italic: req.query.ftrItalic === "1" };
    const hdr2Typo = { font: _sf(req.query.hdr2Font as string, isKnoll ? "Montserrat" : "Allura"), size: _sp(req.query.hdr2Sz as string, isKnoll ? 10 : 18), bold: req.query.hdr2Bold === "1", italic: req.query.hdr2Italic === "1" };
    const ftr2Typo = { font: _sf(req.query.ftr2Font as string, isKnoll ? "Montserrat" : "Jost"), size: _sp(req.query.ftr2Sz as string, isKnoll ? 9 : 12), bold: req.query.ftr2Bold === "1", italic: req.query.ftr2Italic === "1" };
    const bannerTypo = {
      font: _sf(req.query.bnrFont as string, isKnoll ? "Montserrat" : "Jost"),
      size: _sp(req.query.bnrSz as string, isKnoll ? 14 : 14),
      // Default bold when unset so older Knoll URLs keep a strong banner title.
      bold: req.query.bnrBold == null ? isKnoll : req.query.bnrBold === "1",
      italic: req.query.bnrItalic === "1",
    };
    const bannerNoteTypo = {
      font: _sf(req.query.bnNoteFont as string, isKnoll ? "Montserrat" : "Jost"),
      size: _sp(req.query.bnNoteSz as string, isKnoll ? 11 : 11),
      bold: req.query.bnNoteBold === "1",
      italic: req.query.bnNoteItalic === "1",
    };
    const ptRem = (pt: number) => (pt / 12).toFixed(3);
    const uf = [...new Set([typo.title.font, typo.subtitle.font, typo.group.font, typo.item.font, typo.price.font, typo.desc.font, typo.pairing.font, typo.allergy.font, hdrTypo.font, ftrTypo.font, hdr2Typo.font, ftr2Typo.font, bannerTypo.font, bannerNoteTypo.font, ...customPrintLines.map(line => line.font)])];
    const gFontsUrl = `https://fonts.googleapis.com/css2?${uf.map(f => `family=${f.replace(/ /g, "+")}:ital,wght@0,400;0,700;1,400;1,700`).join("&")}&display=swap`;
    const fw = (b: boolean) => b ? "700" : "400";
    const fst = (i: boolean) => i ? "italic" : "normal";

    const allGroups: { group: any; items: any[]; menuName: string }[] = [];
    const menuNames: string[] = [];

    for (const identifier of menuIdentifiers) {
      const menu = await db.select().from(toastMenus)
        .where(or(eq(toastMenus.menuGuid, identifier), eq(toastMenus.name, identifier)))
        .limit(1);
      if (menu.length === 0) continue;

      const actualMenuGuid = menu[0].menuGuid;
      menuNames.push(menu[0].name);

      const groups = await db.select().from(toastMenuGroups)
        .where(eq(toastMenuGroups.menuGuid, actualMenuGuid))
        .orderBy(toastMenuGroups.displayOrder);

      const items = await db.select().from(toastMenuItems)
        .where(eq(toastMenuItems.menuGuid, actualMenuGuid))
        .orderBy(toastMenuItems.displayOrder, toastMenuItems.name);

      const visibleItems = items.filter((i) => !i.hidden);

      for (const group of groups) {
        if (group.hidden) continue;
        if (filterGroupGuids.length > 0 && !filterGroupGuids.includes(group.groupGuid)) continue;
        const groupItems = visibleItems.filter((i) => i.groupGuid === group.groupGuid);
        if (groupItems.length > 0) {
          allGroups.push({ group, items: groupItems, menuName: menu[0].name });
        }
      }
    }

    if (allGroups.length === 0) {
      return res.status(404).send("<html><body><p>No menu items found</p></body></html>");
    }

    const embedTitle = customTitle || (menuNames.length === 1 ? menuNames[0] : "Menu");
    const shouldHideGroupHeading = hidedupgroup && allGroups.length === 1
      && (normalizeMenuLabel(allGroups[0].group.name) === normalizeMenuLabel(embedTitle)
        || (!customTitle && menuNames.length === 1 && normalizeMenuLabel(allGroups[0].group.name) === normalizeMenuLabel(menuNames[0])));

    const formatPrice = (price: string | null) => {
      if (!price) return "";
      const num = parseFloat(price);
      if (isNaN(num)) return "";
      if (isKnoll) {
        return Number.isInteger(num) || Math.abs(num - Math.round(num)) < 0.001
          ? String(Math.round(num))
          : num.toFixed(2);
      }
      return `$${num.toFixed(2)}`;
    };

    const escapeHtml = (str: string) =>
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    const sanitizeHeaderHtml = (str: string) => {
      const safeTags = ['br', 'b', 'strong', 'i', 'em', 'u'];
      const saved: string[] = [];
      let result = str;
      safeTags.forEach(tag => {
        const re = new RegExp(`</?${tag}\\b[^>]*>`, 'gi');
        result = result.replace(re, (m) => { const p = `___HTAG${saved.length}___`; saved.push(m); return p; });
      });
      result = result.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      saved.forEach((tag, i) => { result = result.split(`___HTAG${i}___`).join(tag); });
      return result;
    };

    const extractDietaryTags = (name: string): string[] => {
      const tags: string[] = [];
      const patterns = [
        { regex: /\(GF\)/i, label: "GF" },
        { regex: /\(GFO\)/i, label: "GFO" },
        { regex: /\(V\)/i, label: "V" },
        { regex: /\(VG\)/i, label: "VG" },
        { regex: /\(DF\)/i, label: "DF" },
        { regex: /\(NF\)/i, label: "NF" },
        { regex: /gluten[- ]?free option/i, label: "GFO" },
        { regex: /gluten[- ]?free/i, label: "GF" },
        { regex: /vegan/i, label: "V" },
        { regex: /vegetarian/i, label: "VG" },
      ];
      for (const p of patterns) {
        if (p.regex.test(name)) tags.push(p.label);
      }
      const seen = new Set<string>();
      return tags.filter(t => { if (seen.has(t)) return false; seen.add(t); return true; });
    };

    const cleanItemName = (name: string): string => {
      return name.replace(/\s*\((GF|GFO|V|VG|DF|NF)\)\s*/gi, " ").trim();
    };

    let groupsHtml = "";
    for (const { group, items } of allGroups) {
      let itemsHtml = "";
      for (const item of items) {
        // Knoll: Toast often has a "LUNCH ON THE KNOLL" row — never print it in a
        // column. Full-width content comes only from banner=/bannernote= fields.
        if (isKnoll && isKnollLunchBannerToastItem(item)) {
          continue;
        }
        // Print-only course headers / notes placed before this Toast item.
        itemsHtml += renderCustomPrintLines(customPrintLines, `before-item:${item.itemGuid}`);
        const price = formatPrice(item.price);
        const dietaryTags = mergeDietaryTags(extractDietaryTags(item.name), itemAllergens[item.itemGuid] || []);
        const cleanName = cleanItemName(item.name);
        const itemFontScale = itemPrintStyles[item.itemGuid] || 1;
        const itemScaleStyle = itemFontScale !== 1 ? ` style="--item-scale:${itemFontScale.toFixed(2)}"` : "";
        const itemNameStyle = itemFontScale !== 1 ? ` style="font-size:${(parseFloat(ptRem(typo.item.size)) * itemFontScale).toFixed(3)}rem"` : "";
        const isInMenuSection = !nosectionrows && isToastInMenuSectionRow(item);
        if (isInMenuSection) {
          // Render Toast "section header" rows (e.g. Starters, Mains) as real
          // course headings so they match the normal course headings instead of
          // appearing as an underlined sub-item. Keep any description (e.g.
          // "Your choice of:") as a note under the heading.
          const sectionScaleStyle = itemFontScale !== 1
            ? ` style="margin-top:0.55em;font-size:${(parseFloat(ptRem(typo.group.size)) * itemFontScale).toFixed(3)}rem"`
            : ` style="margin-top:0.55em"`;
          const sectionNote = !hideDescriptions && item.description?.trim()
            ? `<p class="group-note">${sanitizeMenuDescriptionHtml(item.description)}</p>`
            : "";
          if (template === "beverage") {
            itemsHtml += `
            <h2 class="bev-group-name"${sectionScaleStyle}>${escapeHtml(cleanName)}</h2>${sectionNote}`;
          } else {
            itemsHtml += `
            <h2 class="group-name"${sectionScaleStyle}>${escapeHtml(cleanName)}</h2>${sectionNote}`;
          }
          itemsHtml += renderCustomPrintLines(customPrintLines, `after-item:${item.itemGuid}`);
          if (pagebreakGuids.includes(item.itemGuid)) {
            itemsHtml += `<div class="item-page-break"></div>`;
          }
          continue;
        }

        const tagsHtml = renderDietaryTagsHtml(dietaryTags, template);
        const pairingHtml = item.suggestedPairing
          ? `<p class="item-pairing">${escapeHtml(item.suggestedPairing)}</p>`
          : "";

        const showDesc = !hideDescriptions && item.description;
        const showPairing = (!hideDescriptions && !hideWinePairing) ? pairingHtml : "";
        const showPrice = !hidePricing && !item.hidePrice;
        const imgSrc = showImages && item.imageUrl ? escapeHtml(item.imageUrl) : "";
        const itemImageHtml = imgSrc ? `<div class="item-image-wrap"><img src="${imgSrc}" class="item-img" alt="${escapeHtml(cleanName)}" onerror="this.parentNode.style.display='none'" loading="lazy" /></div>` : "";
        const bevImgHtml = imgSrc ? `<img src="${imgSrc}" class="bev-img" alt="${escapeHtml(cleanName)}" onerror="this.style.display='none'" loading="lazy" />` : "";
        const specialBadgeHtml = item.isSpecial ? `<span class="special-badge">Today's Special</span>` : "";

        let sizePriceHtml = "";
        if (showPrice && item.sizePrices) {
          try {
            const sizes: { name: string; price: string }[] = JSON.parse(item.sizePrices);
            if (sizes.length > 1) {
              sizePriceHtml = sizes.map(s => `<span class="size-entry">${escapeHtml(s.name)}&nbsp;${formatPrice(s.price)}</span>`).join('<span class="size-sep">&middot;</span>');
            }
          } catch {}
        }
        const showSinglePrice = showPrice && price && !sizePriceHtml;

        if (template === "beverage") {
          itemsHtml += `
            <div class="bev-item-row${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${bevImgHtml}
              <div class="bev-item">
                <span class="bev-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}</span>
                ${showSinglePrice ? `<span class="bev-price">${price}</span>` : sizePriceHtml ? `<span class="bev-price item-sizes">${sizePriceHtml}</span>` : ""}
              </div>
            </div>`;
        } else if (template === "fine-dining") {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${itemImageHtml}
              <h3 class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}${showSinglePrice ? ` <span class="item-price">${price}</span>` : ""}</h3>
              ${sizePriceHtml ? `<p class="item-sizes">${sizePriceHtml}</p>` : ""}
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        } else if (template === "knoll") {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              <div class="item-header">
                <span class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${specialBadgeHtml}</span>
                ${showSinglePrice || tagsHtml ? `<span class="item-dots" aria-hidden="true"></span>` : ""}
                ${showSinglePrice ? `<span class="item-price">${price}</span>` : ""}
                ${tagsHtml}
              </div>
              ${sizePriceHtml ? `<p class="item-sizes">${sizePriceHtml}</p>` : ""}
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        } else {
          itemsHtml += `
            <div class="menu-item${item.isSpecial ? " item-special" : ""}"${itemScaleStyle}>
              ${itemImageHtml}
              <div class="item-header">
                <span class="item-name"${itemNameStyle}>${escapeHtml(cleanName)}${tagsHtml}${specialBadgeHtml}</span>
                ${showSinglePrice ? `<span class="item-price">${price}</span>` : sizePriceHtml ? `<span class="item-price item-sizes">${sizePriceHtml}</span>` : ""}
              </div>
              ${showDesc ? `<p class="item-description">${sanitizeMenuDescriptionHtml(item.description!)}</p>` : ""}
              ${showPairing}
            </div>`;
        }
        itemsHtml += renderCustomPrintLines(customPrintLines, `after-item:${item.itemGuid}`);
        if (pagebreakGuids.includes(item.itemGuid)) {
          itemsHtml += `<div class="item-page-break"></div>`;
        }
      }
      const hasPageBreak = pagebreakGuids.includes(group.groupGuid);
      // Knoll always shows course titles unless Hide Courses is checked.
      const showGroupSubheading = !hideGroupHeadings && (isKnoll || !shouldHideGroupHeading);
      const customBeforeGroupHtml = renderCustomPrintLines(customPrintLines, `before-group:${group.groupGuid}`);
      if (template === "beverage") {
        groupsHtml += `
          <div class="bev-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="bev-group-name">${escapeHtml(group.name)}</h2>` : ""}
            ${itemsHtml}
          </div>`;
      } else if (template === "knoll") {
        const groupNote = !hideDescriptions && group.description?.trim()
          ? `<p class="group-note">${sanitizeMenuDescriptionHtml(group.description)}</p>`
          : "";
        groupsHtml += `
          <div class="menu-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="group-name">${escapeHtml(group.name)}</h2>${groupNote}` : ""}
            ${itemsHtml}
          </div>`;
      } else {
        groupsHtml += `
          <div class="menu-group${hasPageBreak ? " page-break" : ""}">
            ${customBeforeGroupHtml}
            ${showGroupSubheading ? `<h2 class="group-name">${escapeHtml(group.name)}</h2>
            <div class="group-divider"></div>` : ""}
            ${itemsHtml}
          </div>`;
      }
    }

    const dietaryTagsCss = `
        .dietary-tags { margin-left: 6px; }
        .dietary-tag { display: inline-block; font-size: 0.65rem; font-weight: 600; letter-spacing: 0.05em; padding: 1px 5px; border-radius: 3px; margin-left: 3px; vertical-align: middle; }
        .special-badge { display: inline-block; font-size: 0.6rem; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; padding: 2px 7px; border-radius: 3px; margin-left: 8px; vertical-align: middle; background: rgba(180,120,40,0.18); color: #b47828; border: 1px solid rgba(180,120,40,0.35); }
    `;
    const customPrintLineCss = `
        .custom-print-line { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; line-height: 1.45; margin: 12px 0; break-inside: avoid; }
        .custom-print-line--banner { text-transform: uppercase; letter-spacing: 0.08em; padding: 8px 12px; border-top: 1px solid currentColor; border-bottom: 1px solid currentColor; }
        .custom-print-line--header { text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
        .custom-print-line--note { font-size: ${(parseFloat(ptRem(hdrTypo.size)) * 0.9).toFixed(3)}rem; opacity: 0.86; }
        .custom-print-line--course { text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700 !important; text-align: center !important; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1.5px; margin: 8px 0 0; break-after: avoid; page-break-after: avoid; }
        .custom-print-line--course-note { text-align: center !important; font-style: italic !important; font-weight: 400 !important; margin: 0 0 6px; opacity: 0.92; line-height: 1.2; break-after: avoid; page-break-after: avoid; }
    `;

    let css = "";
    if (template === "fine-dining") {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #1a1a18; color: #e8dcc8; min-height: 100vh; font-size: 16px; }
        .menu-container { max-width: 800px; margin: 0 auto; padding: 48px 32px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; letter-spacing: 0.12em; text-transform: uppercase; color: #d4b896; margin-bottom: 8px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; letter-spacing: 0.15em; text-transform: uppercase; color: #a08c6e; margin-bottom: 20px; }
        .ornament { text-align: center; font-size: 1.8rem; color: #a08c6e; margin: 16px 0; letter-spacing: 0.5em; }
        .menu-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .menu-group { break-inside: avoid; margin-bottom: 40px; }
        .group-name { font-family: '${typo.group.font}', cursive, serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-align: center; color: #d4b896; margin-bottom: 0; }
        .group-note { font-family: '${typo.desc.font}', sans-serif; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; font-style: italic; text-align: center; color: #b8a890; margin: 0 0 8px; line-height: 1.2; }
        .group-divider { width: 60px; height: 1px; background: #a08c6e; margin: 8px auto 24px; }
        .menu-item { text-align: center; margin-bottom: 10px; }
        .item-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; text-transform: uppercase; letter-spacing: 0.06em; color: #e8dcc8; }
        .item-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; color: #d4b896; margin-left: 10px; }
        .item-sizes { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; color: #c4a880; margin-top: 1px; display: block; }
        .size-entry { white-space: nowrap; }
        .size-sep { margin: 0 5px; opacity: 0.4; }
        .item-description { font-family: '${typo.desc.font}', sans-serif; font-size: ${ptRem(typo.desc.size)}rem; font-weight: ${fw(typo.desc.bold)}; font-style: ${fst(typo.desc.italic)}; color: #b8a890; margin-top: 1px; line-height: 1.25; max-width: 600px; margin-left: auto; margin-right: auto; }
        .item-pairing { font-family: '${typo.pairing.font}', cursive; font-size: ${ptRem(typo.pairing.size)}rem; font-weight: ${fw(typo.pairing.bold)}; font-style: ${fst(typo.pairing.italic)}; color: #a08c6e; margin-top: 0; line-height: 1.2; }
        .item-pairing::before { content: "Suggested Pairing: "; }
        .item-image-wrap { text-align: center; margin-bottom: 12px; }
        .item-img { width: 200px; height: 140px; object-fit: cover; border-radius: 4px; opacity: 0.9; }
        .menu-item--in-menu-section { text-align: center; margin: 20px 0 12px; }
        .item-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.18).toFixed(3)}rem; color: #e8c89a; font-weight: 600; text-decoration: underline; text-decoration-color: rgba(212, 184, 150, 0.6); text-underline-offset: 0.2em; letter-spacing: 0.12em; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: rgba(212, 184, 150, 0.15); color: #d4b896; border: 1px solid rgba(212, 184, 150, 0.3); font-size: 0.65rem; font-family: '${typo.price.font}', sans-serif; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #a08c6e; letter-spacing: 0.1em; margin-bottom: 14px; line-height: 1.35; }
        .footer { text-align: center; margin-top: 48px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #6b5f4f; letter-spacing: 0.08em; line-height: 1.7; }
        .custom-footer { margin-top: 12px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #a08c6e; }
        .page-break { border-top: 2px dashed #a08c6e; padding-top: 32px; margin-top: 16px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #1a1a18; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a08c6e; }
        .item-page-break { border-top: 2px dashed #a08c6e; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #1a1a18; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a08c6e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { background: white; color: #1a1a18; display: block; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; margin-bottom: 4px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; color: #444; margin-bottom: 16px; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; } .item-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; color: #1a1a18; } .item-name--in-menu-section { color: #6b5a3a; font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.95).toFixed(3)}rem; } .item-description { color: #444; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.8).toFixed(3)}rem; } .item-price { color: #222; font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .menu-subtitle, .ornament { color: #444; } .ornament { margin: 8px 0; font-size: 1.2rem; } .group-divider { background: #333; margin-bottom: 10px; } .item-pairing { color: #555; font-size: ${(parseFloat(ptRem(typo.pairing.size)) * 0.8).toFixed(3)}rem; } .dietary-tag { background: #f0f0f0; color: #333; border-color: #ccc; } .menu-container { padding: 8px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-group { margin-bottom: 14px; } .menu-item { margin-bottom: 6px; } .footer { margin-top: auto; padding-top: 12px; color: #555; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #444; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .menu-groups-container { column-count: 1; } .menu-container { padding: 24px 16px; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.7).toFixed(3)}rem; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.7).toFixed(3)}rem; } }`;
    } else if (template === "beverage") {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #fff; color: #1c1917; min-height: 100vh; font-size: 14px; }
        .menu-container { max-width: 850px; margin: 0 auto; padding: 32px 24px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 4px; border-bottom: 2px solid #1c1917; padding-bottom: 8px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; color: #78716c; margin-bottom: 12px; }
        .bev-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .bev-group { break-inside: avoid; margin-bottom: 20px; }
        .bev-group-name { font-family: '${typo.group.font}', serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #1c1917; padding-bottom: 2px; margin-bottom: 6px; }
        .bev-item { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 1px 0; line-height: 1.4; flex: 1; }
        .bev-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; }
        .bev-item-row--in-menu-section { margin: 10px 0 6px; }
        .bev-item--in-menu-section { justify-content: center; }
        .bev-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.12).toFixed(3)}rem; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.2em; letter-spacing: 0.06em; }
        .bev-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; white-space: nowrap; }
        .bev-item-row { display: flex; align-items: center; gap: 8px; margin-bottom: 2px; }
        .bev-img { width: 40px; height: 40px; object-fit: cover; border-radius: 3px; flex-shrink: 0; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: #f0f0f0; color: #333; border: 1px solid #ddd; font-size: 0.6rem; }
        .footer { text-align: center; margin-top: 32px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #a8a29e; }
        .custom-footer { margin-top: 8px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #78716c; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #78716c; margin-bottom: 10px; line-height: 1.35; }
        .page-break { border-top: 2px dashed #d6d3d1; padding-top: 16px; margin-top: 8px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a8a29e; }
        .item-page-break { border-top: 2px dashed #d6d3d1; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #fff; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a8a29e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { display: block; } .menu-container { padding: 4px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; padding-bottom: 4px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; margin-bottom: 12px; } .bev-group { margin-bottom: 10px; } .bev-group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; margin-bottom: 3px; } .bev-item { padding: 0; line-height: 1.3; } .bev-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; } .bev-price { font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .footer { margin-top: auto; padding-top: 8px; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #555; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .bev-groups-container { column-count: 1; } .menu-container { padding: 16px 12px; } }`;
    } else if (template === "knoll") {
      css = buildKnollCss({ gFontsUrl, typo, ptRem, fw, fst, columnCount, scale, dietaryTagsCss, customPrintLineCss, hdrTypo, hdr2Typo, ftrTypo, bannerTypo, bannerNoteTypo, headerColor: knollHeaderColor });
    } else {
      css = `
        @import url('${gFontsUrl}');
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: '${typo.desc.font}', sans-serif; background: #fafaf9; color: #1c1917; min-height: 100vh; font-size: 16px; }
        .menu-container { max-width: 700px; margin: 0 auto; padding: 40px 24px; }
        .menu-title { font-family: '${typo.title.font}', serif; font-size: ${ptRem(typo.title.size)}rem; font-weight: ${fw(typo.title.bold)}; font-style: ${fst(typo.title.italic)}; text-align: center; margin-bottom: 4px; }
        .menu-subtitle { font-family: '${typo.subtitle.font}', serif; font-size: ${ptRem(typo.subtitle.size)}rem; font-weight: ${fw(typo.subtitle.bold)}; font-style: ${fst(typo.subtitle.italic)}; text-align: center; color: #78716c; margin-bottom: 16px; }
        .menu-groups-container { ${columnCount > 1 ? `column-count: ${columnCount}; column-gap: 32px;` : ""} }
        .menu-group { break-inside: avoid; margin-bottom: 16px; }
        .group-name { font-family: '${typo.group.font}', serif; font-size: ${ptRem(typo.group.size)}rem; font-weight: ${fw(typo.group.bold)}; font-style: ${fst(typo.group.italic)}; text-transform: uppercase; letter-spacing: 0.05em; color: #44403c; margin-bottom: 0; }
        .group-note { font-family: '${typo.desc.font}', sans-serif; font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.95).toFixed(3)}rem; font-style: italic; color: #78716c; margin: 0 0 6px; line-height: 1.2; }
        .group-divider { width: 100%; height: 1px; background: #e7e5e4; margin-bottom: 8px; }
        .menu-item { padding: 4px 0; border-bottom: 1px solid #f5f5f4; }
        .item-header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
        .item-name { font-family: '${typo.item.font}', serif; font-size: ${ptRem(typo.item.size)}rem; font-weight: ${fw(typo.item.bold)}; font-style: ${fst(typo.item.italic)}; }
        .menu-item--in-menu-section { border-bottom: none; margin: 10px 0; padding: 0; }
        .item-header--in-menu-section { justify-content: center; }
        .item-name--in-menu-section { font-size: ${(parseFloat(ptRem(typo.item.size)) * 1.15).toFixed(3)}rem; text-transform: uppercase; letter-spacing: 0.08em; text-decoration: underline; text-decoration-color: #a8a29e; text-underline-offset: 0.2em; color: #1c1917; }
        .item-price { font-family: '${typo.price.font}', sans-serif; font-size: ${ptRem(typo.price.size)}rem; font-weight: ${fw(typo.price.bold)}; font-style: ${fst(typo.price.italic)}; color: #44403c; white-space: nowrap; }
        .item-sizes { font-size: 0.85em; color: #57534e; margin-top: 1px; }
        .size-entry { white-space: nowrap; }
        .size-sep { margin: 0 5px; opacity: 0.4; }
        .item-description { font-family: '${typo.desc.font}', sans-serif; font-size: ${ptRem(typo.desc.size)}rem; font-weight: ${fw(typo.desc.bold)}; font-style: ${fst(typo.desc.italic)}; color: #78716c; margin-top: 1px; line-height: 1.25; }
        .item-pairing { font-family: '${typo.pairing.font}', cursive; font-size: ${ptRem(typo.pairing.size)}rem; font-weight: ${fw(typo.pairing.bold)}; font-style: ${fst(typo.pairing.italic)}; color: #78716c; margin-top: 0; line-height: 1.2; }
        .item-pairing::before { content: "Suggested Pairing: "; font-weight: normal; }
        .item-image-wrap { margin-bottom: 10px; }
        .item-img { width: 100%; max-height: 220px; object-fit: cover; border-radius: 4px; }
        ${dietaryTagsCss}
        ${customPrintLineCss}
        .dietary-tag { background: #f5f5f4; color: #44403c; border: 1px solid #e7e5e4; font-size: 0.75rem; }
        .footer { text-align: center; margin-top: 40px; font-family: '${typo.allergy.font}', sans-serif; font-size: ${ptRem(typo.allergy.size)}rem; font-weight: ${fw(typo.allergy.bold)}; font-style: ${fst(typo.allergy.italic)}; color: #a8a29e; }
        .custom-footer { margin-top: 12px; font-family: '${ftrTypo.font}', sans-serif; font-size: ${ptRem(ftrTypo.size)}rem; font-weight: ${fw(ftrTypo.bold)}; font-style: ${fst(ftrTypo.italic)}; color: #78716c; }
        .custom-header { text-align: center; font-family: '${hdrTypo.font}', sans-serif; font-size: ${ptRem(hdrTypo.size)}rem; font-weight: ${fw(hdrTypo.bold)}; font-style: ${fst(hdrTypo.italic)}; color: #78716c; margin-bottom: 12px; line-height: 1.35; }
        .page-break { border-top: 2px dashed #d6d3d1; padding-top: 24px; margin-top: 12px; position: relative; }
        .page-break::before { content: "PAGE BREAK"; position: absolute; top: -10px; left: 50%; transform: translateX(-50%); background: #fafaf9; padding: 0 12px; font-size: 0.65rem; letter-spacing: 0.15em; color: #a8a29e; }
        .item-page-break { border-top: 2px dashed #d6d3d1; margin: 8px 0 0; position: relative; height: 20px; }
        .item-page-break::before { content: "PAGE BREAK"; position: absolute; top: -8px; left: 50%; transform: translateX(-50%); background: #fafaf9; padding: 0 10px; font-size: 0.6rem; letter-spacing: 0.15em; color: #a8a29e; }
        @page { size: letter; margin: 0.3in 0.4in; }
        @media print { html { font-size: ${Math.round(scale * 0.8)}%; } body { display: block; } .menu-container { padding: 8px 0; display: flex; flex-direction: column; min-height: 100vh; } .menu-title { font-size: ${(parseFloat(ptRem(typo.title.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; } .menu-subtitle { font-size: ${(parseFloat(ptRem(typo.subtitle.size)) * 0.8).toFixed(3)}rem; margin-bottom: 16px; } .menu-group { margin-bottom: 14px; } .group-name { font-size: ${(parseFloat(ptRem(typo.group.size)) * 0.8).toFixed(3)}rem; margin-bottom: 2px; } .group-divider { margin-bottom: 8px; } .menu-item { padding: 4px 0; } .item-name { font-size: ${(parseFloat(ptRem(typo.item.size)) * 0.8).toFixed(3)}rem; } .item-price { font-size: ${(parseFloat(ptRem(typo.price.size)) * 0.8).toFixed(3)}rem; } .item-description { font-size: ${(parseFloat(ptRem(typo.desc.size)) * 0.8).toFixed(3)}rem; margin-top: 2px; } .item-pairing { font-size: ${(parseFloat(ptRem(typo.pairing.size)) * 0.8).toFixed(3)}rem; } .footer { margin-top: auto; padding-top: 12px; font-size: ${(parseFloat(ptRem(typo.allergy.size)) * 0.8).toFixed(3)}rem; } .custom-footer { color: #555; } .page-break { page-break-before: always; break-before: page; border-top: none; padding-top: 0; margin-top: 0; } .page-break::before { display: none; } .item-page-break { page-break-before: always; break-before: page; border-top: none; height: 0; margin: 0; } .item-page-break::before { display: none; } }
        @media (max-width: 600px) { .menu-groups-container { column-count: 1; } .menu-container { padding: 20px 16px; } }`;
    }

    css += `
        @media print {
          .menu-container { display: block !important; min-height: auto !important; }
          .menu-groups-container, .bev-groups-container { break-before: avoid; page-break-before: avoid; column-fill: balance; }
          /* Allow a large group to flow across pages so the menu starts right
             under the title instead of being pushed entirely onto page 2.
             Keep individual items intact and keep headings with their items. */
          .menu-group, .bev-group { break-inside: auto !important; page-break-inside: auto !important; }
          .menu-item, .bev-item, .menu-item--in-menu-section { break-inside: avoid; page-break-inside: avoid; }
          .group-name, .bev-group-name { break-after: avoid; page-break-after: avoid; }
          .footer { margin-top: 12px !important; break-before: avoid; page-break-before: avoid; }
        }`;

    if (previewMode) {
      // In-app live preview: apply the print stylesheet on screen so the iframe
      // shows exactly what will print (fonts, sizes, colors, spacing, layout).
      css = css.replace(/@media print \{/g, "@media all {");
      // Narrow iframes hit the mobile max-width rules and collapse to 1 column —
      // force letter-width print layout so preview matches the printed page.
      const previewCols = Math.max(1, columnCount);
      css += `
        html, body { min-width: 8.5in; width: 8.5in; max-width: 8.5in; overflow-x: hidden; }
        .menu-container { max-width: none !important; width: 100% !important; box-sizing: border-box; }
        .menu-groups-container, .bev-groups-container {
          column-count: ${previewCols} !important;
          ${previewCols > 1 ? "column-rule: 1.5px solid #111 !important;" : "column-rule: none !important;"}
          column-fill: balance !important;
        }
        .menu-group { break-inside: auto !important; page-break-inside: auto !important; }
        .group-name, .custom-print-line--course, .custom-print-line--course-note { display: block !important; visibility: visible !important; break-after: avoid !important; }
        .knoll-header-bar { grid-template-columns: 1fr auto 1fr !important; text-align: initial !important; }
        .knoll-header-left { text-align: left !important; justify-self: start !important; }
        .knoll-header-right { text-align: right !important; justify-self: end !important; }
        .knoll-intro-banner { display: block !important; width: 100% !important; max-width: none !important; box-sizing: border-box !important; }
      `;
    }

    const knollFooterText = customFooter.trim() || KNOLL_DEFAULT_FOOTER;
    const knollLogoHtml = isKnoll ? buildKnollLogoHtml(req) : "";
    const knollIntroBannerHtml = isKnoll && (knollBannerTitle || knollBannerNote)
      ? `<div class="knoll-intro-banner">
      ${knollBannerTitle ? `<div class="knoll-intro-banner-title">${sanitizeHeaderHtml(knollBannerTitle)}</div>` : ""}
      ${knollBannerNote ? `<div class="knoll-intro-banner-note">${sanitizeHeaderHtml(knollBannerNote)}</div>` : ""}
    </div>`
      : "";
    const groupsContainerClass = template === "beverage" ? "bev-groups-container" : "menu-groups-container";
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(embedTitle)}</title>
  <style>${css}</style>
</head>
<body>
  <div class="menu-container">
    ${(() => {
      if (isKnoll) {
        const left = customHeader.trim() ? sanitizeHeaderHtml(customHeader) : "Dine in at";
        const right = customHeader2.trim() ? sanitizeHeaderHtml(customHeader2) : "Open Daily 11-8";
        return `<div class="knoll-header-bar">
      <span class="knoll-header-side knoll-header-left">${left}</span>
      ${hideTitle ? "" : `<h1 class="menu-title">${escapeHtml(embedTitle)}</h1>`}
      <span class="knoll-header-side knoll-header-right">${right}</span>
    </div>`;
      }
      const ornamentPos = ((req.query.ornamentpos as string) || "below-title").trim();
      const ornamentHtml = resolveMenuOrnament(req.query.ornament as string | undefined, template);
      const titleHtml = hideTitle ? "" : `<h1 class="menu-title">${escapeHtml(embedTitle)}</h1>`;
      const subtitleHtml = template === "beverage" ? `<p class="menu-subtitle">Beverage List</p>` : template === "fine-dining" ? "" : `<p class="menu-subtitle">Menu</p>`;
      const customHeaderHtml = customHeader ? `<div class="custom-header">${sanitizeHeaderHtml(customHeader)}</div>` : "";
      const customHeader2Html = customHeader2 ? `<div class="custom-header" style="font-family:'${hdr2Typo.font}',sans-serif;font-size:${ptRem(hdr2Typo.size)}rem;font-weight:${fw(hdr2Typo.bold)};font-style:${fst(hdr2Typo.italic)};margin-top:-1.1em;">${sanitizeHeaderHtml(customHeader2)}</div>` : "";
      const seq: string[] = [];
      if (ornamentPos === "above-title") seq.push(ornamentHtml);
      if (titleHtml) seq.push(titleHtml);
      if (ornamentPos === "below-title") seq.push(ornamentHtml);
      if (subtitleHtml) seq.push(subtitleHtml);
      if (customHeaderHtml) seq.push(customHeaderHtml);
      if (customHeader2Html) seq.push(customHeader2Html);
      if (ornamentPos === "below-header") seq.push(ornamentHtml);
      return seq.filter(Boolean).join("\n    ");
    })()}
    ${knollIntroBannerHtml}
    ${renderCustomPrintLines(customPrintLines, "after-title")}
    <div class="${groupsContainerClass}">${groupsHtml}</div>
    ${isKnoll ? `<div class="knoll-footer">
      <div class="knoll-footer-row">
        <div class="knoll-note-box">${sanitizeHeaderHtml(knollFooterText)}</div>
        ${knollLogoHtml}
      </div>
    </div>` : ""}
    <div class="footer">
      ${!hideAllergyFooter ? `
        <p>Consumer Advisory: Consumption of undercooked meat, poultry, eggs, or seafood may increase the risk of food-borne illnesses.</p>
        <p>Alert your server if you have special dietary requirements.</p>
      ` : ""}
      ${!isKnoll && customFooter ? `<div class="custom-footer">${sanitizeHeaderHtml(customFooter)}</div>` : ""}
      ${customFooter2 ? `<div class="custom-footer" style="font-family:'${ftr2Typo.font}',sans-serif;font-size:${ptRem(ftr2Typo.size)}rem;font-weight:${fw(ftr2Typo.bold)};font-style:${fst(ftr2Typo.italic)};margin-top:4px;">${sanitizeHeaderHtml(customFooter2)}</div>` : ""}
    </div>
  </div>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    res.send(html);
  } catch (error: any) {
    res.status(500).send("<html><body><p>Error loading combined menu</p></body></html>");
  }
});

router.get("/public/menus", async (_req, res) => {
  try {
    const menus = await db.select().from(toastMenus).orderBy(toastMenus.name);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.json(menus);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch menus" });
  }
});

router.get("/public/staff-print-menus", async (req, res) => {
  try {
    const legacyMenus = await db.select().from(staffPrintMenus)
      .where(eq(staffPrintMenus.isActive, true))
      .orderBy(staffPrintMenus.sortOrder, staffPrintMenus.name);

    const savedConfigs = await db.select().from(toastMenuEmbedConfigs)
      .where(eq(toastMenuEmbedConfigs.showOnStaffBoard, true))
      .orderBy(toastMenuEmbedConfigs.name);

    const origin = `${req.protocol}://${req.get("host")}`;
    const configMenus = savedConfigs.map(c => ({
      id: `cfg-${c.id}`,
      name: c.name,
      description: c.description,
      printUrl: `${origin}/api/toast/public/embed-config/${c.slug}`,
      menuGuid: c.menuGuids.split(",")[0] || null,
      isActive: true,
      sortOrder: 999,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      _source: "saved-config",
      slug: c.slug,
    }));

    res.json([...legacyMenus, ...configMenus]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch staff print menus" });
  }
});

router.get("/staff-print-menus", isAuthenticated, async (_req, res) => {
  try {
    const menus = await db.select().from(staffPrintMenus)
      .orderBy(staffPrintMenus.sortOrder, staffPrintMenus.name);
    res.json(menus);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch staff print menus" });
  }
});

router.post("/staff-print-menus", isAuthenticated, async (req, res) => {
  try {
    const { name, description, printUrl, menuGuid, isActive, sortOrder } = req.body;
    if (!name?.trim() || !printUrl?.trim()) {
      return res.status(400).json({ error: "name and printUrl are required" });
    }
    const result = await db.insert(staffPrintMenus).values({
      name: name.trim(),
      description: description?.trim() || null,
      printUrl: printUrl.trim(),
      menuGuid: menuGuid || null,
      isActive: isActive !== false,
      sortOrder: sortOrder ?? 0,
    }).returning();
    res.json(result[0]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to create staff print menu" });
  }
});

router.patch("/staff-print-menus/:id", isAuthenticated, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid ID" });

    const { name, description, printUrl, menuGuid, isActive, sortOrder } = req.body;
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (name !== undefined) updates.name = name.trim();
    if (description !== undefined) updates.description = description?.trim() || null;
    if (printUrl !== undefined) updates.printUrl = printUrl.trim();
    if (menuGuid !== undefined) updates.menuGuid = menuGuid || null;
    if (isActive !== undefined) updates.isActive = isActive;
    if (sortOrder !== undefined) updates.sortOrder = sortOrder;

    const result = await db.update(staffPrintMenus).set(updates)
      .where(eq(staffPrintMenus.id, id)).returning();
    if (result.length === 0) return res.status(404).json({ error: "Not found" });
    res.json(result[0]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to update staff print menu" });
  }
});

router.delete("/staff-print-menus/:id", isAuthenticated, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid ID" });
    await db.delete(staffPrintMenus).where(eq(staffPrintMenus.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: "Failed to delete staff print menu" });
  }
});

// ─── Embed Config Static URLs ────────────────────────────────────────────────

const publicConfig = (c: typeof toastMenuEmbedConfigs.$inferSelect) => ({
  slug: c.slug, name: c.name, template: c.template || "fine-dining",
  menuGuids: [...(c.menuGuids || "").split(","), ...(c.printAdditionalMenuGuids || "").split(",")].map((g) => g.trim()).filter(Boolean),
  groupGuids: (c.groupGuids || "").split(",").map((g) => g.trim()).filter(Boolean),
  itemPrintStyles: c.itemPrintStyles || "",
  updatedAt: c.updatedAt,
});

router.get("/public/embed-config/:slug/data", async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const [config] = await db.select().from(toastMenuEmbedConfigs).where(eq(toastMenuEmbedConfigs.slug, req.params.slug)).limit(1);
    if (!config) return res.status(404).json({ error: "Embed configuration not found" });
    res.set("Cache-Control", "no-cache").json(publicConfig(config));
  } catch (error: any) {
    res.status(500).json({ error: "Failed to load embed config" });
  }
});

router.get("/public/embed-config/:slug", async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const [config] = await db.select().from(toastMenuEmbedConfigs)
      .where(eq(toastMenuEmbedConfigs.slug, req.params.slug))
      .limit(1);
    if (!config) return res.status(404).send("<html><body><p style='font-family:sans-serif;padding:2rem'>Embed configuration not found.</p></body></html>");

    const base = `${req.protocol}://${req.get("host")}`;
    const menuGuids = [
      ...(config.menuGuids || "").split(",").map((g: string) => g.trim()).filter(Boolean),
      ...(config.printAdditionalMenuGuids || "").split(",").map((g: string) => g.trim()).filter(Boolean),
    ];
    if (menuGuids.length === 0) return res.status(400).send("<html><body><p>No menus configured.</p></body></html>");

    let url: string;
    if (menuGuids.length > 1) {
      url = `${base}/api/toast/public/menus/embed?menus=${encodeURIComponent(menuGuids.join(","))}&template=${encodeURIComponent(config.template || "fine-dining")}`;
    } else {
      url = `${base}/api/toast/public/menu/${encodeURIComponent(menuGuids[0])}/embed?template=${encodeURIComponent(config.template || "fine-dining")}`;
    }
    if (config.groupGuids) url += `&groupGuid=${encodeURIComponent(config.groupGuids)}`;
    if (config.scale && config.scale !== 100) url += `&scale=${config.scale}`;
    if (config.pages && config.pages > 0) url += `&pages=${config.pages}`;
    if (config.footer) url += `&footer=${encodeURIComponent(config.footer)}`;
    if (config.pageBreaks) url += `&pagebreaks=${encodeURIComponent(config.pageBreaks)}`;
    if (config.customPrintLines) url += `&customlines=${encodeURIComponent(config.customPrintLines)}`;
    if (config.hideDescriptions) url += `&hidedesc=1`;
    if ((config.template || "") === "knoll") {
      url += `&header=${encodeURIComponent((config.header || "").trim() || "Dine in at")}`;
      url += `&header2=${encodeURIComponent((config.header2 || "").trim() || "Open Daily 11-8")}`;
    } else {
      if (config.header) url += `&header=${encodeURIComponent(config.header)}`;
      if (config.header2) url += `&header2=${encodeURIComponent(config.header2)}`;
    }
    if (config.footer2) url += `&footer2=${encodeURIComponent(config.footer2)}`;
    if (config.hidePricing) url += `&hideprice=1`;
    if (config.hideWinePairing) url += `&hidepairing=1`;
    if (config.customTitle) url += `&menutitle=${encodeURIComponent(config.customTitle)}`;
    if (config.hideTitle) url += `&hidetitle=1`;
    if (config.itemPrintStyles) url += `&itemstyles=${encodeURIComponent(config.itemPrintStyles)}`;
    if (config.hideCourseHeadings) url += `&hidegroups=1`;
    if (config.showImages) url += `&showimages=1`;
    if (config.ornament && config.ornament !== "auto") url += `&ornament=${encodeURIComponent(config.ornament)}`;
    if (config.ornamentPosition && config.ornamentPosition !== "below-title") url += `&ornamentpos=${encodeURIComponent(config.ornamentPosition)}`;
    if (config.typography) url += `&${config.typography}`;

    // Serve the HTML directly (not a redirect) so the short slug URL stays in the browser bar
    const embedRes = await fetch(url);
    if (!embedRes.ok) {
      return res.status(embedRes.status).send(`<html><body><p>Failed to load menu embed (${embedRes.status})</p></body></html>`);
    }
    const html = await embedRes.text();
    res.set("Content-Type", "text/html; charset=utf-8");
    res.set("Cache-Control", "no-cache");
    return res.send(html);
  } catch (error: any) {
    res.status(500).send("<html><body><p>Server error</p></body></html>");
  }
});

router.get("/embed-configs", isAuthenticated, async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const menuGuid = req.query.menuGuid as string | undefined;
    let configs;
    if (menuGuid) {
      configs = await db.select().from(toastMenuEmbedConfigs)
        .where(sql`${toastMenuEmbedConfigs.menuGuids} LIKE ${"%" + menuGuid + "%"}`)
        .orderBy(toastMenuEmbedConfigs.createdAt);
    } else {
      configs = await db.select().from(toastMenuEmbedConfigs)
        .orderBy(toastMenuEmbedConfigs.createdAt);
    }
    res.json(configs);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to load embed configs" });
  }
});

router.post("/embed-configs", isAuthenticated, async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const { randomBytes } = await import("crypto");
    const slug = randomBytes(6).toString("base64url").replace(/[^a-zA-Z0-9]/g, "").slice(0, 10);
    const result = await db.insert(toastMenuEmbedConfigs).values({
      slug,
      name: req.body.name || "Untitled",
      description: req.body.description || null,
      menuGuids: req.body.menuGuids || "",
      template: req.body.template || "fine-dining",
      header: req.body.header || null,
      footer: req.body.footer || null,
      header2: req.body.header2 || null,
      footer2: req.body.footer2 || null,
      headerFontSize: req.body.headerFontSize ?? 1,
      footerFontSize: req.body.footerFontSize ?? 1,
      itemFontSize: req.body.itemFontSize ?? 1,
      descFontSize: req.body.descFontSize ?? 1,
      scale: req.body.scale ?? 100,
      groupGuids: req.body.groupGuids || null,
      hideDescriptions: req.body.hideDescriptions ?? false,
      hidePricing: req.body.hidePricing ?? false,
      hideWinePairing: req.body.hideWinePairing ?? false,
      showImages: req.body.showImages ?? false,
      hideCourseHeadings: req.body.hideCourseHeadings ?? false,
      ornament: req.body.ornament ?? "auto",
      ornamentPosition: req.body.ornamentPosition ?? "below-title",
      pages: req.body.pages ?? 0,
      pageBreaks: req.body.pageBreaks || null,
      printAdditionalMenuGuids: req.body.printAdditionalMenuGuids || null,
      customPrintLines: req.body.customPrintLines || null,
      customTitle: req.body.customTitle || null,
      hideTitle: req.body.hideTitle ?? false,
      itemPrintStyles: req.body.itemPrintStyles || null,
      typography: req.body.typography || null,
      showOnStaffBoard: req.body.showOnStaffBoard ?? false,
    }).returning();
    res.json(result[0]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to create embed config" });
  }
});

router.put("/embed-configs/:id", isAuthenticated, async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid ID" });
    const result = await db.update(toastMenuEmbedConfigs).set({
      name: req.body.name,
      description: req.body.description ?? null,
      menuGuids: req.body.menuGuids,
      template: req.body.template,
      header: req.body.header ?? null,
      footer: req.body.footer ?? null,
      header2: req.body.header2 ?? null,
      footer2: req.body.footer2 ?? null,
      headerFontSize: req.body.headerFontSize ?? 1,
      footerFontSize: req.body.footerFontSize ?? 1,
      itemFontSize: req.body.itemFontSize ?? 1,
      descFontSize: req.body.descFontSize ?? 1,
      scale: req.body.scale ?? 100,
      groupGuids: req.body.groupGuids ?? null,
      hideDescriptions: req.body.hideDescriptions ?? false,
      hidePricing: req.body.hidePricing ?? false,
      hideWinePairing: req.body.hideWinePairing ?? false,
      showImages: req.body.showImages ?? false,
      hideCourseHeadings: req.body.hideCourseHeadings ?? false,
      ornament: req.body.ornament ?? "auto",
      ornamentPosition: req.body.ornamentPosition ?? "below-title",
      pages: req.body.pages ?? 0,
      pageBreaks: req.body.pageBreaks ?? null,
      printAdditionalMenuGuids: req.body.printAdditionalMenuGuids ?? null,
      customPrintLines: req.body.customPrintLines ?? null,
      customTitle: req.body.customTitle ?? null,
      hideTitle: req.body.hideTitle ?? false,
      itemPrintStyles: req.body.itemPrintStyles ?? null,
      typography: req.body.typography ?? null,
      showOnStaffBoard: req.body.showOnStaffBoard ?? false,
      updatedAt: new Date(),
    }).where(eq(toastMenuEmbedConfigs.id, id)).returning();
    if (result.length === 0) return res.status(404).json({ error: "Not found" });
    res.json(result[0]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to update embed config" });
  }
});

router.patch("/embed-configs/:id", isAuthenticated, async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid ID" });
    const updates: Record<string, any> = { updatedAt: new Date() };
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.description !== undefined) updates.description = req.body.description || null;
    if (req.body.showOnStaffBoard !== undefined) updates.showOnStaffBoard = req.body.showOnStaffBoard;
    const result = await db.update(toastMenuEmbedConfigs).set(updates)
      .where(eq(toastMenuEmbedConfigs.id, id)).returning();
    if (result.length === 0) return res.status(404).json({ error: "Not found" });
    res.json(result[0]);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to patch embed config" });
  }
});

router.delete("/embed-configs/:id", isAuthenticated, async (req, res) => {
  try {
    await ensureEmbedConfigColumns();
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid ID" });
    await db.delete(toastMenuEmbedConfigs).where(eq(toastMenuEmbedConfigs.id, id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: "Failed to delete embed config" });
  }
});

export default router;
