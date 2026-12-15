import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

type AccountFlag = {
  qbAccountId: string;
  accountNumber: string;
  name: string;
  accountType: string;
  mode: "direct" | "shared" | null;
  department: string | null;
  shares: string[];
};
type StatementRow = { accountId: string; name: string; amounts: Record<string, number> };
type DepartmentStatement = {
  start: string;
  end: string;
  columns: string[];
  unallocated: boolean;
  summary: { department: string; grossRevenue: number; cogs: number; grossProfit: number; otherIncome: number; expenses: number; net: number }[];
  sections: { name: string; rows: StatementRow[] }[];
};

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function money(value: number | null | undefined) {
  if (value == null || Math.abs(value) < 0.005) return "—";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export default function DepartmentStatements() {
  const { toast } = useToast();
  const flags = useQuery<{ departments: string[]; accounts: AccountFlag[] }>({
    queryKey: ["/api/accounting/departments/accounts"],
  });
  const [draft, setDraft] = useState<AccountFlag[]>([]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("Income");
  const [start, setStart] = useState(`${today().slice(0, 4)}-01-01`);
  const [end, setEnd] = useState(today());
  const [statement, setStatement] = useState<DepartmentStatement | null>(null);
  useEffect(() => {
    if (flags.data) setDraft(flags.data.accounts);
  }, [flags.data]);
  const departments = flags.data?.departments ?? [];
  const save = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PUT", "/api/accounting/departments/accounts", {
        mappings: draft.map((account) => ({
          qbAccountId: account.qbAccountId,
          department: account.mode === "direct" ? account.department : null,
          shares: account.mode === "shared" ? account.shares : [],
        })),
      });
      return response.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/accounting/departments/accounts"] });
      toast({ title: "Department flags saved" });
    },
    onError: (error: Error) => toast({ title: "Department flags were not saved", description: error.message, variant: "destructive" }),
  });
  const run = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/departments/statement?start=${start}&end=${end}`);
      return response.json() as Promise<DepartmentStatement>;
    },
    onSuccess: (result) => setStatement(result),
    onError: (error: Error) => toast({ title: "The statement was not built", description: error.message, variant: "destructive" }),
  });
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return draft.filter((account) => account.accountType === type && (!term || `${account.accountNumber} ${account.name}`.toLowerCase().includes(term)));
  }, [draft, search, type]);
  const unflagged = draft.filter((account) => account.mode !== "direct" && account.mode !== "shared").length;
  const types = [...new Set(draft.map((account) => account.accountType))];

  function update(id: string, patch: Partial<AccountFlag>) {
    setDraft((current) => current.map((account) => account.qbAccountId === id ? { ...account, ...patch } : account));
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Department income statements</h2>
        <p className="text-muted-foreground mt-1 max-w-3xl">
          Flag each income and expense account to Winery, Brewery, Distillery, Orchard, or Food and Beverage. A shared expense is split across the departments you check, in proportion to each department’s gross revenue.
        </p>
      </div>
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Account flags</CardTitle>
            <CardDescription>{unflagged} accounts are not flagged yet. Income stays with one department. Only cost and expense accounts can be shared.</CardDescription>
          </div>
          <Button onClick={() => save.mutate()} disabled={save.isPending || draft.length === 0}>{save.isPending ? "Saving" : "Save flags"}</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(types.length ? types : ["Income", "Cost of Goods Sold", "Expense", "Other Income", "Other Expense"]).map((item) => (
                  <SelectItem key={item} value={item}>{item}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find an account" className="max-w-sm" />
          </div>
          {flags.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {flags.error ? <p className="text-sm text-destructive">Accounts could not be read. Sync the chart of accounts from QuickBooks first.</p> : null}
          <div className="max-h-[32rem] overflow-auto border rounded-lg">
            {shown.map((account) => {
              const income = account.accountType === "Income" || account.accountType === "Other Income";
              const choice = account.mode === "shared" ? "shared" : account.department || "unassigned";
              return (
                <div key={account.qbAccountId} className="grid gap-2 border-b px-3 py-2 md:grid-cols-[1fr_16rem]">
                  <div>
                    <p className="text-sm">{account.accountNumber ? `${account.accountNumber} ` : ""}{account.name}</p>
                    <p className="text-xs text-muted-foreground">{account.accountType}</p>
                  </div>
                  <div className="space-y-2">
                    <Select
                      value={choice}
                      onValueChange={(value) => {
                        if (value === "shared") update(account.qbAccountId, { mode: "shared", department: null, shares: account.shares });
                        else if (value === "unassigned") update(account.qbAccountId, { mode: null, department: null, shares: [] });
                        else update(account.qbAccountId, { mode: "direct", department: value, shares: [] });
                      }}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">Not flagged</SelectItem>
                        {departments.map((department) => <SelectItem key={department} value={department}>{department}</SelectItem>)}
                        {!income && <SelectItem value="shared">Shared expense</SelectItem>}
                      </SelectContent>
                    </Select>
                    {account.mode === "shared" && (
                      <div className="flex flex-wrap gap-3">
                        {departments.map((department) => (
                          <label key={department} className="flex items-center gap-1 text-xs">
                            <Checkbox
                              checked={account.shares.includes(department)}
                              onCheckedChange={(checked) => update(account.qbAccountId, {
                                shares: checked === true
                                  ? [...account.shares, department]
                                  : account.shares.filter((item) => item !== department),
                              })}
                            />
                            {department}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Income statement</CardTitle>
          <CardDescription>Accrual totals from QuickBooks for the dates you choose. Shared expenses use the gross revenue flagged to each selected department.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label>Start</Label>
              <Input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>End</Label>
              <Input type="date" value={end} onChange={(event) => setEnd(event.target.value)} />
            </div>
            <Button onClick={() => run.mutate()} disabled={run.isPending}>{run.isPending ? "Building" : "Build statement"}</Button>
          </div>
          {statement?.unallocated && (
            <p className="text-sm text-muted-foreground">A shared expense stayed unallocated because the departments that share it had no gross revenue in this period.</p>
          )}
          {statement && (
            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="px-3 py-2 text-left"> </th>
                    {statement.summary.map((column) => <th key={column.department} className="px-3 py-2 text-right">{column.department}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {([
                    ["Gross revenue", "grossRevenue"],
                    ["Cost of goods sold", "cogs"],
                    ["Gross profit", "grossProfit"],
                    ["Other income", "otherIncome"],
                    ["Expenses", "expenses"],
                    ["Net", "net"],
                  ] as [string, keyof DepartmentStatement["summary"][number]][]).map(([label, key]) => (
                    <tr key={label} className="border-b">
                      <td className="px-3 py-2 font-medium">{label}</td>
                      {statement.summary.map((column) => <td key={column.department} className="px-3 py-2 text-right">{money(Number(column[key]))}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {statement?.sections.map((section) => (
            <div key={section.name}>
              <p className="font-medium mb-2">{section.name}</p>
              {section.rows.length === 0 ? <p className="text-sm text-muted-foreground">No amounts in this period.</p> : (
                <div className="overflow-x-auto border rounded-lg">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-3 py-2 text-left">Account</th>
                        {statement.columns.map((column) => <th key={column} className="px-3 py-2 text-right">{column}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {section.rows.map((row) => (
                        <tr key={row.accountId} className="border-b last:border-0">
                          <td className="px-3 py-2">{row.name}</td>
                          {statement.columns.map((column) => <td key={column} className="px-3 py-2 text-right">{money(row.amounts[column])}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
