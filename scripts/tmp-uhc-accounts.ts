import { queryQuickBooks } from "../server/quickbooks-routes";

const names = [
  "Medical, Dental, Eye  Insurance EE",
  "Medical Receivable from Gables",
  "Wages, Salaries and Payroll Exp:Employee Benefits:Group Insurance - Restaurant",
  "Wages, Salaries and Payroll Exp:Employee Benefits:Group Insurance - Winery",
];
for (const name of names) {
  const result = await queryQuickBooks(`SELECT Id, FullyQualifiedName FROM Account WHERE FullyQualifiedName = '${name.replace(/'/g, "\\'")}' MAXRESULTS 1`);
  const row = (result.data?.QueryResponse?.Account ?? [])[0] as { Id?: string; FullyQualifiedName?: string } | undefined;
  console.log(row?.Id || "missing", row?.FullyQualifiedName || name);
}
