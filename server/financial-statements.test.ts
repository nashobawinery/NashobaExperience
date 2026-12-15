import assert from "node:assert/strict";
import fs from "fs";
import test from "node:test";
import { DEFAULT_HISTORICAL_DIR, loadHistoricalBooks, parseComparisonRows, parsePeriodHeader, parseSummarySheet, readQuickBooksMonths, readQuickBooksProfitAndLoss, salesBucket } from "./financial-statements";

test("a comparison header keeps the year on each side", () => {
  const periods = parsePeriodHeader("06/01/2020 - 06/30/2020 vs 06/01/2019 - 06/30/2019");
  assert.equal(periods?.left.year, 2020);
  assert.equal(periods?.left.month, 6);
  assert.equal(periods?.right.year, 2019);
  assert.equal(periods?.right.month, 6);
  const year = parsePeriodHeader("01/01/2018 - 12/31/2018 vs 01/01/2019 - 12/31/2019");
  assert.equal(year?.left.month, null);
  assert.equal(year?.right.year, 2019);
});

test("sales lines land in the operation they belong to", () => {
  assert.equal(salesBucket("Wine Income"), "Wine");
  assert.equal(salesBucket("Wine Tasting Revenue"), "Tasting");
  assert.equal(salesBucket("Sales Distilled Spirits"), "Spirits");
  assert.equal(salesBucket("Sales Malt Operations"), "Brewery");
  assert.equal(salesBucket("Beer Sales"), "Brewery");
  assert.equal(salesBucket("Sales Orchard Operations"), "Orchard");
  assert.equal(salesBucket("J's Restaurant - Wine & Beer Sales"), "Restaurant");
  assert.equal(salesBucket("Other Retail"), "Retail");
  assert.equal(salesBucket("Misc. Sales"), "Other");
});

test("a formula copied forward is a projection, and a typed month is not", () => {
  const rows = [
    [null, 2021, 2022],
    ["July", 100, 100],
    ["August", 200, 220],
  ];
  const formulas = [
    [null, null, null],
    [null, null, "+E2*1"],
    [null, null, null],
  ];
  const points = parseSummarySheet(rows, formulas);
  assert.equal(points.find((point) => point.year === 2022 && point.month === 7)?.projected, true);
  assert.equal(points.find((point) => point.year === 2022 && point.month === 8)?.projected, false);
  assert.equal(points.find((point) => point.year === 2021 && point.month === 7)?.projected, false);
});

test("statement totals use the last total sales and the net profit line", () => {
  const parsed = parseComparisonRows([
    ["Profit & Loss - Custom Date Range"],
    [],
    ["01/01/2018 - 12/31/2018 vs 01/01/2019 - 12/31/2019"],
    [],
    ["Show All: All Locations"],
    [],
    ["", "Actual", null, "Versus"],
    [],
    ["Sales"],
    ["Wine Income", 80, 0.8, 50, 0.5],
    ["Total Sales", 80, 1, 50, 1],
    ["Food Truck Revenue", 20, 0, 10, 0],
    ["Total Sales", 100, 1, 60, 1],
    ["Cost of Sales"],
    ["Raw Material Winery", 30, 0, 20, 0],
    ["Total Cost of Sales", 30, 0, 20, 0],
    ["Net Profit", 70, 0, 40, 0],
  ]);
  assert.equal(parsed?.left.year, 2018);
  assert.equal(parsed?.left.month, null);
  assert.equal(parsed?.left.rollup.sales, 100);
  assert.equal(parsed?.left.rollup.costOfSales, 30);
  assert.equal(parsed?.left.rollup.grossProfit, 70);
  assert.equal(parsed?.left.rollup.net, 70);
  assert.deepEqual(parsed?.left.rollup.mix, [
    { name: "Wine", amount: 80 },
    { name: "Restaurant", amount: 20 },
  ]);
  assert.equal(parsed?.right.rollup.sales, 60);
});

test("a QuickBooks profit and loss keeps income, labor, and net income", () => {
  const statement = readQuickBooksProfitAndLoss({
    Columns: { Column: [{ ColType: "Account" }, { ColType: "Money" }] },
    Rows: {
      Row: [
        {
          group: "Income",
          Header: { ColData: [{ value: "Income" }] },
          Rows: {
            Row: [
              { ColData: [{ value: "Wine Sales", id: "1" }, { value: "1,000.00" }] },
              { ColData: [{ value: "Beer Sales", id: "2" }, { value: "250.00" }] },
            ],
          },
          Summary: { ColData: [{ value: "Total Income" }, { value: "1250.00" }] },
        },
        {
          group: "COGS",
          Header: { ColData: [{ value: "Cost of Goods Sold" }] },
          Rows: { Row: [{ ColData: [{ value: "Wine materials", id: "3" }, { value: "400.00" }] }] },
          Summary: { ColData: [{ value: "Total Cost of Goods Sold" }, { value: "400.00" }] },
        },
        { group: "GrossProfit", Summary: { ColData: [{ value: "Gross Profit" }, { value: "850.00" }] } },
        {
          group: "Expenses",
          Header: { ColData: [{ value: "Expenses" }] },
          Rows: {
            Row: [
              { ColData: [{ value: "Wages", id: "4" }, { value: "300.00" }] },
              { ColData: [{ value: "Rent", id: "5" }, { value: "100.00" }] },
            ],
          },
          Summary: { ColData: [{ value: "Total Expenses" }, { value: "400.00" }] },
        },
        { group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "450.00" }] } },
      ],
    },
  });
  assert.equal(statement.sales, 1250);
  assert.equal(statement.costOfSales, 400);
  assert.equal(statement.grossProfit, 850);
  assert.equal(statement.labor, 300);
  assert.equal(statement.expenses, 400);
  assert.equal(statement.net, 450);
  assert.deepEqual(statement.mix, [
    { name: "Wine", amount: 1000 },
    { name: "Brewery", amount: 250 },
  ]);
  const months = readQuickBooksMonths({
    Columns: {
      Column: [
        { ColType: "Account" },
        { ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2024-01-01" }] },
        { ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2024-02-01" }] },
        { ColType: "Money" },
      ],
    },
    Rows: {
      Row: [{
        Summary: { ColData: [{ value: "Total Income" }, { value: "10" }, { value: "20" }, { value: "30" }] },
        Rows: { Row: [{ Summary: { ColData: [{ value: "Net Income" }, { value: "1" }, { value: "-2" }, { value: "-1" }] } }] },
      }],
    },
  });
  assert.deepEqual(months, [
    { month: 1, income: 10, net: 1 },
    { month: 2, income: 20, net: -2 },
  ]);
});

test("Restaurant 365 files on this computer match the summary workbook", { skip: fs.existsSync(DEFAULT_HISTORICAL_DIR) ? false : "Restaurant 365 folder is not on this computer" }, () => {
  const books = loadHistoricalBooks(DEFAULT_HISTORICAL_DIR);
  const year = (value: number) => books.years.find((item) => item.year === value);
  const y2018 = year(2018);
  const y2019 = year(2019);
  const y2020 = year(2020);
  const y2022 = year(2022);
  assert.equal(y2018?.sales, 3963131);
  assert.equal(y2018?.net, 369779);
  assert.equal(y2018?.projectedMonths.length, 0);
  assert.equal(y2018?.statementMonths.length, 12);
  assert.equal(Math.round(y2018?.statement?.net || 0), 202197);
  assert.ok((y2018?.statement?.mix.find((item) => item.name === "Wine")?.amount || 0) > 2000000);
  assert.equal(y2019?.sales, 4236094);
  assert.equal(y2019?.net, 641987);
  assert.equal(Math.round(y2019?.statement?.net || 0), -21237);
  assert.equal(y2019?.statement?.section179, 356582);
  assert.equal(y2020?.net, -234441);
  assert.equal(y2020?.statement, null);
  assert.equal(y2020?.statementMonths.includes(5), false);
  assert.equal(y2020?.statementMonths.includes(12), false);
  assert.equal(y2020?.statementMonths.includes(10), true);
  assert.deepEqual(y2022?.projectedMonths, [7, 8, 9, 10, 11, 12]);
});
