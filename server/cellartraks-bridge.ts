export function cellarTraksBridge() {
  const url = (process.env.CELLARTRAKS_APP_URL || "").replace(/\/$/, "");
  const key = process.env.CELLARTRAKS_INBOUND_KEY || process.env.CELLARTRAKS_ADMIN_KEY || "";
  return { url, key, ready: Boolean(url && key) };
}

export function nashobaInboundKeyAccepted(header: string | undefined) {
  const provided = String(header || "");
  const expected = [
    process.env.NASHOBA_EXPERIENCE_INBOUND_KEY,
    process.env.CELLARTRAKS_INBOUND_KEY,
    process.env.CELLARTRAKS_ADMIN_KEY,
  ].filter((value): value is string => Boolean(value && value.trim()));
  return Boolean(provided && expected.some((key) => key === provided));
}

async function cellarTraksFetch(path: string, init: RequestInit) {
  const bridge = cellarTraksBridge();
  if (!bridge.ready) {
    throw new Error("Missing: CELLARTRAKS_APP_URL and CELLARTRAKS_INBOUND_KEY.");
  }
  const response = await fetch(`${bridge.url}${path}`, {
    ...init,
    headers: {
      "x-admin-key": bridge.key,
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || body.message || "CellarTraks rejected the request.");
  }
  return body;
}

export async function listCellarTraksVendorFlags() {
  const body = await cellarTraksFetch("/api/inbound/nashoba/production-vendors", { method: "GET" });
  return (body.vendors || []) as {
    quickbooksVendorId: string;
    displayName: string;
    status: string;
    sendToCellarTraks: boolean;
  }[];
}

export async function setCellarTraksVendorFlag(input: {
  quickbooksVendorId: string;
  displayName: string;
  sendToCellarTraks: boolean;
}) {
  const body = await cellarTraksFetch("/api/inbound/nashoba/production-vendors", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return body.vendor;
}

export async function sendInvoiceToCellarTraks(input: {
  nashobaPayableId: string;
  vendorName: string;
  qbVendorId: string;
  invoiceNumber: string | null;
  billDate: string | null;
  dueDate: string | null;
  amount: number | null;
  filename: string;
  mimeType: string;
  bytes: Buffer;
  oneOff: boolean;
}) {
  const form = new FormData();
  form.append(
    "payload",
    JSON.stringify({
      nashobaPayableId: input.nashobaPayableId,
      vendorName: input.vendorName,
      qbVendorId: input.qbVendorId,
      invoiceNumber: input.invoiceNumber,
      billDate: input.billDate,
      dueDate: input.dueDate,
      amount: input.amount,
      oneOff: input.oneOff,
    })
  );
  form.append("file", new Blob([new Uint8Array(input.bytes)], { type: input.mimeType || "application/pdf" }), input.filename || "invoice.pdf");
  return cellarTraksFetch("/api/inbound/nashoba/invoices", {
    method: "POST",
    body: form,
  }) as Promise<{ id: string; status: string; quickbooksBillId: string | null }>;
}

export function isUsFoodsVendor(name: string | null | undefined) {
  return /\bus\s*foods\b/i.test(String(name || ""));
}
