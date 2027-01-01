import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import {
  cellarTraksBridge,
  isUsFoodsVendor,
  listCellarTraksVendorFlags,
  nashobaInboundKeyAccepted,
  sendInvoiceToCellarTraks,
  setCellarTraksVendorFlag,
} from "./cellartraks-bridge";

type PayableSendRow = {
  id: string;
  vendorName: string | null;
  documentKind: string;
  invoiceNumber: string | null;
  billDate: string | null;
  dueDate: string | null;
  amount: string | number | null;
  qbVendorId: string | null;
  qbBillId: string | null;
  cellartraksStatus: string | null;
  storedFilename: string | null;
  storageKey: string | null;
  originalFilename: string | null;
  mimeType: string | null;
};

let flaggedCache: { at: number; ids: Set<string> } | null = null;

export async function ensureCellarTraksPayableColumns() {
  await db.execute(sql`ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_status varchar`);
  await db.execute(sql`ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_invoice_id varchar`);
  await db.execute(sql`ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS cellartraks_note text`);
}

async function flaggedVendorIds() {
  if (flaggedCache && Date.now() - flaggedCache.at < 60_000) return flaggedCache.ids;
  const vendors = await listCellarTraksVendorFlags();
  const ids = new Set(
    vendors
      .filter((vendor) => vendor.sendToCellarTraks && !isUsFoodsVendor(vendor.displayName))
      .map((vendor) => vendor.quickbooksVendorId)
  );
  flaggedCache = { at: Date.now(), ids };
  return ids;
}

export function clearCellarTraksVendorCache() {
  flaggedCache = null;
}

async function loadPayable(id: string) {
  await ensureCellarTraksPayableColumns();
  const result = await db.execute(sql`
    SELECT id, vendor_name as "vendorName", document_kind as "documentKind",
           invoice_number as "invoiceNumber", bill_date as "billDate", due_date as "dueDate",
           amount, qb_vendor_id as "qbVendorId", qb_bill_id as "qbBillId",
           cellartraks_status as "cellartraksStatus",
           stored_filename as "storedFilename", storage_key as "storageKey",
           original_filename as "originalFilename", mime_type as "mimeType"
    FROM accounting_payables WHERE id = ${id}
  `);
  return result.rows[0] as PayableSendRow | undefined;
}

export async function sendPayableToCellarTraks(
  id: string,
  loadBytes: (storedFilename?: string | null, storageKey?: string | null) => Promise<Buffer | null>,
  oneOff: boolean
) {
  const payable = await loadPayable(id);
  if (!payable) throw new Error("Document not found");
  if (payable.qbBillId) throw new Error("This invoice is already in QuickBooks.");
  if (payable.documentKind === "statement") throw new Error("A statement stays in Nashoba Experience.");
  if (payable.cellartraksStatus === "waiting") throw new Error("This invoice is already waiting on CellarTraks.");
  if (!payable.qbVendorId) throw new Error("Choose the vendor before sending this invoice to CellarTraks.");
  if (!oneOff && isUsFoodsVendor(payable.vendorName)) {
    throw new Error("US Foods stays on Nashoba Experience unless this one invoice is sent to CellarTraks.");
  }
  const bytes = await loadBytes(payable.storedFilename, payable.storageKey);
  if (!bytes) throw new Error("The invoice file is missing.");

  try {
    const accepted = await sendInvoiceToCellarTraks({
      nashobaPayableId: payable.id,
      vendorName: payable.vendorName || "Vendor",
      qbVendorId: payable.qbVendorId,
      invoiceNumber: payable.invoiceNumber,
      billDate: payable.billDate ? String(payable.billDate).slice(0, 10) : null,
      dueDate: payable.dueDate ? String(payable.dueDate).slice(0, 10) : null,
      amount: payable.amount == null ? null : Number(payable.amount),
      filename: payable.originalFilename || "invoice.pdf",
      mimeType: payable.mimeType || "application/pdf",
      bytes,
      oneOff,
    });
    await db.execute(sql`
      UPDATE accounting_payables
      SET cellartraks_status = 'waiting',
          cellartraks_invoice_id = ${accepted.id},
          cellartraks_note = 'Waiting for QuickBooks confirmation'
      WHERE id = ${payable.id}
    `);
    return accepted;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "CellarTraks did not accept the invoice.";
    await db.execute(sql`
      UPDATE accounting_payables
      SET cellartraks_status = NULL,
          cellartraks_invoice_id = NULL,
          cellartraks_note = ${reason}
      WHERE id = ${payable.id}
    `);
    throw error;
  }
}

export async function maybeSendPayableToCellarTraks(
  id: string,
  loadBytes: (storedFilename?: string | null, storageKey?: string | null) => Promise<Buffer | null>
) {
  if (!cellarTraksBridge().ready) return null;
  const payable = await loadPayable(id);
  if (!payable || payable.qbBillId || payable.documentKind === "statement") return null;
  if (payable.cellartraksStatus === "waiting") return null;
  if (!payable.qbVendorId || isUsFoodsVendor(payable.vendorName)) return null;
  try {
    const flagged = await flaggedVendorIds();
    if (!flagged.has(payable.qbVendorId)) return null;
    return await sendPayableToCellarTraks(id, loadBytes, false);
  } catch (error) {
    console.error("[Payables] Could not send the invoice to CellarTraks:", error instanceof Error ? error.message : error);
    return null;
  }
}

export function registerCellarTraksPayableRoutes(router: Router, isAdmin: (req: any, res: any, next: any) => void, loadBytes: (storedFilename?: string | null, storageKey?: string | null) => Promise<Buffer | null>) {
  router.get("/cellartraks/vendors", isAdmin, async (_req, res) => {
    try {
      if (!cellarTraksBridge().ready) {
        return res.json({ ready: false, vendors: [] });
      }
      const vendors = await listCellarTraksVendorFlags();
      res.json({ ready: true, vendors });
    } catch (error) {
      res.status(502).json({ message: error instanceof Error ? error.message : "Could not read CellarTraks vendors." });
    }
  });

  router.put("/cellartraks/vendors", isAdmin, async (req, res) => {
    try {
      const vendor = await setCellarTraksVendorFlag({
        quickbooksVendorId: String(req.body?.quickbooksVendorId || ""),
        displayName: String(req.body?.displayName || ""),
        sendToCellarTraks: Boolean(req.body?.sendToCellarTraks),
      });
      clearCellarTraksVendorCache();
      res.json({ vendor });
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "Could not save the vendor flag." });
    }
  });

  router.post("/payables/:id/cellartraks", isAdmin, async (req, res) => {
    try {
      const accepted = await sendPayableToCellarTraks(req.params.id, loadBytes, true);
      res.json({ ok: true, cellartraksInvoiceId: accepted.id });
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "Could not send the invoice to CellarTraks." });
    }
  });
}

export function cellarTraksInboundRouter() {
  const router = Router();

  router.post("/payables/:id/posted", async (req, res) => {
    try {
      if (!nashobaInboundKeyAccepted(req.header("x-admin-key"))) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      await ensureCellarTraksPayableColumns();
      const qbBillId = String(req.body?.qbBillId || "").trim();
      if (!qbBillId) return res.status(400).json({ message: "Missing: QuickBooks bill id." });
      const updated = await db.execute(sql`
        UPDATE accounting_payables
        SET qb_bill_id = ${qbBillId},
            document_kind = 'invoice',
            cellartraks_status = 'posted',
            cellartraks_note = NULL,
            post_note = 'Posted by CellarTraks.'
        WHERE id = ${req.params.id}
        RETURNING id
      `);
      if (!updated.rows[0]) return res.status(404).json({ message: "Document not found" });
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "Could not mark the payable Posted." });
    }
  });

  router.post("/payables/:id/returned", async (req, res) => {
    try {
      if (!nashobaInboundKeyAccepted(req.header("x-admin-key"))) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      await ensureCellarTraksPayableColumns();
      const reason = String(req.body?.reason || "CellarTraks returned this invoice.").slice(0, 500);
      const updated = await db.execute(sql`
        UPDATE accounting_payables
        SET cellartraks_status = NULL,
            cellartraks_invoice_id = NULL,
            cellartraks_note = ${reason}
        WHERE id = ${req.params.id} AND qb_bill_id IS NULL
        RETURNING id
      `);
      if (!updated.rows[0]) return res.status(404).json({ message: "Document not found" });
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ message: error instanceof Error ? error.message : "Could not return the payable." });
    }
  });

  return router;
}
