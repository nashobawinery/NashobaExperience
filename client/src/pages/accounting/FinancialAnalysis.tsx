import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

type Line = { name: string; amount: number | null; kind: "section" | "line" | "total" | "net" };
type Mix = { name: string; amount: number };
type Rollup = {
  sales: number | null;
  costOfSales: number | null;
  grossProfit: number | null;
  labor: number | null;
  depreciation: number | null;
  section179: number | null;
  net: number | null;
  mix: Mix[];
  lines: Line[];
};
type HistoricalYear = {
  year: number;
  sales: number | null;
  net: number | null;
  projectedMonths: number[];
  statementMonths: number[];
  statement: Rollup | null;
};
type LedgerYear = {
  year: number;
  partial: boolean;
  end: string;
  sales: number;
  costOfSales: number;
  grossProfit: number;
  labor: number;
  depreciation: number;
  net: number;
  mix: Mix[];
  lines: Line[];
  months: { month: number; sales: number | null; net: number | null }[];
};
type Ledger = { start: string; end: string; years: LedgerYear[] };
type Historical = {
  years: HistoricalYear[];
  months: { year: number; month: number; sales: number | null; net: number | null; projected: boolean }[];
  ledger?: Ledger | null;
  ledgerError?: string | null;
};
type QuickBooksYear = Rollup & {
  year: number;
  end: string;
  partial: boolean;
  months: { month: number; income: number | null; net: number | null }[];
  error?: string;
};
type QuickBooks = { connected: boolean; years: QuickBooksYear[]; message?: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const currentYear = new Date().getFullYear();
const quickBooksYears = Array.from({ length: currentYear - 2020 }, (_, index) => 2021 + index);

function money(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function share(part: number | null, whole: number | null) {
  if (part == null || whole == null || Math.abs(whole) < 1) return null;
  return `${(part / whole * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

function shortDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function toggle(list: number[], year: number, checked: boolean) {
  return checked ? [...list, year].sort((a, b) => a - b) : list.filter((item) => item !== year);
}

function StatementLines({ lines }: { lines: Line[] }) {
  if (!lines.length) return <p className="text-sm text-muted-foreground">This statement has no amounts.</p>;
  return (
    <div className="max-h-[36rem] overflow-auto border rounded-lg">
      <table className="w-full text-sm">
        <tbody>
          {lines.map((line, index) => (
            <tr key={`${line.name}-${index}`} className={cn("border-b last:border-0", line.kind === "section" && "bg-muted/50")}>
              <td className={cn("px-3 py-2", line.kind === "total" || line.kind === "net" ? "font-medium" : line.kind === "section" ? "font-medium" : "pl-6")}>{line.name}</td>
              <td className={cn("px-3 py-2 text-right whitespace-nowrap", line.amount != null && line.amount < 0 && "text-destructive")}>{line.kind === "section" ? "" : money(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function FinancialAnalysis() {
  const historical = useQuery<Historical>({
    queryKey: ["/api/accounting/financial-analysis"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/financial-analysis");
      return response.json();
    },
  });
  const [ledgerYears, setLedgerYears] = useState<number[]>([2016, 2017]);
  const [historyYears, setHistoryYears] = useState<number[]>([2018, 2019, 2020]);
  const [qbYears, setQbYears] = useState<number[]>(quickBooksYears.slice(-3));
  const [book, setBook] = useState("r365:2019");
  const [month, setMonth] = useState("year");
  const quickbooks = useQuery<QuickBooks>({
    queryKey: ["/api/accounting/financial-analysis/quickbooks", qbYears.join(",")],
    enabled: qbYears.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/financial-analysis/quickbooks?years=${qbYears.join(",")}`);
      return response.json();
    },
  });
  const years = historical.data?.years ?? [];
  const ledger = historical.data?.ledger?.years ?? [];
  const selectedLedger = ledger.filter((year) => ledgerYears.includes(year.year));
  const selectedHistory = years.filter((year) => historyYears.includes(year.year));
  const selectedQuickBooks = (quickbooks.data?.years ?? []).filter((year) => qbYears.includes(year.year) && year.sales !== undefined);
  const bookYear = Number(book.split(":")[1]);
  const bookSource = book.split(":")[0];
  const historyBook = years.find((year) => year.year === bookYear);
  const monthNumber = Number(month);
  const monthStatement = useQuery<Rollup & { year: number; month: number }>({
    queryKey: ["/api/accounting/financial-analysis/statement", bookYear, month],
    enabled: bookSource === "r365" && month !== "year" && Number.isInteger(monthNumber),
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/financial-analysis/statement?year=${bookYear}&month=${month}`);
      return response.json();
    },
  });

  const columns = useMemo(() => {
    const ledgerColumns = selectedLedger.map((year) => ({
      key: `g-${year.year}`,
      source: "gl" as const,
      year: year.year,
      title: String(year.year),
      subtitle: year.partial ? `Compeat GL · through ${shortDate(year.end)}` : "Compeat general ledger",
      sales: year.sales,
      net: year.net,
      cost: year.costOfSales,
      gross: year.grossProfit,
      labor: year.labor,
      depreciation: year.depreciation,
      statementNet: null as number | null,
      section179: null as number | null,
      mix: year.mix,
    }));
    const historicalColumns = selectedHistory.map((year) => ({
      year: year.year,
      key: `h-${year.year}`,
      source: "r365" as const,
      title: String(year.year),
      subtitle: year.projectedMonths.length ? "Restaurant 365 · includes projections" : "Restaurant 365",
      sales: year.sales,
      net: year.net,
      cost: year.statement?.costOfSales ?? null,
      gross: year.statement?.grossProfit ?? null,
      labor: year.statement?.labor ?? null,
      depreciation: year.statement?.depreciation ?? null,
      statementNet: year.statement?.net != null && year.net != null && Math.abs((year.statement.net || 0) - year.net) >= 1 ? year.statement.net : null,
      section179: year.statement?.section179 ?? null,
      mix: year.statement?.mix ?? [],
    }));
    const qbColumns = qbYears.map((year) => {
      const loaded = quickbooks.data?.years.find((item) => item.year === year);
      return {
        key: `q-${year}`,
        source: "qb" as const,
        year,
        title: loaded?.partial ? `${year} YTD` : String(year),
        subtitle: loaded?.error ? "QuickBooks could not be read" : quickbooks.isLoading ? "Reading QuickBooks" : loaded?.partial ? "QuickBooks · year to date" : "QuickBooks",
        sales: loaded?.sales ?? null,
        net: loaded?.net ?? null,
        cost: loaded?.costOfSales ?? null,
        gross: loaded?.grossProfit ?? null,
        labor: loaded?.labor ?? null,
        depreciation: loaded?.depreciation ?? null,
        statementNet: null as number | null,
        section179: null as number | null,
        mix: loaded?.mix ?? [],
      };
    });
    const history = [...ledgerColumns, ...historicalColumns];
    return quickbooks.data?.connected === false ? history : [...history, ...qbColumns];
  }, [qbYears, quickbooks.data, quickbooks.isLoading, selectedHistory, selectedLedger]);

  const rows = [
    ["Sales", "sales"],
    ["Cost of sales", "cost"],
    ["Gross profit", "gross"],
    ["Labor", "labor"],
    ["Depreciation", "depreciation"],
    ["Net profit", "net"],
  ] as const;
  const visibleRows = rows.filter(([, key]) => key === "sales" || key === "net" || columns.some((column) => column[key] != null));
  const strongest = [
    ...years.filter((year) => year.year <= 2020 && year.projectedMonths.length === 0 && year.net != null).map((year) => ({ year: year.year, net: year.net || 0, sales: year.sales, source: "Restaurant 365" })),
    ...ledger.filter((year) => !year.partial).map((year) => ({ year: year.year, net: year.net, sales: year.sales, source: "the Compeat general ledger" })),
  ].sort((a, b) => b.net - a.net)[0];
  const bridges = selectedHistory.filter((year) => year.statement?.net != null && year.net != null && Math.abs((year.statement.net || 0) - year.net) >= 1);
  const mixNames = [...new Set(columns.flatMap((column) => column.mix.map((item) => item.name)))];
  const ledgerBook = ledger.find((year) => year.year === bookYear);
  const statementLines = bookSource === "qb"
    ? selectedQuickBooks.find((year) => year.year === bookYear)?.lines ?? []
    : bookSource === "gl"
      ? ledgerBook?.lines ?? []
      : month === "year"
        ? historyBook?.statement?.lines ?? []
        : monthStatement.data?.lines ?? [];
  const statementRollup = bookSource === "qb"
    ? selectedQuickBooks.find((year) => year.year === bookYear)
    : bookSource === "gl"
      ? ledgerBook
      : month === "year"
        ? historyBook?.statement
        : monthStatement.data;

  return (
    <div className="space-y-6" data-testid="financial-analysis">
      <div>
        <h2 className="text-2xl font-semibold">Financial Analysis</h2>
        <p className="text-muted-foreground mt-1 max-w-3xl">
          2014 through early 2018 are built from the Compeat general ledger. Restaurant 365 profit and loss exports cover 2018–2022, set beside QuickBooks accrual years. 2018 and 2019 also have a full-year statement, which includes year-end entries the monthly reports leave out.
        </p>
        {strongest && (
          <p className="mt-3 text-sm">
            {strongest.year} is the strongest year in these books: {money(strongest.net)} net profit on {money(strongest.sales)} of sales, from {strongest.source}.
          </p>
        )}
      </div>

      {historical.isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {historical.error ? <p className="text-sm text-destructive">{historical.error.message}</p> : null}

      {historical.data && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Years</CardTitle>
              <CardDescription>2016 and 2017 are the profitable years built from the general ledger. 2018 and 2019 are the profitable Restaurant 365 years. Later columns are QuickBooks.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {ledger.map((year) => (
                  <label key={`gl-${year.year}`} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={ledgerYears.includes(year.year)}
                      onCheckedChange={(checked) => setLedgerYears((current) => toggle(current, year.year, checked === true))}
                    />
                    GL {year.year}
                    {year.partial && <span className="text-xs text-muted-foreground">through {shortDate(year.end)}</span>}
                  </label>
                ))}
              </div>
              {historical.data?.ledgerError && <p className="text-sm text-destructive">{historical.data.ledgerError}</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {years.map((year) => (
                  <label key={year.year} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={historyYears.includes(year.year)}
                      onCheckedChange={(checked) => setHistoryYears((current) => toggle(current, year.year, checked === true))}
                    />
                    {year.year}
                    {year.projectedMonths.length > 0 && <span className="text-xs text-muted-foreground">projections</span>}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {quickBooksYears.map((year) => (
                  <label key={year} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={qbYears.includes(year)}
                      onCheckedChange={(checked) => setQbYears((current) => toggle(current, year, checked === true))}
                    />
                    QuickBooks {year}
                  </label>
                ))}
              </div>
              {quickbooks.data?.connected === false && <p className="text-sm text-muted-foreground">{quickbooks.data.message}</p>}
              {quickbooks.error && <p className="text-sm text-destructive">{quickbooks.error.message}</p>}
              {(quickbooks.data?.years ?? []).filter((year) => year.error).map((year) => (
                <p key={year.year} className="text-sm text-destructive">{year.year}: {year.error}</p>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Comparison</CardTitle>
              <CardDescription>Sales and net profit for Restaurant 365 are the monthly figures added together. When the full-year statement differs, that net is shown under the monthly net.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-x-auto border rounded-lg">
                <table className="w-full text-sm" data-testid="financial-comparison">
                  <thead>
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium"> </th>
                      {columns.map((column) => (
                        <th key={column.key} className="px-3 py-2 text-right font-medium whitespace-nowrap">
                          <div>{column.title}</div>
                          <div className="text-xs font-normal text-muted-foreground">{column.subtitle}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map(([label, key]) => (
                      <tr key={key} className="border-b last:border-0">
                        <td className="px-3 py-2 font-medium">{label}</td>
                        {columns.map((column) => {
                          const amount = column[key];
                          if (key === "net") {
                            return (
                              <td key={column.key} className="px-3 py-2 text-right whitespace-nowrap">
                                <div className={cn("font-medium", amount != null && amount < 0 && "text-destructive")}>{money(amount)}</div>
                                <div className="text-xs text-muted-foreground">{share(amount, column.sales)}</div>
                                {column.statementNet != null && <div className="text-xs text-muted-foreground">Year statement {money(column.statementNet)}</div>}
                              </td>
                            );
                          }
                          return (
                            <td key={column.key} className="px-3 py-2 text-right whitespace-nowrap">
                              <div>{money(amount)}</div>
                              {key !== "sales" && <div className="text-xs text-muted-foreground">{share(amount, column.sales)}</div>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {bridges.map((year) => (
                <p key={year.year} className="text-sm text-muted-foreground">
                  {year.year} monthly reports net {money(year.net)}. The full-year statement nets {money(year.statement?.net)}.
                  {year.statement?.section179 ? ` Section 179 depreciation on that statement is ${money(year.statement.section179)} and is not in the monthly net.` : year.statement?.depreciation ? ` Depreciation on that statement is ${money(year.statement.depreciation)}.` : ""}
                </p>
              ))}
            </CardContent>
          </Card>

          {mixNames.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Sales mix</CardTitle>
                <CardDescription>Compeat mix is the general-ledger sales accounts. Restaurant 365 mix is from the full-year statement. QuickBooks mix groups income accounts by name.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto border rounded-lg">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-3 py-2 text-left"> </th>
                        {columns.filter((column) => column.mix.length > 0).map((column) => (
                          <th key={column.key} className="px-3 py-2 text-right">{column.title}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {mixNames.map((name) => (
                        <tr key={name} className="border-b last:border-0">
                          <td className="px-3 py-2">{name}</td>
                          {columns.filter((column) => column.mix.length > 0).map((column) => {
                            const amount = column.mix.find((item) => item.name === name)?.amount ?? null;
                            return <td key={column.key} className="px-3 py-2 text-right whitespace-nowrap">{money(amount)} <span className="text-xs text-muted-foreground">{share(amount, column.sales)}</span></td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Month by month</CardTitle>
              <CardDescription>Projected Restaurant 365 months are formulas in the summary workbook, mostly 2022 at 10 percent over 2021. QuickBooks months come from that year’s profit and loss.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {(["sales", "net"] as const).map((field) => (
                <div key={field} className="overflow-x-auto border rounded-lg">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-3 py-2 text-left">{field === "sales" ? "Sales" : "Net profit"}</th>
                        {columns.map((column) => <th key={column.key} className="px-3 py-2 text-right">{column.title}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {MONTHS.map((name, index) => (
                        <tr key={name} className="border-b last:border-0">
                          <td className="px-3 py-2">{name}</td>
                          {columns.map((column) => {
                            const year = column.year;
                            const value = column.source === "gl"
                              ? (() => {
                                const point = ledger.find((item) => item.year === year)?.months.find((item) => item.month === index + 1);
                                return { amount: point?.sales != null || point?.net != null ? (field === "sales" ? point?.sales ?? null : point?.net ?? null) : null, projected: false };
                              })()
                              : column.source === "r365"
                              ? (() => {
                                const point = historical.data?.months.find((item) => item.year === year && item.month === index + 1);
                                return { amount: point?.[field] ?? null, projected: Boolean(point?.projected) };
                              })()
                              : (() => {
                                const point = selectedQuickBooks.find((item) => item.year === year)?.months.find((item) => item.month === index + 1);
                                return { amount: point ? (field === "sales" ? point.income : point.net) : null, projected: false };
                              })();
                            return (
                              <td key={column.key} className={cn("px-3 py-2 text-right whitespace-nowrap", value.projected && "text-muted-foreground")}>
                                {money(value.amount)}
                                {value.projected && <div className="text-xs">Projected</div>}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Statement</CardTitle>
              <CardDescription>
                {statementRollup ? `Sales ${money(statementRollup.sales)} · net ${money(statementRollup.net)}` : "Choose a year to read the lines."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Select value={book} onValueChange={(value) => {
                  setBook(value);
                  const year = years.find((item) => item.year === Number(value.split(":")[1]));
                  setMonth(value.startsWith("r365:") && !year?.statement ? String(year?.statementMonths[0] || "year") : "year");
                }}>
                  <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ledger.map((year) => (
                      <SelectItem key={`gl-${year.year}`} value={`gl:${year.year}`}>Compeat GL {year.year}{year.partial ? ` through ${shortDate(year.end)}` : ""}</SelectItem>
                    ))}
                    {years.filter((year) => year.statement || year.statementMonths.length > 0).map((year) => (
                      <SelectItem key={year.year} value={`r365:${year.year}`}>Restaurant 365 {year.year}</SelectItem>
                    ))}
                    {selectedQuickBooks.map((year) => (
                      <SelectItem key={year.year} value={`qb:${year.year}`}>QuickBooks {year.year}{year.partial ? " YTD" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {bookSource === "r365" && (
                  <Select value={month} onValueChange={setMonth}>
                    <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {historyBook?.statement && <SelectItem value="year">Full year</SelectItem>}
                      {(historyBook?.statementMonths ?? []).map((item) => (
                        <SelectItem key={item} value={String(item)}>{MONTHS[item - 1]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              {month !== "year" && monthStatement.isLoading ? <Skeleton className="h-40 w-full" /> : null}
              {month !== "year" && monthStatement.error ? <p className="text-sm text-destructive">{monthStatement.error.message}</p> : null}
              {bookSource === "r365" && month === "year" && !historyBook?.statement ? (
                <p className="text-sm text-muted-foreground">There is no full-year statement for {bookYear}. Choose a month. May and December 2020 are not in the folder.</p>
              ) : (
                <StatementLines lines={statementLines} />
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
