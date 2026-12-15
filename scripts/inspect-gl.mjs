import XLSX from "xlsx";

const file = "D:/Restaurant 365/General Ledger compeat 2014 to 2018.xlsx";
const wb = XLSX.readFile(file);
console.log("sheets", wb.SheetNames.length);
console.log(wb.SheetNames.slice(0, 40).join("\n"));
const name = wb.SheetNames[0];
const ws = wb.Sheets[name];
const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
console.log("\nFIRST SHEET", name, "rows", rows.length, "ref", ws["!ref"]);
const accounts = [];
for (let i = 0; i < rows.length; i++) {
  const row = rows[i] || [];
  const code = String(row[0] || "");
  if (/^\d{4,6}-\d{2}$/.test(code.trim()) && /beginning balance/i.test(String(row[6] || ""))) {
    accounts.push({ i, code: code.trim(), name: String(row[1] || "").trim(), begin: row[7] });
  }
}
console.log("accounts", accounts.length);
console.log(accounts.slice(0, 30).map((a) => `${a.code} ${a.name} begin ${a.begin}`).join("\n"));
console.log("--- sample by prefix ---");
const prefixes = new Map();
for (const account of accounts) {
  const prefix = account.code.slice(0, 1);
  prefixes.set(prefix, (prefixes.get(prefix) || 0) + 1);
}
console.log([...prefixes.entries()]);
console.log("--- last 15 accounts ---");
console.log(accounts.slice(-15).map((a) => `${a.code} ${a.name} begin ${a.begin}`).join("\n"));
function excelDate(serial) {
  const utc = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
  return utc.toISOString().slice(0, 10);
}
console.log("date check", excelDate(41640), excelDate(43100));
const income = accounts.filter((a) => a.code.startsWith("4"));
console.log("\nINCOME", income.length);
console.log(income.map((a) => `${a.code} ${a.name}`).join("\n"));
console.log("\nEQUITY");
console.log(accounts.filter((a) => a.code.startsWith("3")).map((a) => `${a.code} ${a.name} begin ${a.begin}`).join("\n"));
console.log("\nNINE");
console.log(accounts.filter((a) => a.code.startsWith("9")).map((a) => `${a.code} ${a.name}`).join("\n"));
const yearEnds = [];
let current = null;
for (let i = 0; i < rows.length; i++) {
  const row = rows[i] || [];
  const code = String(row[0] || "").trim();
  if (/^\d{4,6}-\d{2}$/.test(code) && /beginning balance/i.test(String(row[6] || ""))) {
    current = code;
    continue;
  }
  if (typeof row[0] !== "number") continue;
  const day = excelDate(row[0]);
  if (!day.endsWith("-12-31")) continue;
  const ref = String(row[3] || "");
  if (/close|retained|income summary|net income/i.test(ref) || current?.startsWith("3")) {
    yearEnds.push(`${day} ${current} ${ref} dr ${row[5]} cr ${row[6]}`);
  }
}
console.log("\nFIVE AND SIX");
console.log(accounts.filter((a) => /^[56]/.test(a.code)).map((a) => `${a.code} ${a.name}`).join("\n"));
function section(code) {
  const n = Number(code.split("-")[0]);
  if (n >= 90000) return "stat";
  if (n >= 30000 && n < 40000) return "income";
  if (n >= 40000 && n < 42000) return "cogs";
  if (n >= 42000 && n < 43000) return "labor";
  if (n >= 40000 && n < 80000) return "expense";
  return "balance";
}
const totals = {};
let account = null;
let kind = "balance";
for (const row of rows) {
  const code = String(row[0] || "").trim();
  if (/^\d{4,6}-\d{2}$/.test(code) && /beginning balance/i.test(String(row[6] || ""))) {
    account = code;
    kind = section(code);
    continue;
  }
  if (!account || typeof row[0] !== "number") continue;
  const day = excelDate(row[0]);
  const year = day.slice(0, 4);
  const debit = Number(row[5] || 0);
  const credit = Number(row[6] || 0);
  const bucket = totals[year] || (totals[year] = { income: 0, cogs: 0, labor: 0, expense: 0, stat: 0, count: 0 });
  bucket.count += 1;
  if (kind === "income") bucket.income += credit - debit;
  else if (kind === "cogs" || kind === "labor" || kind === "expense" || kind === "stat") bucket[kind] += debit - credit;
}
for (const [year, bucket] of Object.entries(totals).sort()) {
  const net = bucket.income - bucket.cogs - bucket.labor - bucket.expense;
  console.log(year, "tx", bucket.count, "sales", Math.round(bucket.income), "cogs", Math.round(bucket.cogs), "labor", Math.round(bucket.labor), "exp", Math.round(bucket.expense), "stat", Math.round(bucket.stat), "net", Math.round(net));
}
const byAccount = new Map();
let currentCode = "";
let currentName = "";
let maxDay = "";
let minDay = "9999";
const months2018 = {};
for (const row of rows) {
  const code = String(row[0] || "").trim();
  if (/^\d{4,6}-\d{2}$/.test(code) && /beginning balance/i.test(String(row[6] || ""))) {
    currentCode = code;
    currentName = String(row[1] || "").trim();
    continue;
  }
  if (typeof row[0] !== "number" || !currentCode) continue;
  const day = excelDate(row[0]);
  if (day < minDay) minDay = day;
  if (day > maxDay) maxDay = day;
  if (!day.startsWith("2018")) continue;
  const month = day.slice(0, 7);
  const credit = Number(row[6] || 0);
  const debit = Number(row[5] || 0);
  const net = credit - debit;
  const key = currentCode;
  const item = byAccount.get(key) || { name: currentName, net: 0 };
  item.net += net;
  byAccount.set(key, item);
  months2018[month] = (months2018[month] || 0) + (section(currentCode) === "income" ? credit - debit : 0);
}
console.log("span", minDay, maxDay);
console.log("2018 income by month", months2018);
const ranked = [...byAccount.entries()].map(([code, item]) => ({ code, ...item })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
console.log("top 2018 net credit-debit");
console.log(ranked.slice(0, 25).map((item) => `${item.code} ${Math.round(item.net)} ${item.name}`).join("\n"));
