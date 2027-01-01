import crypto from "crypto";

/** CellarTraks inbound path Nashoba Experience calls when it sends an invoice. */
export const CELLARTRAKS_INVOICE_INBOUND_PATH = "/api/inbound/nashoba-invoices";

/** CellarTraks inbound path Nashoba Experience calls to read or set production vendors. */
export const CELLARTRAKS_PRODUCTION_VENDORS_PATH = "/api/inbound/production-vendors";

/** Nashoba Experience inbound path CellarTraks calls after a bill is posted or linked. */
export const NASHOBA_POSTED_INBOUND_PATH = "/api/cellartraks-bridge/payables/posted";

/** QuickBooks vendor id used by Nashoba Experience for US Foods. */
export const US_FOODS_QB_VENDOR_ID = "614";

export type BridgePayable = {
  id: string;
  vendorName: string | null;
  documentKind: string | null;
  invoiceNumber: string | null;
  billDate: string | null;
  dueDate: string | null;
  amount: string | number | null;
  qbVendorId: string | null;
  qbBillId: string | null;
  originalFilename: string | null;
  storedFilename: string | null;
  storageKey: string | null;
  mimeType: string | null;
  cellartraksInvoiceId: string | null;
  cellartraksStatus: string | null;
  cellartraksRouted: boolean;
};

export type PostedWrite = {
  payableId: string;
  qbBillId: string;
  cellartraksInvoiceId: string | null;
  postNote: string;
};

export type NashobaInvoicePayload = {
  nashobaPayableId: string;
  source: "nashoba_experience";
  vendorName: string | null;
  qbVendorId: string | null;
  invoiceNumber: string | null;
  billDate: string | null;
  dueDate: string | null;
  amount: number | null;
  documentKind: string | null;
  originalFilename: string | null;
  mimeType: string | null;
  fileBase64: string | null;
};

export function cellartraksAppUrl() {
  return (process.env.CELLARTRAKS_APP_URL || "").replace(/\/$/, "");
}

export function cellartraksInboundKey() {
  return process.env.CELLARTRAKS_INBOUND_KEY || process.env.CELLARTRAKS_ADMIN_KEY || "";
}

export function nashobaExperienceAppUrl() {
  return (process.env.NASHOBA_EXPERIENCE_APP_URL || process.env.APP_URL || "").replace(/\/$/, "");
}

export function nashobaExperienceInboundKey() {
  return process.env.NASHOBA_EXPERIENCE_INBOUND_KEY || "";
}

export function keysMatch(provided: string, expected: string) {
  if (!provided || !expected) return false;
  const left = crypto.createHash("sha256").update(provided).digest();
  const right = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(left, right);
}

export function readInboundKey(headers: Record<string, unknown>) {
  const inbound = headerValue(headers["x-inbound-key"]);
  if (inbound) return inbound;
  const admin = headerValue(headers["x-admin-key"]);
  if (admin) return admin;
  const authorization = headerValue(headers.authorization);
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  return bearer?.[1]?.trim() || "";
}

function headerValue(value: unknown) {
  if (Array.isArray(value)) return String(value[0] || "").trim();
  return typeof value === "string" ? value.trim() : "";
}

export function parsePostedWrite(body: unknown, pathPayableId?: string):
  | { ok: true; value: PostedWrite }
  | { ok: false; status: number; error: string } {
  const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const payableId = String(input.payableId ?? input.nashobaPayableId ?? pathPayableId ?? "").trim();
  if (!payableId) {
    return { ok: false, status: 400, error: "Missing: Nashoba Experience payable id." };
  }
  if (pathPayableId && payableId !== pathPayableId) {
    return { ok: false, status: 400, error: "The payable id in the path and the body must match." };
  }
  const qbBillId = String(input.qbBillId ?? input.quickbooksBillId ?? "").trim();
  if (!qbBillId) {
    return { ok: false, status: 400, error: "Missing: QuickBooks bill id." };
  }
  const cellartraksInvoiceId = String(input.cellartraksInvoiceId ?? input.invoiceId ?? "").trim() || null;
  const postNote = String(input.postNote ?? "").trim() || "Posted from CellarTraks.";
  return { ok: true, value: { payableId, qbBillId, cellartraksInvoiceId, postNote } };
}

export function decidePostedUpdate(
  existing: Pick<BridgePayable, "id" | "qbBillId" | "cellartraksInvoiceId"> | null,
  write: PostedWrite,
):
  | { kind: "missing" }
  | { kind: "conflict"; error: string }
  | { kind: "update"; payableId: string; qbBillId: string; cellartraksInvoiceId: string | null; postNote: string } {
  if (!existing) return { kind: "missing" };
  if (existing.qbBillId && existing.qbBillId !== write.qbBillId) {
    return {
      kind: "conflict",
      error: "This payable is already posted to a different QuickBooks bill.",
    };
  }
  return {
    kind: "update",
    payableId: existing.id,
    qbBillId: write.qbBillId,
    cellartraksInvoiceId: write.cellartraksInvoiceId || existing.cellartraksInvoiceId,
    postNote: write.postNote,
  };
}

export function moneyAmount(value: string | number | null | undefined) {
  if (value == null || value === "") return null;
  const amount = typeof value === "number" ? value : Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(amount) ? amount : null;
}

export function buildNashobaInvoicePayload(
  payable: BridgePayable,
  fileBase64: string | null,
): NashobaInvoicePayload {
  return {
    nashobaPayableId: payable.id,
    source: "nashoba_experience",
    vendorName: payable.vendorName,
    qbVendorId: payable.qbVendorId,
    invoiceNumber: payable.invoiceNumber,
    billDate: payable.billDate,
    dueDate: payable.dueDate,
    amount: moneyAmount(payable.amount),
    documentKind: payable.documentKind,
    originalFilename: payable.originalFilename,
    mimeType: payable.mimeType,
    fileBase64,
  };
}

export function cellartraksInvoiceIdFromResponse(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  const id = row.cellartraksInvoiceId ?? row.invoiceId ?? row.id;
  const value = id == null ? "" : String(id).trim();
  return value || null;
}

export function sendBlockedReason(payable: BridgePayable | null) {
  if (!payable) return "Document not found.";
  if (payable.documentKind === "statement") return "Statements stay in Nashoba Experience.";
  if (payable.qbBillId) return "This invoice is already in QuickBooks.";
  return null;
}

export function payableIsRoutedToCellarTraks(payable: {
  cellartraksRouted?: boolean | null;
  cellartraksStatus?: string | null;
  cellartraksInvoiceId?: string | null;
  qbBillId?: string | null;
}) {
  if (payable.cellartraksRouted) return true;
  const status = String(payable.cellartraksStatus || "").trim().toLowerCase();
  if (status === "sent" || status === "posted") return true;
  return Boolean(String(payable.cellartraksInvoiceId || "").trim());
}

export function payableHeldByCellarTraks(payable: {
  documentKind?: string | null;
  qbBillId?: string | null;
  cellartraksRouted?: boolean | null;
  cellartraksStatus?: string | null;
  cellartraksInvoiceId?: string | null;
}) {
  if (payable.documentKind === "statement") return false;
  if (payable.qbBillId) return false;
  return payableIsRoutedToCellarTraks(payable);
}

export function shouldAutoRoutePayable(
  payable: {
    documentKind?: string | null;
    vendorName?: string | null;
    qbVendorId?: string | null;
    qbBillId?: string | null;
    cellartraksRouted?: boolean | null;
    cellartraksStatus?: string | null;
    cellartraksInvoiceId?: string | null;
  },
  productionVendors: ProductionVendorFlag[],
) {
  if (payable.documentKind === "statement") return false;
  if (payable.qbBillId) return false;
  if (payableIsRoutedToCellarTraks(payable)) return false;
  const qbVendorId = String(payable.qbVendorId || "").trim();
  if (!qbVendorId) return false;
  if (isUsFoodsVendor(qbVendorId, payable.vendorName)) return false;
  return isProductionVendor(productionVendors, qbVendorId);
}

export function quickBooksPostBlockedReason(
  payable: {
    documentKind?: string | null;
    vendorName?: string | null;
    qbVendorId?: string | null;
    qbBillId?: string | null;
    cellartraksRouted?: boolean | null;
    cellartraksStatus?: string | null;
    cellartraksInvoiceId?: string | null;
  },
  productionVendors: ProductionVendorFlag[] = [],
) {
  if (payable.documentKind === "statement") return null;
  if (payableIsRoutedToCellarTraks(payable)) {
    return "This invoice is in CellarTraks. Nashoba Experience does not post a routed invoice to QuickBooks.";
  }
  if (shouldAutoRoutePayable(payable, productionVendors)) {
    return "This vendor is sent to CellarTraks. Nashoba Experience does not post that invoice to QuickBooks.";
  }
  return null;
}

export type ProductionVendorFlag = {
  qbVendorId: string;
  name: string | null;
  status: string | null;
  production: boolean;
};

export type ProductionVendorWrite = {
  qbVendorId: string;
  production: boolean;
  vendorName: string | null;
};

export function isUsFoodsVendor(qbVendorId?: string | null, vendorName?: string | null) {
  if (String(qbVendorId || "").trim() === US_FOODS_QB_VENDOR_ID) return true;
  return /us\s*foods/i.test(String(vendorName || ""));
}

export function usFoodsProductionBlocked(
  qbVendorId?: string | null,
  vendorName?: string | null,
  production?: boolean,
) {
  if (production && isUsFoodsVendor(qbVendorId, vendorName)) {
    return "US Foods stays on Bill Pay and is not sent to CellarTraks.";
  }
  return null;
}

export function productionFromFields(production: unknown, status: unknown) {
  if (typeof production === "boolean") return production;
  if (production === 1 || production === "1" || production === "true") return true;
  if (production === 0 || production === "0" || production === "false") return false;
  return String(status ?? "").trim().toLowerCase() === "production";
}

function vendorRowsFromResponse(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  const row = body as Record<string, unknown>;
  const list = row.vendors ?? row.productionVendors ?? row.items;
  return Array.isArray(list) ? list : [];
}

export function parseProductionVendor(row: unknown): ProductionVendorFlag | null {
  if (!row || typeof row !== "object") return null;
  const input = row as Record<string, unknown>;
  const qbVendorId = String(
    input.qbVendorId ?? input.quickbooksVendorId ?? input.qb_vendor_id ?? input.vendorId ?? "",
  ).trim();
  if (!qbVendorId) return null;
  const status = input.status == null || input.status === "" ? null : String(input.status);
  const name = String(
    input.name ?? input.vendorName ?? input.quickbooksDisplayName ?? input.displayName ?? "",
  ).trim() || null;
  const production = productionFromFields(input.production, status);
  return {
    qbVendorId,
    name,
    status,
    production: production && !isUsFoodsVendor(qbVendorId, name),
  };
}

export function parseProductionVendorsResponse(body: unknown): ProductionVendorFlag[] {
  const seen = new Set<string>();
  const vendors: ProductionVendorFlag[] = [];
  for (const row of vendorRowsFromResponse(body)) {
    const vendor = parseProductionVendor(row);
    if (!vendor || seen.has(vendor.qbVendorId) || !vendor.production) continue;
    seen.add(vendor.qbVendorId);
    vendors.push(vendor);
  }
  return vendors;
}

export function parseProductionVendorWrite(body: unknown):
  | { ok: true; value: ProductionVendorWrite }
  | { ok: false; status: number; error: string } {
  const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const qbVendorId = String(input.qbVendorId ?? input.quickbooksVendorId ?? "").trim();
  if (!qbVendorId) {
    return { ok: false, status: 400, error: "Missing: QuickBooks vendor id." };
  }
  if (typeof input.production !== "boolean") {
    return { ok: false, status: 400, error: "Missing: production flag." };
  }
  const vendorName = String(input.vendorName ?? input.name ?? "").trim() || null;
  return { ok: true, value: { qbVendorId, production: input.production, vendorName } };
}

export function parseProductionVendorWriteResponse(body: unknown): ProductionVendorFlag | null {
  if (!body || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  return parseProductionVendor(row.vendor ?? row);
}

export function productionVendorMap(vendors: ProductionVendorFlag[]) {
  return new Map(vendors.map((vendor) => [vendor.qbVendorId, vendor]));
}

export function isProductionVendor(vendors: ProductionVendorFlag[], qbVendorId?: string | null) {
  const id = String(qbVendorId || "").trim();
  if (!id) return false;
  return vendors.some((vendor) => vendor.qbVendorId === id && vendor.production);
}
