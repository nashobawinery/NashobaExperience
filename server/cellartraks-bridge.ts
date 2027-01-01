import fs from "fs";
import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { objectStorageClient } from "./objectStorage";
import {
  CELLARTRAKS_INVOICE_INBOUND_PATH,
  CELLARTRAKS_PRODUCTION_VENDORS_PATH,
  buildNashobaInvoicePayload,
  cellartraksAppUrl,
  cellartraksInboundKey,
  cellartraksInvoiceIdFromResponse,
  decidePostedUpdate,
  keysMatch,
  nashobaExperienceInboundKey,
  parsePostedWrite,
  parseProductionVendorWrite,
  parseProductionVendorWriteResponse,
  parseProductionVendorsResponse,
  payableIsRoutedToCellarTraks,
  quickBooksPostBlockedReason,
  readInboundKey,
  sendBlockedReason,
  shouldAutoRoutePayable,
  usFoodsProductionBlocked,
  type BridgePayable,
  type ProductionVendorFlag,
} from "./cellartraks-bridge-core";

const payableDir = path.join(process.cwd(), "uploads", "accounting-payables");
const missingPayableFile = "The invoice file is no longer on the server. Forward the same email again or upload the file.";

let prepared = false;

export async function ensureCellartraksBridgeColumns() {
  if (prepared) return;
  await db.execute(sql`
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_invoice_id varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_status varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_routed boolean NOT NULL DEFAULT false;
  `);
  prepared = true;
}

function payableBucket() {
  const bucketId = process.env.REPLIT_DEFAULT_BUCKET_ID || process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  return bucketId ? objectStorageClient.bucket(bucketId) : null;
}

function localPayablePath(storedFilename?: string | null) {
  const name = path.basename(storedFilename || "");
  return name ? path.join(payableDir, name) : "";
}

async function loadPayableBytes(storedFilename?: string | null, storageKey?: string | null) {
  const local = localPayablePath(storedFilename);
  if (local && fs.existsSync(local)) return fs.readFileSync(local);
  if (!storageKey) return null;
  const bucket = payableBucket();
  if (!bucket) return null;
  const remote = bucket.file(`.private/${storageKey}`);
  const [exists] = await remote.exists();
  if (!exists) return null;
  const [contents] = await remote.download();
  return contents;
}

function mapPayable(row: Record<string, unknown> | undefined): BridgePayable | null {
  if (!row) return null;
  return {
    id: String(row.id),
    vendorName: row.vendorName == null ? null : String(row.vendorName),
    documentKind: row.documentKind == null ? null : String(row.documentKind),
    invoiceNumber: row.invoiceNumber == null ? null : String(row.invoiceNumber),
    billDate: row.billDate == null ? null : String(row.billDate).slice(0, 10),
    dueDate: row.dueDate == null ? null : String(row.dueDate).slice(0, 10),
    amount: (row.amount as string | number | null) ?? null,
    qbVendorId: row.qbVendorId == null ? null : String(row.qbVendorId),
    qbBillId: row.qbBillId == null || row.qbBillId === "" ? null : String(row.qbBillId),
    originalFilename: row.originalFilename == null ? null : String(row.originalFilename),
    storedFilename: row.storedFilename == null ? null : String(row.storedFilename),
    storageKey: row.storageKey == null ? null : String(row.storageKey),
    mimeType: row.mimeType == null ? null : String(row.mimeType),
    cellartraksInvoiceId: row.cellartraksInvoiceId == null || row.cellartraksInvoiceId === ""
      ? null
      : String(row.cellartraksInvoiceId),
    cellartraksStatus: row.cellartraksStatus == null || row.cellartraksStatus === ""
      ? null
      : String(row.cellartraksStatus),
    cellartraksRouted: row.cellartraksRouted === true || row.cellartraksRouted === "t" || row.cellartraksRouted === "true",
  };
}

async function loadPayable(id: string) {
  await ensureCellartraksBridgeColumns();
  const result = await db.execute(sql`
    SELECT id, vendor_name as "vendorName", document_kind as "documentKind",
           invoice_number as "invoiceNumber", bill_date::text as "billDate", due_date::text as "dueDate",
           amount, qb_vendor_id as "qbVendorId", qb_bill_id as "qbBillId",
           original_filename as "originalFilename", stored_filename as "storedFilename",
           storage_key as "storageKey", mime_type as "mimeType",
           cellartraks_invoice_id as "cellartraksInvoiceId", cellartraks_status as "cellartraksStatus",
           cellartraks_routed as "cellartraksRouted"
    FROM accounting_payables
    WHERE id = ${id}
    LIMIT 1
  `);
  return mapPayable(result.rows[0] as Record<string, unknown> | undefined);
}

export async function sendPayableToCellarTraks(payableId: string) {
  const id = String(payableId || "").trim();
  if (!id) {
    return { ok: false as const, status: 400, error: "Missing: Nashoba Experience payable id." };
  }
  const ctUrl = cellartraksAppUrl();
  const ctKey = cellartraksInboundKey();
  if (!ctUrl || !ctKey) {
    return {
      ok: false as const,
      status: 400,
      error: "Missing: CELLARTRAKS_APP_URL and CELLARTRAKS_INBOUND_KEY.",
    };
  }

  const payable = await loadPayable(id);
  const blocked = sendBlockedReason(payable);
  if (blocked) {
    return { ok: false as const, status: payable ? 400 : 404, error: blocked };
  }

  const content = await loadPayableBytes(payable!.storedFilename, payable!.storageKey);
  if (!content) {
    return { ok: false as const, status: 404, error: missingPayableFile };
  }

  const payload = buildNashobaInvoicePayload(payable!, content.toString("base64"));
  const response = await fetch(`${ctUrl}${CELLARTRAKS_INVOICE_INBOUND_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": ctKey,
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = typeof (body as { error?: unknown }).error === "string"
      ? (body as { error: string }).error
      : "CellarTraks rejected the invoice.";
    return { ok: false as const, status: response.status, error };
  }

  const cellartraksInvoiceId = cellartraksInvoiceIdFromResponse(body) || payable!.cellartraksInvoiceId;
  await db.execute(sql`
    UPDATE accounting_payables
    SET cellartraks_invoice_id = COALESCE(${cellartraksInvoiceId}, cellartraks_invoice_id),
        cellartraks_routed = true,
        cellartraks_status = CASE
          WHEN cellartraks_status = 'posted' THEN cellartraks_status
          ELSE 'sent'
        END
    WHERE id = ${payable!.id}
  `);

  return {
    ok: true as const,
    payableId: payable!.id,
    cellartraksInvoiceId,
    cellartraks: body,
  };
}

export async function maybeRoutePayableToCellarTraks(payableId: string) {
  const id = String(payableId || "").trim();
  if (!id) return { ok: false as const, skipped: true as const, error: "Missing: Nashoba Experience payable id." };

  const payable = await loadPayable(id);
  if (!payable) return { ok: false as const, skipped: true as const, error: "Document not found." };
  if (payable.documentKind === "statement") {
    return { ok: true as const, skipped: true as const, reason: "Statements stay in Nashoba Experience." };
  }
  if (payable.qbBillId || payableIsRoutedToCellarTraks(payable) || !payable.qbVendorId) {
    return { ok: true as const, skipped: true as const };
  }

  const listed = await listCellarTraksProductionVendors();
  if (!listed.ok) {
    console.error("[CellarTraks bridge] Could not read production vendors before routing:", listed.error);
    return { ok: false as const, skipped: true as const, error: listed.error };
  }
  if (!shouldAutoRoutePayable(payable, listed.vendors)) {
    return { ok: true as const, skipped: true as const };
  }

  const sent = await sendPayableToCellarTraks(id);
  if (!sent.ok) {
    console.error("[CellarTraks bridge] Flagged vendor invoice stayed on Bill Pay:", sent.error);
  }
  return sent;
}

export async function cellarTraksQuickBooksBlock(payableId: string) {
  const payable = await loadPayable(payableId);
  if (!payable) return null;
  let vendors: ProductionVendorFlag[] = [];
  if (!payableIsRoutedToCellarTraks(payable) && payable.qbVendorId) {
    const listed = await listCellarTraksProductionVendors();
    if (listed.ok) vendors = listed.vendors;
  }
  return quickBooksPostBlockedReason(payable, vendors);
}

function cellartraksConfig() {
  const ctUrl = cellartraksAppUrl();
  const ctKey = cellartraksInboundKey();
  if (!ctUrl || !ctKey) {
    return {
      ok: false as const,
      status: 400,
      error: "Missing: CELLARTRAKS_APP_URL and CELLARTRAKS_INBOUND_KEY.",
    };
  }
  return { ok: true as const, ctUrl, ctKey };
}

function cellartraksError(body: unknown, fallback: string) {
  if (body && typeof body === "object") {
    const row = body as { error?: unknown; message?: unknown };
    if (typeof row.error === "string" && row.error.trim()) return row.error;
    if (typeof row.message === "string" && row.message.trim()) return row.message;
  }
  return fallback;
}

async function lookupQbVendorName(qbVendorId: string) {
  try {
    const result = await db.execute(sql`
      SELECT display_name as "displayName"
      FROM accounting_qb_vendors
      WHERE qb_id = ${qbVendorId}
      LIMIT 1
    `);
    const name = (result.rows[0] as { displayName?: string } | undefined)?.displayName;
    return name ? String(name) : null;
  } catch {
    return null;
  }
}

export async function listCellarTraksProductionVendors() {
  const config = cellartraksConfig();
  if (!config.ok) return config;

  const response = await fetch(`${config.ctUrl}${CELLARTRAKS_PRODUCTION_VENDORS_PATH}`, {
    method: "GET",
    headers: { "x-admin-key": config.ctKey },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false as const,
      status: response.status,
      error: cellartraksError(body, "CellarTraks could not list production vendors."),
    };
  }
  return { ok: true as const, vendors: parseProductionVendorsResponse(body) };
}

export async function setCellarTraksProductionVendor(body: unknown, vendorName?: string | null) {
  const parsed = parseProductionVendorWrite(body);
  if (!parsed.ok) return parsed;

  const storedName = vendorName || parsed.value.vendorName || (await lookupQbVendorName(parsed.value.qbVendorId));
  const blocked = usFoodsProductionBlocked(parsed.value.qbVendorId, storedName, parsed.value.production);
  if (blocked) {
    return { ok: false as const, status: 400, error: blocked };
  }

  const config = cellartraksConfig();
  if (!config.ok) return config;

  const payload: { qbVendorId: string; production: boolean; vendorName?: string } = {
    qbVendorId: parsed.value.qbVendorId,
    production: parsed.value.production,
  };
  if (storedName) payload.vendorName = storedName;

  const response = await fetch(`${config.ctUrl}${CELLARTRAKS_PRODUCTION_VENDORS_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": config.ctKey,
    },
    body: JSON.stringify(payload),
  });
  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false as const,
      status: response.status,
      error: cellartraksError(responseBody, "CellarTraks could not update the production vendor."),
    };
  }

  const vendor =
    parseProductionVendorWriteResponse(responseBody) ||
    ({
      qbVendorId: parsed.value.qbVendorId,
      name: storedName,
      status: parsed.value.production ? "production" : "ignored",
      production: parsed.value.production,
    } satisfies ProductionVendorFlag);

  return { ok: true as const, vendor };
}

export async function applyPostedWrite(body: unknown, pathPayableId?: string) {
  const parsed = parsePostedWrite(body, pathPayableId);
  if (!parsed.ok) return parsed;

  const existing = await loadPayable(parsed.value.payableId);
  const decision = decidePostedUpdate(existing, parsed.value);
  if (decision.kind === "missing") {
    return { ok: false as const, status: 404, error: "Payable not found." };
  }
  if (decision.kind === "conflict") {
    return { ok: false as const, status: 409, error: decision.error };
  }

  const updated = await db.execute(sql`
    UPDATE accounting_payables
    SET qb_bill_id = ${decision.qbBillId},
        cellartraks_invoice_id = COALESCE(${decision.cellartraksInvoiceId}, cellartraks_invoice_id),
        cellartraks_routed = true,
        cellartraks_status = 'posted',
        document_kind = CASE WHEN document_kind = 'unreviewed' THEN 'invoice' ELSE document_kind END,
        post_note = ${decision.postNote}
    WHERE id = ${decision.payableId}
    RETURNING id, qb_bill_id as "qbBillId", cellartraks_invoice_id as "cellartraksInvoiceId",
              cellartraks_status as "cellartraksStatus"
  `);
  const payable = updated.rows[0] as
    | { id: string; qbBillId: string | null; cellartraksInvoiceId: string | null; cellartraksStatus: string | null }
    | undefined;
  if (!payable) {
    return { ok: false as const, status: 404, error: "Payable not found." };
  }
  return { ok: true as const, payable };
}

function requireInboundKey(req: Request, res: Response, next: NextFunction) {
  const expected = nashobaExperienceInboundKey();
  if (!expected) {
    res.status(503).json({ error: "Missing: NASHOBA_EXPERIENCE_INBOUND_KEY." });
    return;
  }
  if (!keysMatch(readInboundKey(req.headers as Record<string, unknown>), expected)) {
    res.status(401).json({ error: "Invalid inbound key." });
    return;
  }
  next();
}

export function createCellartraksBridgeRouter() {
  const router = Router();
  router.use(requireInboundKey);

  router.get("/payables/:id", async (req, res) => {
    try {
      const payable = await loadPayable(req.params.id);
      if (!payable) return res.status(404).json({ error: "Payable not found." });
      res.json({
        payableId: payable.id,
        nashobaPayableId: payable.id,
        vendorName: payable.vendorName,
        documentKind: payable.documentKind,
        invoiceNumber: payable.invoiceNumber,
        billDate: payable.billDate,
        dueDate: payable.dueDate,
        amount: payable.amount,
        qbVendorId: payable.qbVendorId,
        qbBillId: payable.qbBillId,
        originalFilename: payable.originalFilename,
        mimeType: payable.mimeType,
        cellartraksInvoiceId: payable.cellartraksInvoiceId,
        cellartraksStatus: payable.cellartraksStatus,
      });
    } catch (error) {
      console.error("[CellarTraks bridge] Error reading payable:", error);
      res.status(500).json({ error: "The payable could not be read." });
    }
  });

  router.get("/payables/:id/file", async (req, res) => {
    try {
      const payable = await loadPayable(req.params.id);
      if (!payable) return res.status(404).json({ error: "Payable not found." });
      const content = await loadPayableBytes(payable.storedFilename, payable.storageKey);
      if (!content) return res.status(404).json({ error: missingPayableFile });
      const downloadName = (payable.originalFilename || "invoice").replace(/[^\w.\- ()]/g, "_");
      res.setHeader("Content-Type", payable.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${downloadName}"`);
      res.send(content);
    } catch (error) {
      console.error("[CellarTraks bridge] Error reading payable file:", error);
      res.status(500).json({ error: "The invoice file could not be read." });
    }
  });

  router.post("/payables/posted", async (req, res) => {
    try {
      const result = await applyPostedWrite(req.body);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ ok: true, payableId: result.payable.id, payable: result.payable });
    } catch (error) {
      console.error("[CellarTraks bridge] Error writing posted result:", error);
      res.status(500).json({ error: "The posted result could not be saved." });
    }
  });

  router.post("/payables/:id/posted", async (req, res) => {
    try {
      const result = await applyPostedWrite(req.body, req.params.id);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ ok: true, payableId: result.payable.id, payable: result.payable });
    } catch (error) {
      console.error("[CellarTraks bridge] Error writing posted result:", error);
      res.status(500).json({ error: "The posted result could not be saved." });
    }
  });

  return router;
}

const router = createCellartraksBridgeRouter();
export default router;
