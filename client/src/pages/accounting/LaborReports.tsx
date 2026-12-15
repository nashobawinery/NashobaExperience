import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type CheckRow = {
  area: string;
  punches: number;
  linked: number;
  linkedPercent: number | null;
  matchedByTime: number;
  missingWage: number;
  shiftsWithoutPunch: number;
};

type DataCheck = {
  departments: CheckRow[];
  total: CheckRow;
  jsChecks: { mapped: boolean; checks: number; checksWithGuests: number; percent: number | null };
  salariedJobs: { title: string; location: string }[];
  salariedJobCount: number;
  salariedOverrideCount: number;
  adminJobs: { title: string; location: string }[];
};

type DepartmentRow = {
  period: string | null;
  area: string;
  scheduledHours: number;
  actualHours: number;
  differenceHours: number;
  overtimeHours: number;
  laborDollars: number | null;
  laborEstimated: boolean;
  sales: number | null;
  laborPercent: number | null;
  salesPerLaborHour: number | null;
};

type EmployeeRow = {
  employeeGuid: string;
  name: string;
  location: string;
  weekStart: string;
  scheduledHours: number;
  workedHours: number;
  overtimeHours: number;
  shifts: number;
  departments: string;
};

type DinnerRow = {
  date: string;
  covers: number;
  servers: string[];
  backServers: string[];
  hosts: string[];
  coversPerServer: number | null;
  laborDollars: number | null;
  laborEstimated: boolean;
  sales: number | null;
  laborPercent: number | null;
  recommendedServers: number;
  recommendedBackServers: number;
  recommendedHosts: number;
  serverDiff: number;
  backServerDiff: number;
  hostDiff: number;
  highlight: boolean;
};

type DinnerReport = {
  mapped: boolean;
  message: string | null;
  rows: DinnerRow[];
};

type Rules = {
  serverCoverCutoff: number;
  serverCoversEach: number;
  serverMinimum: number;
  backServerThreshold: number;
  backServerLow: number;
  backServerHigh: number;
  hostCount: number;
};

type SortKey = keyof Pick<EmployeeRow, "name" | "location" | "weekStart" | "scheduledHours" | "workedHours" | "overtimeHours" | "shifts" | "departments">;

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function lastFullWeek(): { start: string; end: string } {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  const back = weekday === 0 ? 7 : weekday;
  const end = addDays(today, -back);
  return { start: addDays(end, -6), end };
}

function hours(value: number | null | undefined): string {
  if (value == null) return "—";
  return value.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function money(value: number | null, estimated = false): string {
  if (value == null) return "—";
  const text = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  return estimated ? `${text} estimated` : text;
}

function pct(value: number | null): string {
  if (value == null) return "—";
  return `${(value * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

function signed(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function csvCell(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number | null)[][]) {
  const lines = [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function useLaborQuery<T>(path: string, params: Record<string, string>, enabled: boolean) {
  const search = new URLSearchParams(params).toString();
  return useQuery<T>({
    queryKey: [path, search],
    enabled,
    queryFn: async () => {
      const response = await apiRequest("GET", `${path}?${search}`);
      return response.json();
    },
  });
}

function ReportError({ error }: { error: unknown }) {
  return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "The report could not be read."}</p>;
}

function names(people: string[]): string {
  if (people.length === 0) return "—";
  return `${people.length}: ${people.join(", ")}`;
}

export default function LaborReports() {
  const { toast } = useToast();
  const initial = lastFullWeek();
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [group, setGroup] = useState("range");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "name", dir: "asc" });
  const rangeOk = /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end;
  const params = { start, end };

  const check = useLaborQuery<DataCheck>("/api/accounting/labor/reports/data-check", params, rangeOk);
  const departments = useLaborQuery<{ rows: DepartmentRow[] }>("/api/accounting/labor/reports/departments", { ...params, group }, rangeOk);
  const employees = useLaborQuery<{ rows: EmployeeRow[] }>("/api/accounting/labor/reports/employees", params, rangeOk);
  const dinner = useLaborQuery<DinnerReport>("/api/accounting/labor/reports/dinner", params, rangeOk);
  const rules = useQuery<Rules>({
    queryKey: ["/api/accounting/labor/staffing-rules"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/staffing-rules");
      return response.json();
    },
  });
  const [draft, setDraft] = useState<Rules | null>(null);
  useEffect(() => {
    if (rules.data) setDraft(rules.data);
  }, [rules.data]);
  const saveRules = useMutation({
    mutationFn: async (next: Rules) => {
      const response = await apiRequest("PUT", "/api/accounting/labor/staffing-rules", next);
      return response.json() as Promise<Rules>;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(["/api/accounting/labor/staffing-rules"], saved);
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/reports/dinner"] });
      toast({ title: "Staffing rules saved" });
    },
    onError: (error: Error) => toast({ title: "The staffing rules were not saved", description: error.message, variant: "destructive" }),
  });

  const sortedEmployees = useMemo(() => {
    const rows = [...(employees.data?.rows || [])];
    rows.sort((a, b) => {
      const left = a[sort.key];
      const right = b[sort.key];
      const compared = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
      return sort.dir === "asc" ? compared : -compared;
    });
    return rows;
  }, [employees.data?.rows, sort]);

  const toggleSort = (key: SortKey) => {
    setSort((current) => current.key === key ? { key, dir: current.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" });
  };

  const fileDates = `${start}-to-${end}`;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Date range</CardTitle>
          <CardDescription>Reports use stored labor rows for these dates. The default is the last finished Monday–Sunday week.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Start</span>
            <Input type="date" value={start} onChange={(event) => setStart(event.target.value)} data-testid="input-labor-start" />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">End</span>
            <Input type="date" value={end} onChange={(event) => setEnd(event.target.value)} data-testid="input-labor-end" />
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Data check</CardTitle>
            <CardDescription>
              Punch links and missing wages are for this range. Salaried pay of $1,000 or more is treated as a yearly salary and divided by 2,080. Smaller amounts on a salaried job are already hourly. Those labor dollars are marked estimated.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!check.data}
            onClick={() => {
              if (!check.data) return;
              downloadCsv(`labor-data-check-${fileDates}.csv`, ["Department", "Punches", "Linked", "Linked %", "Matched by time", "Shifts with no punch", "No wage"], [
                ...check.data.departments.map((row) => [row.area, row.punches, row.linked, pct(row.linkedPercent), row.matchedByTime, row.shiftsWithoutPunch, row.missingWage]),
                ["All", check.data.total.punches, check.data.total.linked, pct(check.data.total.linkedPercent), check.data.total.matchedByTime, check.data.total.shiftsWithoutPunch, check.data.total.missingWage],
              ]);
            }}
          >
            CSV
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {!rangeOk ? <p className="text-sm text-muted-foreground">Choose a start date on or before the end date.</p> : null}
          {check.isLoading ? <Skeleton className="h-32 w-full" /> : null}
          {check.error ? <ReportError error={check.error} /> : null}
          {check.data ? (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Department</TableHead>
                      <TableHead>Punches linked to a shift</TableHead>
                      <TableHead>Matched by time</TableHead>
                      <TableHead>Shifts with no punch</TableHead>
                      <TableHead>Punches with no wage</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {check.data.departments.map((row) => (
                      <TableRow key={row.area}>
                        <TableCell>{row.area}</TableCell>
                        <TableCell>{row.punches === 0 ? "—" : `${pct(row.linkedPercent)} (${row.linked} of ${row.punches})`}</TableCell>
                        <TableCell>{row.matchedByTime}</TableCell>
                        <TableCell>{row.shiftsWithoutPunch}</TableCell>
                        <TableCell>{row.missingWage}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell className="font-medium">All departments</TableCell>
                      <TableCell className="font-medium">{check.data.total.punches === 0 ? "—" : `${pct(check.data.total.linkedPercent)} (${check.data.total.linked} of ${check.data.total.punches})`}</TableCell>
                      <TableCell className="font-medium">{check.data.total.matchedByTime}</TableCell>
                      <TableCell className="font-medium">{check.data.total.shiftsWithoutPunch}</TableCell>
                      <TableCell className="font-medium">{check.data.total.missingWage}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
              <p className="text-sm">
                {check.data.jsChecks.mapped
                  ? `J's checks with a guest count: ${pct(check.data.jsChecks.percent)} (${check.data.jsChecks.checksWithGuests} of ${check.data.jsChecks.checks}).`
                  : "J's guest-count check is waiting for a revenue center mapped to Front of House."}
              </p>
              <p className="text-sm">
                Unscheduled punches: {check.data.total.punches - check.data.total.linked}. Punches with no wage: {check.data.total.missingWage}.
              </p>
              <p className="text-sm">
                Salaried jobs: {check.data.salariedJobCount}. Salaried wage overrides: {check.data.salariedOverrideCount}.
                {check.data.salariedJobs.length > 0
                  ? ` ${check.data.salariedJobs.map((job) => `${job.title} (${job.location})`).join("; ")}.`
                  : ""}
              </p>
              <p className="text-sm">
                Jobs still in Admin/Other: {check.data.adminJobs.length}.
                {check.data.adminJobs.length > 0
                  ? ` ${check.data.adminJobs.map((job) => `${job.title} (${job.location})`).join("; ")}.`
                  : ""}
              </p>
            </>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Department overview</CardTitle>
            <CardDescription>
              Labor dollars use each department’s hours. Overtime is paid at 1.5 times the rate. Sales are the stored daily net sales of mapped revenue centers. A center mapped to two departments counts in full for each, and once in the company total.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger className="w-36" data-testid="select-labor-group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="range">Whole range</SelectItem>
                <SelectItem value="day">By day</SelectItem>
                <SelectItem value="week">By week</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              disabled={!departments.data}
              onClick={() => {
                if (!departments.data) return;
                downloadCsv(`labor-departments-${fileDates}.csv`, ["Period", "Department", "Scheduled hours", "Actual hours", "Difference", "Overtime hours", "Labor $", "Estimated", "Sales", "Labor %", "Sales per labor hour"], departments.data.rows.map((row) => [
                  row.period || `${start} to ${end}`, row.area, row.scheduledHours, row.actualHours, row.differenceHours, row.overtimeHours, row.laborDollars, row.laborEstimated ? "yes" : "", row.sales, row.laborPercent == null ? "" : pct(row.laborPercent), row.salesPerLaborHour,
                ]));
              }}
            >
              CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {departments.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {departments.error ? <ReportError error={departments.error} /> : null}
          {departments.data ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {group !== "range" ? <TableHead>Period</TableHead> : null}
                    <TableHead>Department</TableHead>
                    <TableHead>Scheduled</TableHead>
                    <TableHead>Actual</TableHead>
                    <TableHead>Difference</TableHead>
                    <TableHead>Labor</TableHead>
                    <TableHead>Overtime</TableHead>
                    <TableHead>Sales</TableHead>
                    <TableHead>Labor %</TableHead>
                    <TableHead>Sales / hour</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.data.rows.map((row) => (
                    <TableRow key={`${row.period || "range"}-${row.area}`} className={row.area === "Company" ? "font-medium" : undefined}>
                      {group !== "range" ? <TableCell className="whitespace-nowrap">{row.period}</TableCell> : null}
                      <TableCell>{row.area}</TableCell>
                      <TableCell>{hours(row.scheduledHours)}</TableCell>
                      <TableCell>{hours(row.actualHours)}</TableCell>
                      <TableCell>{hours(row.differenceHours)}</TableCell>
                      <TableCell>{money(row.laborDollars, row.laborEstimated)}</TableCell>
                      <TableCell>{hours(row.overtimeHours)}</TableCell>
                      <TableCell>{money(row.sales)}</TableCell>
                      <TableCell>{pct(row.laborPercent)}</TableCell>
                      <TableCell>{money(row.salesPerLaborHour)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Employee hours</CardTitle>
            <CardDescription>One row per person per week. Weeks start on Monday. Click a column to sort.</CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={sortedEmployees.length === 0}
            onClick={() => downloadCsv(`labor-employees-${fileDates}.csv`, ["Employee", "Location", "Week", "Scheduled hours", "Worked hours", "Overtime", "Shifts", "Departments"], sortedEmployees.map((row) => [
              row.name, row.location, row.weekStart, row.scheduledHours, row.workedHours, row.overtimeHours, row.shifts, row.departments,
            ]))}
          >
            CSV
          </Button>
        </CardHeader>
        <CardContent>
          {employees.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {employees.error ? <ReportError error={employees.error} /> : null}
          {employees.data && sortedEmployees.length === 0 ? <p className="text-sm text-muted-foreground">No hours in this range.</p> : null}
          {sortedEmployees.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {([
                      ["name", "Employee"],
                      ["location", "Location"],
                      ["weekStart", "Week"],
                      ["scheduledHours", "Scheduled"],
                      ["workedHours", "Worked"],
                      ["overtimeHours", "Overtime"],
                      ["shifts", "Shifts"],
                      ["departments", "Departments"],
                    ] as [SortKey, string][]).map(([key, label]) => (
                      <TableHead key={key}>
                        <button type="button" className="font-medium" onClick={() => toggleSort(key)}>
                          {label}{sort.key === key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                        </button>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedEmployees.map((row) => (
                    <TableRow key={`${row.employeeGuid}-${row.weekStart}`}>
                      <TableCell>{row.name}</TableCell>
                      <TableCell>{row.location}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.weekStart}</TableCell>
                      <TableCell>{hours(row.scheduledHours)}</TableCell>
                      <TableCell>{hours(row.workedHours)}</TableCell>
                      <TableCell>{hours(row.overtimeHours)}</TableCell>
                      <TableCell>{row.shifts}</TableCell>
                      <TableCell>{row.departments || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>J's Dinner</CardTitle>
            <CardDescription>
              Dinner is a punch or check that starts at 3:00 PM Eastern or later. Labor percent is Front of House dinner labor divided by that night’s dinner sales. Nights with no dinner covers and no Front of House dinner punches are left off. Highlighted nights are above 16 covers per server, or short of the recommended crew.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!dinner.data?.rows.length}
            onClick={() => {
              if (!dinner.data) return;
              downloadCsv(`labor-dinner-${fileDates}.csv`, ["Date", "Covers", "Servers", "Back servers", "Hosts", "Covers per server", "FOH labor", "Estimated", "Dinner sales", "Labor %", "Recommended servers", "Recommended back servers", "Recommended hosts", "Server difference", "Back server difference", "Host difference", "Review"], dinner.data.rows.map((row) => [
                row.date, row.covers, names(row.servers), names(row.backServers), names(row.hosts), row.coversPerServer, row.laborDollars, row.laborEstimated ? "yes" : "", row.sales, row.laborPercent == null ? "" : pct(row.laborPercent), row.recommendedServers, row.recommendedBackServers, row.recommendedHosts, row.serverDiff, row.backServerDiff, row.hostDiff, row.highlight ? "yes" : "",
              ]));
            }}
          >
            CSV
          </Button>
        </CardHeader>
        <CardContent>
          {dinner.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {dinner.error ? <ReportError error={dinner.error} /> : null}
          {dinner.data && !dinner.data.mapped ? <p className="text-sm text-muted-foreground">{dinner.data.message}</p> : null}
          {dinner.data?.mapped && dinner.data.rows.length === 0 ? <p className="text-sm text-muted-foreground">No open dinner nights in this range.</p> : null}
          {dinner.data && dinner.data.rows.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Night</TableHead>
                    <TableHead>Covers</TableHead>
                    <TableHead>Servers</TableHead>
                    <TableHead>Back servers</TableHead>
                    <TableHead>Hosts</TableHead>
                    <TableHead>Covers / server</TableHead>
                    <TableHead>FOH labor</TableHead>
                    <TableHead>Dinner sales</TableHead>
                    <TableHead>Labor %</TableHead>
                    <TableHead>Recommended</TableHead>
                    <TableHead>Over / under</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dinner.data.rows.map((row) => (
                    <TableRow key={row.date} className={row.highlight ? "bg-amber-50" : undefined}>
                      <TableCell className="whitespace-nowrap">
                        {row.date}{row.highlight ? <Badge variant="outline" className="ml-2">Review</Badge> : null}
                      </TableCell>
                      <TableCell>{row.covers}</TableCell>
                      <TableCell>{names(row.servers)}</TableCell>
                      <TableCell>{names(row.backServers)}</TableCell>
                      <TableCell>{names(row.hosts)}</TableCell>
                      <TableCell>{row.coversPerServer == null ? "—" : row.coversPerServer.toLocaleString("en-US", { maximumFractionDigits: 1 })}</TableCell>
                      <TableCell>{money(row.laborDollars, row.laborEstimated)}</TableCell>
                      <TableCell>{money(row.sales)}</TableCell>
                      <TableCell>{pct(row.laborPercent)}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.recommendedServers} / {row.recommendedBackServers} / {row.recommendedHosts}</TableCell>
                      <TableCell className="whitespace-nowrap">{signed(row.serverDiff)} / {signed(row.backServerDiff)} / {signed(row.hostDiff)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Staffing rules</CardTitle>
          <CardDescription>
            One server through the cover cutoff. Above that, covers divided by the divisor, rounded up, and at least the minimum. Back servers step up when the recommended server count reaches the threshold. The host count is fixed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rules.isLoading || !draft ? <Skeleton className="h-24 w-full" /> : null}
          {rules.error ? <ReportError error={rules.error} /> : null}
          {draft ? (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                saveRules.mutate(draft);
              }}
            >
              {([
                ["serverCoverCutoff", "Server cutoff"],
                ["serverCoversEach", "Covers per server"],
                ["serverMinimum", "Minimum servers"],
                ["backServerThreshold", "Back server threshold"],
                ["backServerLow", "Back servers below"],
                ["backServerHigh", "Back servers at threshold"],
                ["hostCount", "Hosts"],
              ] as [keyof Rules, string][]).map(([key, label]) => (
                <label key={key} className="space-y-1 text-sm">
                  <span className="text-muted-foreground">{label}</span>
                  <Input
                    type="number"
                    min={key === "serverCoversEach" || key === "serverMinimum" ? 1 : 0}
                    step={1}
                    className="w-36"
                    value={draft[key]}
                    onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })}
                  />
                </label>
              ))}
              <Button type="submit" disabled={saveRules.isPending}>Save rules</Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
