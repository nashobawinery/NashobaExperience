import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import {
  buildNashobaInvoicePayload,
  cellartraksInvoiceIdFromResponse,
  decidePostedUpdate,
  isProductionVendor,
  isUsFoodsVendor,
  keysMatch,
  parsePostedWrite,
  parseProductionVendorWrite,
  parseProductionVendorsResponse,
  payableHeldByCellarTraks,
  payableIsRoutedToCellarTraks,
  quickBooksPostBlockedReason,
  readInboundKey,
  sendBlockedReason,
  shouldAutoRoutePayable,
  usFoodsProductionBlocked,
  type BridgePayable,
  type ProductionVendorFlag,
} from "./cellartraks-bridge-core";

process.env.DATABASE_URL ||= "postgres://bridge-test:bridge-test@127.0.0.1:5432/bridge_test";
process.env.NASHOBA_EXPERIENCE_INBOUND_KEY = "ne-inbound-test-key";

const payable: BridgePayable = {
  id: "pay-1",
  vendorName: "Packaging Co",
  documentKind: "invoice",
  invoiceNumber: "INV-9",
  billDate: "2026-12-15",
  dueDate: "2027-01-14",
  amount: "125.50",
  qbVendorId: "88",
  qbBillId: null,
  originalFilename: "invoice.pdf",
  storedFilename: "stored.pdf",
  storageKey: "payables/stored.pdf",
  mimeType: "application/pdf",
  cellartraksInvoiceId: null,
  cellartraksStatus: null,
  cellartraksRouted: false,
};

const productionVendors: ProductionVendorFlag[] = [
  { qbVendorId: "88", name: "Packaging Co", status: "production", production: true },
];

test("inbound keys match only the configured secret", () => {
  assert.equal(keysMatch("secret-key", "secret-key"), true);
  assert.equal(keysMatch("secret-key", "other-key"), false);
  assert.equal(keysMatch("", "secret-key"), false);
});

test("the inbound key can arrive as x-inbound-key, x-admin-key, or a bearer token", () => {
  assert.equal(readInboundKey({ "x-inbound-key": "one" }), "one");
  assert.equal(readInboundKey({ "x-admin-key": "two" }), "two");
  assert.equal(readInboundKey({ authorization: "Bearer three" }), "three");
});

test("a posted write requires the Nashoba Experience payable id", () => {
  const missing = parsePostedWrite({ qbBillId: "46496" });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error, /payable id/);
});

test("a posted write keeps the same payable id from the path and body", () => {
  const parsed = parsePostedWrite(
    { payableId: "pay-1", qbBillId: "46496", cellartraksInvoiceId: "ct-9" },
    "pay-1",
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.payableId, "pay-1");
    assert.equal(parsed.value.qbBillId, "46496");
  }
});

test("a retry updates the same payable and does not invent a second invoice", () => {
  const first = decidePostedUpdate(payable, {
    payableId: "pay-1",
    qbBillId: "46496",
    cellartraksInvoiceId: "ct-9",
    postNote: "Posted from CellarTraks.",
  });
  assert.equal(first.kind, "update");

  const retry = decidePostedUpdate(
    { ...payable, qbBillId: "46496", cellartraksInvoiceId: "ct-9" },
    {
      payableId: "pay-1",
      qbBillId: "46496",
      cellartraksInvoiceId: "ct-9",
      postNote: "Posted from CellarTraks.",
    },
  );
  assert.equal(retry.kind, "update");
  if (retry.kind === "update") assert.equal(retry.payableId, "pay-1");
});

test("an unknown payable id is not created", () => {
  const decision = decidePostedUpdate(null, {
    payableId: "missing",
    qbBillId: "46496",
    cellartraksInvoiceId: "ct-9",
    postNote: "Posted from CellarTraks.",
  });
  assert.equal(decision.kind, "missing");
});

test("a posted write cannot replace a different QuickBooks bill", () => {
  const decision = decidePostedUpdate(
    { ...payable, qbBillId: "111" },
    {
      payableId: "pay-1",
      qbBillId: "222",
      cellartraksInvoiceId: "ct-9",
      postNote: "Posted from CellarTraks.",
    },
  );
  assert.equal(decision.kind, "conflict");
});

test("the outbound invoice payload carries the Nashoba Experience payable id", () => {
  const payload = buildNashobaInvoicePayload(payable, "ZmlsZQ==");
  assert.equal(payload.nashobaPayableId, "pay-1");
  assert.equal(payload.source, "nashoba_experience");
  assert.equal(payload.fileBase64, "ZmlsZQ==");
  assert.equal(payload.amount, 125.5);
});

test("CellarTraks invoice ids are read from the inbound response", () => {
  assert.equal(cellartraksInvoiceIdFromResponse({ id: "ct-9" }), "ct-9");
  assert.equal(cellartraksInvoiceIdFromResponse({ cellartraksInvoiceId: "ct-8" }), "ct-8");
});

test("statements and already posted invoices stay off the CellarTraks send", () => {
  assert.equal(sendBlockedReason({ ...payable, documentKind: "statement" }), "Statements stay in Nashoba Experience.");
  assert.equal(sendBlockedReason({ ...payable, qbBillId: "46496" }), "This invoice is already in QuickBooks.");
  assert.equal(sendBlockedReason(payable), null);
});

test("a flagged vendor invoice is sent after the vendor is known", () => {
  assert.equal(shouldAutoRoutePayable(payable, productionVendors), true);
  assert.equal(shouldAutoRoutePayable({ ...payable, documentKind: "statement" }, productionVendors), false);
  assert.equal(shouldAutoRoutePayable({ ...payable, qbVendorId: null }, productionVendors), false);
  assert.equal(shouldAutoRoutePayable({ ...payable, cellartraksRouted: true }, productionVendors), false);
});

test("US Foods stays off automatic routing and can still be sent one invoice at a time", () => {
  const usFoods = { ...payable, vendorName: "US Foods", qbVendorId: "614" };
  assert.equal(shouldAutoRoutePayable(usFoods, productionVendors), false);
  assert.equal(sendBlockedReason(usFoods), null);
});

test("a routed invoice is held by CellarTraks and is not posted from Nashoba Experience", () => {
  const routed = { ...payable, cellartraksRouted: true, cellartraksStatus: "sent", cellartraksInvoiceId: "ct-9" };
  assert.equal(payableIsRoutedToCellarTraks(routed), true);
  assert.equal(payableHeldByCellarTraks(routed), true);
  assert.match(quickBooksPostBlockedReason(routed) || "", /CellarTraks/);
  assert.match(quickBooksPostBlockedReason(payable, productionVendors) || "", /CellarTraks/);
  assert.equal(quickBooksPostBlockedReason({ ...payable, vendorName: "US Foods", qbVendorId: "614" }, productionVendors), null);
});

async function withBridgeServer(run: (baseUrl: string) => Promise<void>) {
  const { createCellartraksBridgeRouter } = await import("./cellartraks-bridge");
  const app = express();
  app.use(express.json());
  app.use("/api/cellartraks-bridge", createCellartraksBridgeRouter());
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("the inbound posted route rejects a missing or wrong key", async () => {
  await withBridgeServer(async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/api/cellartraks-bridge/payables/posted`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payableId: "pay-1", qbBillId: "46496" }),
    });
    assert.equal(missing.status, 401);

    const wrong = await fetch(`${baseUrl}/api/cellartraks-bridge/payables/posted`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-inbound-key": "wrong-key" },
      body: JSON.stringify({ payableId: "pay-1", qbBillId: "46496" }),
    });
    assert.equal(wrong.status, 401);
  });
});

test("the inbound posted route requires the Nashoba Experience payable id", async () => {
  await withBridgeServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/cellartraks-bridge/payables/posted`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-inbound-key": "ne-inbound-test-key" },
      body: JSON.stringify({ qbBillId: "46496" }),
    });
    const body = await response.json() as { error?: string };
    assert.equal(response.status, 400);
    assert.match(body.error || "", /payable id/);
  });
});

test("production vendors are read by QuickBooks vendor id", () => {
  const vendors = parseProductionVendorsResponse({
    vendors: [
      { qbVendorId: "88", name: "Packaging Co", status: "production", production: true },
      { qbVendorId: "614", name: "US Foods", status: "ignored", production: false },
    ],
  });
  assert.equal(vendors.length, 1);
  assert.equal(vendors[0]?.name, "Packaging Co");
  assert.equal(isProductionVendor(vendors, "88"), true);
  assert.equal(isProductionVendor(vendors, "614"), false);
  assert.equal(isUsFoodsVendor("614", "US Foods"), true);
});

test("US Foods cannot be marked as a CellarTraks production vendor", () => {
  assert.equal(usFoodsProductionBlocked("614", "US Foods", true), "US Foods stays on Bill Pay and is not sent to CellarTraks.");
  assert.equal(usFoodsProductionBlocked("88", "Packaging Co", true), null);
  const parsed = parseProductionVendorWrite({ qbVendorId: "88", production: true });
  assert.equal(parsed.ok, true);
});

async function withMockCellarTraks(
  handler: (req: { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: unknown }) => { status: number; body: unknown },
  run: (baseUrl: string) => Promise<void>,
) {
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    const result = handler({
      method: req.method || "GET",
      url: req.url || "/",
      headers: req.headers,
      body: raw ? JSON.parse(raw) : null,
    });
    res.statusCode = result.status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(result.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const previousUrl = process.env.CELLARTRAKS_APP_URL;
  const previousKey = process.env.CELLARTRAKS_INBOUND_KEY;
  process.env.CELLARTRAKS_APP_URL = `http://127.0.0.1:${port}`;
  process.env.CELLARTRAKS_INBOUND_KEY = "ct-inbound-test-key";
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    process.env.CELLARTRAKS_APP_URL = previousUrl;
    process.env.CELLARTRAKS_INBOUND_KEY = previousKey;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("Bill Pay reads production vendors from CellarTraks with the inbound key", async () => {
  await withMockCellarTraks((req) => {
    assert.equal(req.method, "GET");
    assert.equal(req.url, "/api/inbound/production-vendors");
    assert.equal(req.headers["x-admin-key"], "ct-inbound-test-key");
    return {
      status: 200,
      body: {
        vendors: [
          { qbVendorId: "88", name: "Packaging Co", status: "production", production: true },
        ],
      },
    };
  }, async () => {
    const { listCellarTraksProductionVendors } = await import("./cellartraks-bridge");
    const result = await listCellarTraksProductionVendors();
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.vendors[0]?.name, "Packaging Co");
      assert.equal(isProductionVendor(result.vendors, "88"), true);
      assert.equal(isProductionVendor(result.vendors, "614"), false);
    }
  });
});

test("marking a vendor updates CellarTraks and US Foods stays unmarked", async () => {
  const writes: unknown[] = [];
  await withMockCellarTraks((req) => {
    assert.equal(req.headers["x-admin-key"], "ct-inbound-test-key");
    if (req.method === "POST") {
      writes.push(req.body);
      const body = req.body as { qbVendorId: string; production: boolean; vendorName?: string };
      return {
        status: 200,
        body: {
          vendor: {
            qbVendorId: body.qbVendorId,
            name: body.vendorName || body.qbVendorId,
            status: body.production ? "production" : "ignored",
            production: body.production,
          },
        },
      };
    }
    return { status: 405, body: { error: "unexpected" } };
  }, async () => {
    const { setCellarTraksProductionVendor } = await import("./cellartraks-bridge");
    const marked = await setCellarTraksProductionVendor({ qbVendorId: "88", production: true }, "Packaging Co");
    assert.equal(marked.ok, true);
    if (marked.ok) {
      assert.equal(marked.vendor.production, true);
      assert.equal(marked.vendor.name, "Packaging Co");
    }

    const blocked = await setCellarTraksProductionVendor({ qbVendorId: "614", production: true }, "US Foods");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.error, /US Foods/);
    assert.deepEqual(writes, [{ qbVendorId: "88", production: true, vendorName: "Packaging Co" }]);
  });
});

after(async () => {
  const { pool } = await import("./db");
  await pool.end();
});
