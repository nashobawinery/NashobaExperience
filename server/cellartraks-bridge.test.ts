import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import {
  buildNashobaInvoicePayload,
  cellartraksInvoiceIdFromResponse,
  decidePostedUpdate,
  keysMatch,
  parsePostedWrite,
  readInboundKey,
  sendBlockedReason,
  type BridgePayable,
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
};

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

after(async () => {
  const { pool } = await import("./db");
  await pool.end();
});
