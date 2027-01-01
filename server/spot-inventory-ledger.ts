import { and, eq, ilike, or } from "drizzle-orm";
import { db } from "./db";
import {
  products,
  toastMenuItems,
  toastProductMap,
} from "@shared/schema";

export const ALCOHOL_CATEGORIES = [
  "wine",
  "spirits",
  "beer",
  "canned_cocktail",
  "canned_wine",
  "cider",
] as const;

export type CountLedger = "cellartraks" | "retail";

export type ResolvedCountProduct = {
  productId: string | null;
  toastItemGuid: string | null;
  name: string;
  sku: string | null;
  upc: string | null;
  category: string | null;
  ledger: CountLedger;
  reason: string;
};

const TOAST_RETAIL_HINT =
  /\b(food|cheese|merch|merchandise|gift|shirt|glassware|non[- ]?alc|soda|coffee|tea|water|dessert|chocolate)\b/i;

export function ledgerForAlcoholCategory(category: string | null | undefined): CountLedger {
  if (category && (ALCOHOL_CATEGORIES as readonly string[]).includes(category)) {
    return "cellartraks";
  }
  return "retail";
}

function toastLooksRetail(item: {
  name: string;
  type: string | null;
  posName: string | null;
}): boolean {
  const blob = `${item.type || ""} ${item.name} ${item.posName || ""}`;
  if (TOAST_RETAIL_HINT.test(blob)) return true;
  const type = String(item.type || "").toUpperCase();
  return type === "FOOD" || type === "NON_ALCOHOL" || type === "MERCH";
}

export async function resolveCountScan(raw: string): Promise<ResolvedCountProduct | null> {
  const code = String(raw || "").trim();
  if (!code) return null;
  const search = `%${code}%`;

  const [bySku] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.isArchived, false),
        or(eq(products.sku, code), ilike(products.sku, search), ilike(products.name, search))
      )
    )
    .limit(1);
  if (bySku) {
    const ledger = ledgerForAlcoholCategory(bySku.category);
    return {
      productId: bySku.id,
      toastItemGuid: null,
      name: bySku.name,
      sku: bySku.sku,
      upc: bySku.sku,
      category: bySku.category,
      ledger,
      reason:
        ledger === "cellartraks"
          ? "Toast/catalog alcohol — posts to CellarTraks when mapped."
          : "Retail / non-alcohol — counted in Nashoba Experience only.",
    };
  }

  const [toast] = await db
    .select()
    .from(toastMenuItems)
    .where(
      or(
        eq(toastMenuItems.plu, code),
        eq(toastMenuItems.sku, code),
        ilike(toastMenuItems.name, search),
        ilike(toastMenuItems.posName, search)
      )
    )
    .limit(1);
  if (!toast) return null;

  const [map] = await db
    .select()
    .from(toastProductMap)
    .where(eq(toastProductMap.itemGuid, toast.itemGuid))
    .limit(1);

  if (map?.productId) {
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, map.productId))
      .limit(1);
    if (product) {
      const ledger = ledgerForAlcoholCategory(product.category);
      return {
        productId: product.id,
        toastItemGuid: toast.itemGuid,
        name: product.name,
        sku: product.sku,
        upc: toast.plu || product.sku,
        category: product.category,
        ledger,
        reason:
          ledger === "cellartraks"
            ? "Same Toast item as CellarTraks — alcoholic count can post."
            : "Mapped Toast item is retail / non-alcohol — stays in Nashoba Experience.",
      };
    }
  }

  const retail = toastLooksRetail(toast) || !map?.productId;
  return {
    productId: null,
    toastItemGuid: toast.itemGuid,
    name: toast.posName || toast.name,
    sku: toast.sku || toast.plu,
    upc: toast.plu || toast.sku,
    category: toast.type,
    ledger: retail ? "retail" : "cellartraks",
    reason: retail
      ? "Toast item is not in the CellarTraks alcohol catalog — retail count stays in Nashoba Experience."
      : "Toast alcohol item is not mapped to a catalog SKU yet. Count it here; map it before posting to CellarTraks.",
  };
}

export async function searchCountProducts(query: string): Promise<ResolvedCountProduct[]> {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  const exact = await resolveCountScan(q);
  const search = `%${q}%`;

  const catalog = await db
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      category: products.category,
    })
    .from(products)
    .where(
      and(
        eq(products.isArchived, false),
        or(ilike(products.name, search), ilike(products.sku, search))
      )
    )
    .limit(15);

  const toastRows = await db
    .select({
      itemGuid: toastMenuItems.itemGuid,
      name: toastMenuItems.name,
      posName: toastMenuItems.posName,
      sku: toastMenuItems.sku,
      plu: toastMenuItems.plu,
      type: toastMenuItems.type,
    })
    .from(toastMenuItems)
    .where(
      or(
        ilike(toastMenuItems.name, search),
        ilike(toastMenuItems.posName, search),
        eq(toastMenuItems.plu, q),
        eq(toastMenuItems.sku, q)
      )
    )
    .limit(15);

  const out: ResolvedCountProduct[] = [];
  const seen = new Set<string>();
  const push = (row: ResolvedCountProduct) => {
    const key = row.productId || row.toastItemGuid || row.name;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(row);
  };
  if (exact) push(exact);
  for (const p of catalog) {
    const ledger = ledgerForAlcoholCategory(p.category);
    push({
      productId: p.id,
      toastItemGuid: null,
      name: p.name,
      sku: p.sku,
      upc: p.sku,
      category: p.category,
      ledger,
      reason:
        ledger === "cellartraks"
          ? "Alcohol catalog — CellarTraks when posted."
          : "Retail / non-alcohol — Nashoba Experience only.",
    });
  }
  for (const t of toastRows) {
    const resolved = await resolveCountScan(t.plu || t.sku || t.itemGuid);
    if (resolved) push(resolved);
    else {
      const retail = toastLooksRetail(t);
      push({
        productId: null,
        toastItemGuid: t.itemGuid,
        name: t.posName || t.name,
        sku: t.sku || t.plu,
        upc: t.plu || t.sku,
        category: t.type,
        ledger: retail ? "retail" : "cellartraks",
        reason: retail
          ? "Toast retail / non-alcohol — not sent to CellarTraks."
          : "Toast item — map to catalog before CellarTraks post.",
      });
    }
  }
  return out.slice(0, 20);
}

export const TAPROOM_AREA_NAMES = [
  "Stairway wall",
  "Retail Public Refrigeration",
  "Canned Cocktail Wall",
  "Spirits area",
  "Dessert Style Wall",
  "Front Dry Whites Section",
  "Red Wines",
  "Off Dry walls",
  "Cheese Display",
  "Register Back Door Wall",
];
