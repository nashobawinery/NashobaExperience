import fs from "fs";
import { createRequire } from "module";
import { parseInvoiceHistory } from "../server/us-foods-sync";
import { pool } from "../server/db";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as { read: (data: Buffer, options: { type: "buffer" }) => { SheetNames: string[]; Sheets: Record<string, unknown> }; utils: { sheet_to_json: (sheet: unknown, options: { header: 1; raw: boolean; defval: string }) => unknown[][] } };
const buffer = fs.readFileSync("C:/Users/email/Downloads/All Invoices 20261227 08021031.xlsx");
const workbook = XLSX.read(buffer, { type: "buffer" });
const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: false, defval: "" });
const hits = rows.filter((row) => row.some((cell) => String(cell).includes("813580") || String(cell).includes("813579")));
const parsed = parseInvoiceHistory(buffer).filter((row) => row.doc.includes("81358"));
console.log(JSON.stringify({ header: rows[0], hits, parsed }, null, 2));
await pool.end();
