import assert from "node:assert/strict";
import fs from "fs";
import test from "node:test";
import { DEFAULT_GENERAL_LEDGER, buildLedgerBooks, excelSerialDate, ledgerKind, loadGeneralLedger } from "./general-ledger";

test("an Excel date serial becomes the calendar day", () => {
  assert.equal(excelSerialDate(41640), "2014-01-01");
  assert.equal(excelSerialDate(43190), "2018-03-31");
});

test("Compeat account numbers separate sales from costs", () => {
  assert.equal(ledgerKind("30500-10", "Wine & Spirits Income"), "income");
  assert.equal(ledgerKind("40500-55", "Food Purchases - Restaurant"), "cogs");
  assert.equal(ledgerKind("42002-10", "Wages - Winery Production"), "labor");
  assert.equal(ledgerKind("67000-00", "Administration Payroll"), "labor");
  assert.equal(ledgerKind("58500-10", "Deprec Exp-Winery Equipment"), "expense");
  assert.equal(ledgerKind("10400-00", "AvidiaBank Checking"), "balance");
  assert.equal(ledgerKind("90100-00", "Comp Food"), "statistical");
});

test("ledger activity becomes a profit and loss, and balance sheet accounts stay out", () => {
  const books = buildLedgerBooks([
    ["30500-10", "Wine Income", null, null, null, null, "Beginning Balance:", 0],
    [41640, "DSR", null, "January sales", null, 0, 1000],
    [42004, "DSR", null, "December sales", null, 0, 500],
    ["42002-10", "Wages - Winery Production", null, null, null, null, "Beginning Balance:", 0],
    [41640, "PR", null, "payroll", null, 400, 0],
    ["10400-00", "Checking", null, null, null, null, "Beginning Balance:", 0],
    [41640, "DEP", null, "deposit", null, 1000, 0],
    ["90100-00", "Comp Food", null, null, null, null, "Beginning Balance:", 0],
    [41640, "GJ", null, "comp", null, 25, 0],
  ]);
  const year = books.years.find((item) => item.year === 2014);
  assert.equal(books.start, "2014-01-01");
  assert.equal(year?.sales, 1500);
  assert.equal(year?.labor, 400);
  assert.equal(year?.net, 1100);
  assert.equal(year?.partial, false);
  assert.equal(year?.months[0]?.sales, 1000);
  assert.equal(year?.months[11]?.sales, 500);
  assert.equal(year?.lines.some((line) => line.name.startsWith("10400")), false);
  assert.equal(year?.lines.some((line) => line.name.startsWith("90100")), false);
});

test("the Compeat general ledger on this computer builds 2014 through early 2018", { skip: fs.existsSync(DEFAULT_GENERAL_LEDGER) ? false : "Compeat general ledger is not on this computer" }, () => {
  const ledger = loadGeneralLedger(DEFAULT_GENERAL_LEDGER);
  const year = (value: number) => ledger.years.find((item) => item.year === value);
  assert.equal(ledger.end, "2018-04-01");
  assert.equal(Math.round(year(2014)?.net || 0), -1315);
  assert.equal(Math.round(year(2016)?.net || 0), 251753);
  assert.equal(Math.round(year(2017)?.sales || 0), 3977899);
  assert.equal(Math.round(year(2017)?.net || 0), 446964);
  assert.equal(year(2017)?.partial, false);
  assert.equal(year(2018)?.partial, true);
  assert.equal(Math.round(year(2018)?.months.find((month) => month.month === 1)?.sales || 0), 86662);
});
