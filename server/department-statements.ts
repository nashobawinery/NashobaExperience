import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { getQuickBooksReport } from "./quickbooks-routes";
import { requirePlatformRole } from "./platformAuth";

export const DEPARTMENTS = ["Winery", "Brewery", "Distillery", "Orchard", "Food and Beverage"] as const;
const STATEMENT_TYPES = ["Income", "Other Income", "Cost of Goods Sold", "Expense", "Other Expense"];

type Department = (typeof DEPARTMENTS)[number];
type Mode = "direct" | "shared";

export type DepartmentMapping = {
  qbAccountId: string;
  mode: Mode | null;
  department: string | null;
  shares: string[];
};

type ProfitRow = { id?: string; value?: string };
type ProfitNode = { ColData?: ProfitRow[]; Rows?: { Row?: ProfitNode[] | ProfitNode } };

let ready = false;

function messageOf(error: unknown) {
  const message = error instanceof Error ? error.message : "Department statement failed";
  return message.replace(/\s+/g, " ").slice(0, 400);
}

function isDepartment(value: string): value is Department {
  return (DEPARTMENTS as readonly string[]).includes(value);
}

function money(value: number) {
  return Math.round(value * 100) / 100;
}

async function ensureDepartmentTables() {
  if (ready) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_department_accounts (
      qb_account_id varchar PRIMARY KEY,
      mode varchar(10) NOT NULL,
      department varchar(40),
      updated_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_department_shares (
      qb_account_id varchar NOT NULL,
      department varchar(40) NOT NULL,
      PRIMARY KEY (qb_account_id, department)
    )
  `);
  ready = true;
}

export function allocateByRevenue(amount: number, shares: string[], revenue: Map<string, number>) {
  const selected = shares.filter(isDepartment);
  const total = selected.reduce((sum, department) => sum + (revenue.get(department) || 0), 0);
  const amounts: Record<string, number> = {};
  if (!selected.length) {
    amounts.Unassigned = money(amount);
    return { amounts, unallocated: false };
  }
  if (Math.abs(total) < 0.005) {
    amounts.Unallocated = money(amount);
    return { amounts, unallocated: true };
  }
  let used = 0;
  selected.forEach((department, index) => {
    const share = index === selected.length - 1
      ? money(amount - used)
      : money(amount * (revenue.get(department) || 0) / total);
    used = money(used + share);
    amounts[department] = share;
  });
  return { amounts, unallocated: false };
}

function walkProfit(node: ProfitNode | undefined, amounts: Map<string, number>) {
  if (!node) return;
  const columns = node.ColData;
  const accountId = columns?.[0]?.id;
  const raw = columns?.[1]?.value;
  if (accountId && raw != null && raw !== "") {
    const amount = Number(String(raw).replace(/,/g, ""));
    if (Number.isFinite(amount)) amounts.set(accountId, money((amounts.get(accountId) || 0) + amount));
  }
  const nested = node.Rows?.Row;
  const rows = Array.isArray(nested) ? nested : nested ? [nested] : [];
  for (const row of rows) walkProfit(row, amounts);
}

function sectionOf(type: string) {
  if (type === "Income") return "Gross revenue";
  if (type === "Other Income") return "Other income";
  if (type === "Cost of Goods Sold") return "Cost of goods sold";
  return "Expenses";
}

export function registerDepartmentRoutes(router: Router) {
  const isAdmin = requirePlatformRole(["super_admin"]);

  router.get("/departments/accounts", isAdmin, async (_req, res) => {
    try {
      await ensureDepartmentTables();
      const accounts = await db.execute(sql`
        SELECT a.qb_id as "qbAccountId", a.account_number as "accountNumber",
               a.fully_qualified_name as "name", a.account_type as "accountType",
               m.mode, m.department
        FROM accounting_qb_accounts a
        LEFT JOIN accounting_department_accounts m ON m.qb_account_id = a.qb_id
        WHERE a.active = true
          AND a.account_type IN ('Income', 'Other Income', 'Cost of Goods Sold', 'Expense', 'Other Expense')
        ORDER BY a.account_type, a.fully_qualified_name
      `);
      const shares = await db.execute(sql`SELECT qb_account_id as "qbAccountId", department FROM accounting_department_shares`);
      const byAccount = new Map<string, string[]>();
      for (const row of shares.rows as { qbAccountId?: string; department?: string }[]) {
        const id = String(row.qbAccountId || "");
        const list = byAccount.get(id) || [];
        if (row.department) list.push(String(row.department));
        byAccount.set(id, list);
      }
      res.json({
        departments: DEPARTMENTS,
        accounts: (accounts.rows as Record<string, unknown>[]).map((row) => ({
          qbAccountId: String(row.qbAccountId),
          accountNumber: row.accountNumber ? String(row.accountNumber) : "",
          name: String(row.name || ""),
          accountType: String(row.accountType || ""),
          mode: row.mode === "shared" || row.mode === "direct" ? row.mode : null,
          department: row.department ? String(row.department) : null,
          shares: byAccount.get(String(row.qbAccountId)) || [],
        })),
      });
    } catch (error) {
      console.error("[Departments] accounts:", messageOf(error));
      res.status(500).json({ message: "Department accounts could not be read." });
    }
  });

  router.put("/departments/accounts", isAdmin, async (req, res) => {
    try {
      await ensureDepartmentTables();
      const mappings = Array.isArray(req.body?.mappings) ? req.body.mappings as DepartmentMapping[] : null;
      if (!mappings) return res.status(400).json({ message: "Choose a department for each account you want to include." });
      const incomeTypes = new Map<string, string>();
      const known = await db.execute(sql`
        SELECT qb_id as "qbAccountId", account_type as "accountType"
        FROM accounting_qb_accounts
        WHERE active = true
          AND account_type IN ('Income', 'Other Income', 'Cost of Goods Sold', 'Expense', 'Other Expense')
      `);
      for (const row of known.rows as { qbAccountId?: string; accountType?: string }[]) {
        incomeTypes.set(String(row.qbAccountId), String(row.accountType || ""));
      }
      await db.execute(sql`DELETE FROM accounting_department_shares`);
      await db.execute(sql`DELETE FROM accounting_department_accounts`);
      for (const item of mappings) {
        const id = String(item?.qbAccountId || "");
        if (!incomeTypes.has(id)) continue;
        const type = incomeTypes.get(id) || "";
        const income = type === "Income" || type === "Other Income";
        const shares = Array.isArray(item.shares) ? [...new Set(item.shares.map(String).filter(isDepartment))] : [];
        const department = item.department && isDepartment(String(item.department)) ? String(item.department) : null;
        if (!income && shares.length > 0) {
          await db.execute(sql`
            INSERT INTO accounting_department_accounts (qb_account_id, mode, department, updated_at)
            VALUES (${id}, 'shared', NULL, now())
          `);
          for (const share of shares) {
            await db.execute(sql`
              INSERT INTO accounting_department_shares (qb_account_id, department)
              VALUES (${id}, ${share})
            `);
          }
        } else if (department) {
          await db.execute(sql`
            INSERT INTO accounting_department_accounts (qb_account_id, mode, department, updated_at)
            VALUES (${id}, 'direct', ${department}, now())
          `);
        }
      }
      res.json({ saved: true });
    } catch (error) {
      console.error("[Departments] save:", messageOf(error));
      res.status(500).json({ message: "Department flags were not saved." });
    }
  });

  router.get("/departments/statement", isAdmin, async (req, res) => {
    try {
      await ensureDepartmentTables();
      const start = String(req.query.start || "");
      const end = String(req.query.end || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) {
        return res.status(400).json({ message: "Choose a start date and an end date." });
      }
      const report = await getQuickBooksReport("ProfitAndLoss", {
        start_date: start,
        end_date: end,
        accounting_method: "Accrual",
      });
      const totals = new Map<string, number>();
      const top = (report?.Rows?.Row ?? []) as ProfitNode[];
      for (const row of top) walkProfit(row, totals);
      const accounts = await db.execute(sql`
        SELECT a.qb_id as "qbAccountId", a.fully_qualified_name as "name", a.account_type as "accountType",
               m.mode, m.department
        FROM accounting_qb_accounts a
        LEFT JOIN accounting_department_accounts m ON m.qb_account_id = a.qb_id
        WHERE a.active = true
          AND a.account_type IN ('Income', 'Other Income', 'Cost of Goods Sold', 'Expense', 'Other Expense')
      `);
      const shareRows = await db.execute(sql`SELECT qb_account_id as "qbAccountId", department FROM accounting_department_shares`);
      const shares = new Map<string, string[]>();
      for (const row of shareRows.rows as { qbAccountId?: string; department?: string }[]) {
        const id = String(row.qbAccountId || "");
        const list = shares.get(id) || [];
        if (row.department) list.push(String(row.department));
        shares.set(id, list);
      }
      const revenue = new Map<string, number>();
      for (const row of accounts.rows as { qbAccountId?: string; accountType?: string; mode?: string; department?: string }[]) {
        if (row.accountType !== "Income" || row.mode !== "direct" || !row.department) continue;
        const amount = totals.get(String(row.qbAccountId)) || 0;
        revenue.set(String(row.department), money((revenue.get(String(row.department)) || 0) + amount));
      }
      const sections = new Map<string, { name: string; rows: { accountId: string; name: string; amounts: Record<string, number> }[] }>();
      for (const name of ["Gross revenue", "Cost of goods sold", "Other income", "Expenses"]) {
        sections.set(name, { name, rows: [] });
      }
      let unallocated = false;
      for (const row of accounts.rows as { qbAccountId?: string; name?: string; accountType?: string; mode?: string; department?: string }[]) {
        const accountId = String(row.qbAccountId || "");
        const amount = totals.get(accountId);
        if (amount == null || Math.abs(amount) < 0.005) continue;
        const type = String(row.accountType || "");
        if (!STATEMENT_TYPES.includes(type)) continue;
        const income = type === "Income" || type === "Other Income";
        const mode = row.mode === "shared" && !income ? "shared" : row.mode === "direct" ? "direct" : null;
        const allocation = mode === "shared"
          ? allocateByRevenue(amount, shares.get(accountId) || [], revenue)
          : mode === "direct" && row.department
            ? { amounts: { [String(row.department)]: money(amount) }, unallocated: false }
            : { amounts: { Unassigned: money(amount) }, unallocated: false };
        if (allocation.unallocated) unallocated = true;
        sections.get(sectionOf(type))?.rows.push({
          accountId,
          name: String(row.name || accountId),
          amounts: allocation.amounts,
        });
      }
      const columns = [...DEPARTMENTS];
      const used = new Set<string>();
      for (const section of sections.values()) {
        for (const row of section.rows) Object.keys(row.amounts).forEach((key) => used.add(key));
      }
      if (used.has("Unassigned")) columns.push("Unassigned");
      if (used.has("Unallocated")) columns.push("Unallocated");
      const summary = columns.map((department) => {
        const sum = (section: string) => money((sections.get(section)?.rows || []).reduce((total, row) => total + (row.amounts[department] || 0), 0));
        const grossRevenue = sum("Gross revenue");
        const cogs = sum("Cost of goods sold");
        const otherIncome = sum("Other income");
        const expenses = sum("Expenses");
        return {
          department,
          grossRevenue,
          cogs,
          grossProfit: money(grossRevenue - cogs),
          otherIncome,
          expenses,
          net: money(grossRevenue + otherIncome - cogs - expenses),
        };
      });
      res.json({
        start,
        end,
        basis: "Accrual",
        departments: DEPARTMENTS,
        columns,
        revenue: Object.fromEntries(revenue),
        unallocated,
        summary,
        sections: [...sections.values()].map((section) => ({
          ...section,
          rows: section.rows.sort((a, b) => a.name.localeCompare(b.name)),
        })),
      });
    } catch (error) {
      console.error("[Departments] statement:", messageOf(error));
      res.status(500).json({ message: messageOf(error) || "The department statement could not be built." });
    }
  });
}
