import crypto from "crypto";

/** CellarTraks inbound path Nashoba Experience calls when it sends an invoice. */
export const CELLARTRAKS_INVOICE_INBOUND_PATH = "/api/inbound/nashoba-invoices";

/** Nashoba Experience inbound path CellarTraks calls after a bill is posted or linked. */
export const NASHOBA_POSTED_INBOUND_PATH = "/api/cellartraks-bridge/payables/posted";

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
