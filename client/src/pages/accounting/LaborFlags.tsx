import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type FlagType = { id: string; label: string };
type FlagRow = {
  id: string;
  week_start: string;
  flag_date: string;
  area: string;
  employee_name: string;
  flag_type: string;
  details: string;
  status: string;
  reviewer_note: string;
};
type FlagSettings = {
  areas: string[];
  types: FlagType[];
  enabled: { area: string; flagType: string; enabled: boolean }[];
  thresholds: {
    leftEarlyMinutes: number;
    leadPunches: number;
    leadHours: number;
    slowLookbackDays: number;
    slowMinimumShifts: number;
    slowStartMonth: number;
    slowEndMonth: number;
  };
};
type CutReport = {
  weekStart: string;
  weekEnd: string;
  seasonStart: string;
  seasonEnd: string;
  rows: { employeeGuid: string; employeeName: string; weekCount: number; seasonCount: number }[];
};

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function lastFullWeek(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const back = weekday === 0 ? 7 : weekday;
  return addDays(addDays(today, -back), -6);
}

function csvCell(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export default function LaborFlags() {
  const { toast } = useToast();
  const [week, setWeek] = useState(lastFullWeek);
  const [area, setArea] = useState("all");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const flags = useQuery<{ flags: FlagRow[]; weeks: string[]; areas: string[]; types: FlagType[] }>({
    queryKey: ["/api/accounting/labor/flags", week, area, type, status],
    queryFn: async () => {
      const params = new URLSearchParams({
        week,
        area: area === "all" ? "" : area,
        type: type === "all" ? "" : type,
        status: status === "all" ? "" : status,
      });
      const response = await apiRequest("GET", `/api/accounting/labor/flags?${params}`);
      return response.json();
    },
  });
  const cuts = useQuery<CutReport>({
    queryKey: ["/api/accounting/labor/flag-cuts", week],
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/accounting/labor/flag-cuts?week=${week}`);
      return response.json();
    },
  });
  const settings = useQuery<FlagSettings>({
    queryKey: ["/api/accounting/labor/flag-settings"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/flag-settings");
      return response.json();
    },
  });
  const notice = useQuery<{ emails: string }>({
    queryKey: ["/api/accounting/labor/weekly-notice"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/weekly-notice");
      return response.json();
    },
  });
  const [draft, setDraft] = useState<FlagSettings | null>(null);
  const [emails, setEmails] = useState("");
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);
  useEffect(() => {
    if (notice.data) setEmails(notice.data.emails);
  }, [notice.data]);
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const flag of flags.data?.flags || []) next[flag.id] = flag.reviewer_note || "";
    setNotes(next);
  }, [flags.data]);

  const labels = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of flags.data?.types || settings.data?.types || []) map.set(item.id, item.label);
    return map;
  }, [flags.data?.types, settings.data?.types]);

  const saveSettings = useMutation({
    mutationFn: async (next: FlagSettings) => {
      const response = await apiRequest("PUT", "/api/accounting/labor/flag-settings", {
        enabled: next.enabled,
        thresholds: next.thresholds,
      });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/flag-settings"] });
      toast({ title: "Flag settings saved" });
    },
    onError: (error: Error) => toast({ title: "Flag settings were not saved", description: error.message, variant: "destructive" }),
  });
  const saveFlag = useMutation({
    mutationFn: async (flag: { id: string; status: string; note: string }) => {
      const response = await apiRequest("PUT", `/api/accounting/labor/flags/${flag.id}`, { status: flag.status, note: flag.note });
      return response.json() as Promise<FlagRow>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/flags"] });
    },
    onError: (error: Error) => toast({ title: "The flag was not saved", description: error.message, variant: "destructive" }),
  });
  const saveNotice = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("PUT", "/api/accounting/labor/weekly-notice", { emails });
      return response.json() as Promise<{ emails: string }>;
    },
    onSuccess: (saved) => {
      setEmails(saved.emails);
      toast({ title: "Recipients saved" });
    },
    onError: (error: Error) => toast({ title: "The recipient list was not saved", description: error.message, variant: "destructive" }),
  });
  const testEmail = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/labor/weekly-notice/test");
      return response.json() as Promise<{ sent: boolean; reason: string }>;
    },
    onSuccess: (result) => toast({ title: result.reason || "Test email sent" }),
    onError: (error: Error) => toast({ title: "The test email was not sent", description: error.message, variant: "destructive" }),
  });

  const weeks = flags.data?.weeks?.length ? flags.data.weeks : [week];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Flag settings</CardTitle>
          <CardDescription>
            Turn each flag on or off by department. The thresholds apply everywhere that flag is on. Scheduled with no punch is described as a possible cut or call-off.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!draft ? <Skeleton className="h-40 w-full" /> : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                saveSettings.mutate(draft);
              }}
            >
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Department</TableHead>
                      {draft.types.map((typeItem) => <TableHead key={typeItem.id}>{typeItem.label}</TableHead>)}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {draft.areas.map((areaName) => (
                      <TableRow key={areaName}>
                        <TableCell className="whitespace-nowrap">{areaName}</TableCell>
                        {draft.types.map((typeItem) => {
                          const item = draft.enabled.find((entry) => entry.area === areaName && entry.flagType === typeItem.id);
                          return (
                            <TableCell key={typeItem.id}>
                              <Checkbox
                                checked={item?.enabled === true}
                                onCheckedChange={(next) => setDraft({
                                  ...draft,
                                  enabled: draft.enabled.map((entry) => entry.area === areaName && entry.flagType === typeItem.id ? { ...entry, enabled: next === true } : entry),
                                })}
                              />
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex flex-wrap gap-3">
                {([
                  ["leftEarlyMinutes", "Left early, minutes"],
                  ["leadPunches", "Lead punches in a day"],
                  ["leadHours", "Lead hours in a day"],
                  ["slowLookbackDays", "Slow-season lookback, days"],
                  ["slowMinimumShifts", "Slow-season minimum, shifts"],
                  ["slowStartMonth", "Slow season starts, month"],
                  ["slowEndMonth", "Slow season ends, month"],
                ] as [keyof FlagSettings["thresholds"], string][]).map(([key, label]) => (
                  <label key={key} className="space-y-1 text-sm">
                    <span className="text-muted-foreground">{label}</span>
                    <Input
                      type="number"
                      className="w-40"
                      value={draft.thresholds[key]}
                      onChange={(event) => setDraft({ ...draft, thresholds: { ...draft.thresholds, [key]: Number(event.target.value) } })}
                    />
                  </label>
                ))}
              </div>
              <Button type="submit" disabled={saveSettings.isPending}>Save flag settings</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Flags</CardTitle>
            <CardDescription>Open items for the selected week. Mark one Reviewed and keep a note. Excluded jobs and employees are not listed.</CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!flags.data?.flags.length}
            onClick={() => {
              const rows = flags.data?.flags || [];
              const header = ["Week", "Date", "Department", "Employee", "Type", "Details", "Status", "Note"];
              const body = rows.map((flag) => [flag.week_start, flag.flag_date, flag.area, flag.employee_name, labels.get(flag.flag_type) || flag.flag_type, flag.details, flag.status, flag.reviewer_note].map(csvCell).join(","));
              const blob = new Blob([[header.map(csvCell).join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `labor-flags-${week}.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            CSV
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Select value={week} onValueChange={setWeek}>
              <SelectTrigger className="w-40"><SelectValue placeholder="Week" /></SelectTrigger>
              <SelectContent>
                {[...new Set([week, ...weeks])].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={area} onValueChange={setArea}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                {(flags.data?.areas || []).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {(flags.data?.types || []).map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="Open">Open</SelectItem>
                <SelectItem value="Reviewed">Reviewed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {flags.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {flags.error ? <p className="text-sm text-destructive">{flags.error instanceof Error ? flags.error.message : "Flags could not be read."}</p> : null}
          {flags.data && flags.data.flags.length === 0 ? <p className="text-sm text-muted-foreground">No flags for this filter.</p> : null}
          {flags.data && flags.data.flags.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Employee</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Note</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {flags.data.flags.map((flag) => (
                    <TableRow key={flag.id}>
                      <TableCell className="whitespace-nowrap">{flag.flag_date}</TableCell>
                      <TableCell>{flag.area}</TableCell>
                      <TableCell>{flag.employee_name}</TableCell>
                      <TableCell className="whitespace-nowrap">{labels.get(flag.flag_type) || flag.flag_type}</TableCell>
                      <TableCell className="min-w-64">{flag.details}</TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={saveFlag.isPending}
                          onClick={() => saveFlag.mutate({ id: flag.id, status: flag.status === "Reviewed" ? "Open" : "Reviewed", note: notes[flag.id] || "" })}
                        >
                          {flag.status === "Reviewed" ? "Reviewed" : "Mark reviewed"}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <Input
                          value={notes[flag.id] || ""}
                          onChange={(event) => setNotes({ ...notes, [flag.id]: event.target.value })}
                        />
                      </TableCell>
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
            <CardTitle>Cuts by employee</CardTitle>
            <CardDescription>
              Left-early counts for the selected week
              {cuts.data ? `, and from ${cuts.data.seasonStart} through ${cuts.data.seasonEnd}` : ""}.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!cuts.data?.rows.length}
            onClick={() => {
              const rows = cuts.data?.rows || [];
              const header = ["Employee", "This week", "Season to date"];
              const body = rows.map((row) => [row.employeeName, row.weekCount, row.seasonCount].map(csvCell).join(","));
              const blob = new Blob([[header.map(csvCell).join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `labor-cuts-${week}.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            CSV
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {cuts.isLoading ? <Skeleton className="h-24 w-full" /> : null}
          {cuts.error ? <p className="text-sm text-destructive">{cuts.error instanceof Error ? cuts.error.message : "Cuts by employee could not be read."}</p> : null}
          {cuts.data && cuts.data.rows.length === 0 ? <p className="text-sm text-muted-foreground">No one left early this week.</p> : null}
          {cuts.data && cuts.data.rows.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>This week</TableHead>
                    <TableHead>Season to date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cuts.data.rows.map((row) => (
                    <TableRow key={row.employeeGuid || row.employeeName}>
                      <TableCell>{row.employeeName}</TableCell>
                      <TableCell>{row.weekCount}</TableCell>
                      <TableCell>{row.seasonCount}</TableCell>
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
          <CardTitle>Weekly email</CardTitle>
          <CardDescription>
            Sent Mondays at 7:00 AM Eastern for the prior Monday–Sunday. Separate addresses with commas. The test button sends last week to email@nashobawinery.com only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea value={emails} onChange={(event) => setEmails(event.target.value)} rows={3} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => saveNotice.mutate()} disabled={saveNotice.isPending}>Save recipients</Button>
            <Button variant="outline" onClick={() => testEmail.mutate()} disabled={testEmail.isPending}>Send test email</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
