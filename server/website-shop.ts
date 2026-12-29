/** Public shop for the Nashoba website. Catalog and cart go through Shopify's Storefront API.
    Checkout stays on Shopify. Admin tokens never leave the server, and this path does not use them. */
import type { Request, Response } from "express";
import { z } from "zod";
import { withinLimit } from "./support-intake";

const SHOP = (process.env.SHOPIFY_SHOP_DOMAIN || "nashobawinery.shop").replace(/^https?:\/\//, "").replace(/\/$/, "");
const VERSION = "2026-01";
const GROUPS = ["Wine", "Spirits", "Beer and cider", "Apparel", "Glassware", "Gifts", "Tickets", "Other"] as const;
type Group = (typeof GROUPS)[number];

const HANDLE = /^[a-z0-9][a-z0-9-]{0,180}$/i;
const VARIANT = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
const LINE = /^gid:\/\/shopify\/CartLine\/.+$/;
const CART = /^gid:\/\/shopify\/Cart\/[A-Za-z0-9_-]+\?key=[A-Za-z0-9]+$/;

type Money = { amount: string; currencyCode: string };
type Image = { url: string; alt: string };
type Variant = { id: string; title: string; available: boolean; price: string };
export type ShopProduct = {
  handle: string; title: string; group: Group; description: string; available: boolean; price: string; image: Image | null; variants: Variant[];
};
export type ShopCart = {
  id: string; checkoutUrl: string; totalQuantity: number; subtotal: string; total: string;
  lines: { id: string; quantity: number; title: string; variant: string; handle: string; price: string; image: Image | null }[];
};

const money = (m?: Money | null) => {
  const n = Number(m?.amount);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { style: "currency", currency: m?.currencyCode || "USD" }) : "";
};
const imageOf = (img?: { url?: string; altText?: string | null } | null, alt = ""): Image | null => {
  if (!img?.url) return null;
  try {
    const u = new URL(img.url);
    if (u.protocol !== "https:" || u.hostname !== "cdn.shopify.com") return null;
    return { url: u.toString(), alt: img.altText || alt };
  } catch { return null; }
};
const checkoutOf = (url?: string | null) => {
  if (!url) return "";
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== "https:") return "";
    if (host === SHOP || host === "nashobawinery.shop" || host.endsWith(".myshopify.com") || host === "checkout.shopify.com" || host.endsWith(".shopify.com")) return u.toString();
    return "";
  } catch { return ""; }
};
const groupOf = (title: string, collections: string[]): Group => {
  const c = new Set(collections), t = title.toLowerCase();
  if (c.has("event-ticket")) return "Tickets";
  if (c.has("clothing") || /hoodie|t-shirt|crewneck|sweatshirt|cozy/.test(t)) return "Apparel";
  if (c.has("glassware")) return "Glassware";
  if (c.has("gift-card") || c.has("gift-baskets") || c.has("photography") || /gift|basket|trio|wine set/.test(t)) return "Gifts";
  if (c.has("spirits") || /brandy|vodka|gin|whiskey|rum|bourbon/.test(t)) return "Spirits";
  if (c.has("wine") || c.has("fruit-wines") || c.has("red-wine") || c.has("white-wines") || c.has("rose-wines") || c.has("port-style-and-dessert-wines")) return "Wine";
  if (c.has("canned-products") || /lager|beer|cider|seltzer|ale/.test(t)) return "Beer and cider";
  return "Other";
};

async function storefront<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.SHOPIFY_STOREFRONT_TOKEN) headers["X-Shopify-Storefront-Access-Token"] = process.env.SHOPIFY_STOREFRONT_TOKEN;
  const r = await fetch(`https://${SHOP}/api/${VERSION}/graphql.json`, { method: "POST", headers, body: JSON.stringify({ query, variables }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors?.length) throw new Error(j.errors?.[0]?.message || "The shop didn't answer");
  return j.data as T;
}

const PRODUCT_FIELDS = `handle title availableForSale description featuredImage { url altText } priceRange { minVariantPrice { amount currencyCode } } collections(first: 12) { nodes { handle } } variants(first: 20) { nodes { id title availableForSale price { amount currencyCode } } }`;
const CART_FIELDS = `id checkoutUrl totalQuantity cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } } lines(first: 50) { nodes { id quantity cost { totalAmount { amount currencyCode } } merchandise { ... on ProductVariant { id title image { url altText } product { handle title featuredImage { url altText } } } } } }`;

const LIST_PRODUCTS = `query ShopProducts($cursor: String) { products(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ${PRODUCT_FIELDS} } } }`;
const ONE_PRODUCT = `query ShopProduct($handle: String!) { product(handle: $handle) { ${PRODUCT_FIELDS} images(first: 6) { nodes { url altText } } } }`;
const GET_CART = `query ShopCart($id: ID!) { cart(id: $id) { ${CART_FIELDS} } }`;
const CREATE_CART = `mutation ShopCartCreate($input: CartInput!) { cartCreate(input: $input) { cart { ${CART_FIELDS} } userErrors { field message } } }`;
const ADD_LINES = `mutation ShopCartAdd($cartId: ID!, $lines: [CartLineInput!]!) { cartLinesAdd(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } userErrors { field message } } }`;
const UPDATE_LINES = `mutation ShopCartUpdate($cartId: ID!, $lines: [CartLineUpdateInput!]!) { cartLinesUpdate(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } userErrors { field message } } }`;
const REMOVE_LINES = `mutation ShopCartRemove($cartId: ID!, $lineIds: [ID!]!) { cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { cart { ${CART_FIELDS} } userErrors { field message } } }`;

type RawProduct = {
  handle: string; title: string; availableForSale: boolean; description: string;
  featuredImage?: { url?: string; altText?: string | null } | null;
  priceRange?: { minVariantPrice?: Money };
  collections?: { nodes: { handle: string }[] };
  variants?: { nodes: { id: string; title: string; availableForSale: boolean; price: Money }[] };
  images?: { nodes: { url?: string; altText?: string | null }[] };
};
type RawCart = {
  id: string; checkoutUrl: string; totalQuantity: number;
  cost?: { subtotalAmount?: Money; totalAmount?: Money };
  lines?: { nodes: { id: string; quantity: number; cost?: { totalAmount?: Money }; merchandise?: { id?: string; title?: string; image?: { url?: string; altText?: string | null }; product?: { handle?: string; title?: string; featuredImage?: { url?: string; altText?: string | null } } } }[] };
};

const toProduct = (p: RawProduct): ShopProduct => ({
  handle: p.handle, title: p.title, group: groupOf(p.title, p.collections?.nodes.map((n) => n.handle) ?? []),
  description: (p.description || "").trim(), available: !!p.availableForSale, price: money(p.priceRange?.minVariantPrice),
  image: imageOf(p.featuredImage, p.title),
  variants: (p.variants?.nodes ?? []).map((v) => ({ id: v.id, title: v.title === "Default Title" ? "" : v.title, available: !!v.availableForSale, price: money(v.price) })),
});
const toCart = (c: RawCart | null | undefined): ShopCart | null => {
  if (!c?.id || !CART.test(c.id)) return null;
  return {
    id: c.id, checkoutUrl: checkoutOf(c.checkoutUrl), totalQuantity: c.totalQuantity || 0,
    subtotal: money(c.cost?.subtotalAmount), total: money(c.cost?.totalAmount),
    lines: (c.lines?.nodes ?? []).map((l) => ({
      id: l.id, quantity: l.quantity, title: l.merchandise?.product?.title || "Item",
      variant: l.merchandise?.title && l.merchandise.title !== "Default Title" ? l.merchandise.title : "",
      handle: l.merchandise?.product?.handle || "", price: money(l.cost?.totalAmount),
      image: imageOf(l.merchandise?.image || l.merchandise?.product?.featuredImage, l.merchandise?.product?.title || ""),
    })),
  };
};

let cache: { at: number; products: ShopProduct[] } | undefined;
async function catalog(): Promise<ShopProduct[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.products;
  const products: ShopProduct[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 5; i++) {
    const data: { products: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: RawProduct[] } } = await storefront(LIST_PRODUCTS, { cursor });
    products.push(...data.products.nodes.map(toProduct));
    if (!data.products.pageInfo.hasNextPage) break;
    cursor = data.products.pageInfo.endCursor;
  }
  cache = { at: Date.now(), products };
  return products;
}

async function readCart(id: string): Promise<ShopCart | null> {
  if (!CART.test(id)) return null;
  const data = await storefront<{ cart: RawCart | null }>(GET_CART, { id });
  return toCart(data.cart);
}

const failShop = (res: Response, error: unknown, what: string) => {
  console.error(`[Website shop] ${what} failed:`, error instanceof Error ? error.message : error);
  res.status(503).json({ error: "The shop isn't available just now. Please try again, or visit us in Bolton." });
};

export async function sendShopCatalog(_req: Request, res: Response) {
  try {
    const products = await catalog();
    res.set("Cache-Control", "no-cache").json({ groups: GROUPS.filter((g) => products.some((p) => p.group === g)), products });
  } catch (e) { failShop(res, e, "Loading the shop"); }
}

export async function sendShopProduct(req: Request, res: Response) {
  try {
    const handle = String(req.params.handle || "");
    if (!HANDLE.test(handle)) return res.status(400).json({ error: "That item isn't in the shop." });
    const data = await storefront<{ product: RawProduct | null }>(ONE_PRODUCT, { handle });
    if (!data.product) return res.status(404).json({ error: "That item isn't in the shop." });
    const product = toProduct(data.product);
    const images = (data.product.images?.nodes ?? []).map((img) => imageOf(img, product.title)).filter((img): img is Image => !!img);
    res.set("Cache-Control", "no-cache").json({ ...product, images: images.length ? images : product.image ? [product.image] : [] });
  } catch (e) { failShop(res, e, "Loading that item"); }
}

export async function sendShopCart(req: Request, res: Response) {
  try {
    const id = String(req.query.id || "");
    if (!id) return res.json({ cart: null });
    res.set("Cache-Control", "no-store").json({ cart: await readCart(id) });
  } catch (e) { failShop(res, e, "Loading the cart"); }
}

const cartBody = z.object({
  cartId: z.string().max(200).optional(),
  action: z.enum(["add", "update", "remove"]),
  variantId: z.string().max(80).optional(),
  lineId: z.string().max(120).optional(),
  quantity: z.number().int().min(0).max(24).optional(),
});

export async function changeShopCart(req: Request, res: Response) {
  const ip = (req.get("cf-connecting-ip") || req.get("x-forwarded-for")?.split(",")[0] || req.ip || "unknown").trim();
  if (!withinLimit(`website-shop-cart:${ip}`, 40, 10)) return res.status(429).json({ error: "Please wait a few minutes, then try the cart again." });
  try {
    const body = cartBody.parse(req.body);
    const cartId = body.cartId && CART.test(body.cartId) ? body.cartId : "";
    let cart: ShopCart | null = null;
    if (body.action === "add") {
      if (!body.variantId || !VARIANT.test(body.variantId)) return res.status(400).json({ error: "Choose an item to add." });
      const quantity = body.quantity && body.quantity > 0 ? body.quantity : 1;
      if (cartId) {
        const data = await storefront<{ cartLinesAdd: { cart: RawCart | null; userErrors: { message: string }[] } }>(ADD_LINES, { cartId, lines: [{ merchandiseId: body.variantId, quantity }] });
        if (data.cartLinesAdd.userErrors[0]) return res.status(400).json({ error: data.cartLinesAdd.userErrors[0].message });
        cart = toCart(data.cartLinesAdd.cart);
      }
      if (!cart) {
        const data = await storefront<{ cartCreate: { cart: RawCart | null; userErrors: { message: string }[] } }>(CREATE_CART, { input: { lines: [{ merchandiseId: body.variantId, quantity }] } });
        if (data.cartCreate.userErrors[0]) return res.status(400).json({ error: data.cartCreate.userErrors[0].message });
        cart = toCart(data.cartCreate.cart);
      }
    } else {
      if (!cartId) return res.status(400).json({ error: "Your cart is empty." });
      if (!body.lineId || !LINE.test(body.lineId)) return res.status(400).json({ error: "That item isn't in the cart." });
      if (body.action === "remove" || body.quantity === 0) {
        const data = await storefront<{ cartLinesRemove: { cart: RawCart | null; userErrors: { message: string }[] } }>(REMOVE_LINES, { cartId, lineIds: [body.lineId] });
        if (data.cartLinesRemove.userErrors[0]) return res.status(400).json({ error: data.cartLinesRemove.userErrors[0].message });
        cart = toCart(data.cartLinesRemove.cart);
      } else {
        const quantity = body.quantity && body.quantity > 0 ? body.quantity : 1;
        const data = await storefront<{ cartLinesUpdate: { cart: RawCart | null; userErrors: { message: string }[] } }>(UPDATE_LINES, { cartId, lines: [{ id: body.lineId, quantity }] });
        if (data.cartLinesUpdate.userErrors[0]) return res.status(400).json({ error: data.cartLinesUpdate.userErrors[0].message });
        cart = toCart(data.cartLinesUpdate.cart);
      }
    }
    if (!cart) return res.status(503).json({ error: "The shop isn't available just now. Please try again, or visit us in Bolton." });
    res.set("Cache-Control", "no-store").json({ cart });
  } catch (e) {
    if (e instanceof z.ZodError) return res.status(400).json({ error: "Please check the cart and try again." });
    failShop(res, e, "Updating the cart");
  }
}
