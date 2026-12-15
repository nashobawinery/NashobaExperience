import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import LaborReports from "./LaborReports";
import LaborFlags from "./LaborFlags";

type LaborTotals = {
  jobs: number;
  employees: number;
  wageOverrides: number;
  shifts: number;
  timeEntries: number;
  covers: number;
};

type LaborStatus = {
  running: boolean;
  lastRun: {
    kind: string;
    status: string;
    startedAt: string;
    finishedAt: string | null;
    progress: string | null;
    counts: Record<string, number> | null;
    error: string | null;
  } | null;
  totals: LaborTotals;
};

type LaborJob = {
  guid: string;
  location: string;
  title: string;
  tipped: boolean;
  deleted: boolean;
  area: string | null;
  role: string | null;
};

type LaborJobs = {
  areas: string[];
  roles: string[];
  jobs: LaborJob[];
};

type RevenueCenter = {
  guid: string;
  name: string;
  restaurantGuid: string;
  location: string;
  areas: string[];
};

type RevenueCenters = {
  areas: string[];
  centers: RevenueCenter[];
};

type LaborEmployee = {
  guid: string;
  name: string;
  location: string;
  active: boolean;
  excluded: boolean;
};

type LaborEmployees = {
  candidates: {
    guid: string;
    name: string;
    location: string;
    jobs: { job: string; punches: number; lastPunch: string }[];
  }[];
  employees: LaborEmployee[];
};

function easternStamp(value: string | null): string {
  if (!value) return "Not finished";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not finished";
  return date.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
}

const totalLabels: { key: keyof LaborTotals; label: string }[] = [
  { key: "jobs", label: "Jobs" },
  { key: "employees", label: "Employees" },
  { key: "wageOverrides", label: "Wage overrides" },
  { key: "shifts", label: "Shifts" },
  { key: "timeEntries", label: "Time entries" },
  { key: "covers", label: "Cover rows" },
];

export default function LaborSection() {
  const { toast } = useToast();
  const status = useQuery<LaborStatus>({
    queryKey: ["/api/accounting/labor/status"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/status");
      return response.json();
    },
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });
  const jobs = useQuery<LaborJobs>({
    queryKey: ["/api/accounting/labor/jobs"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/jobs");
      return response.json();
    },
  });
  const employees = useQuery<LaborEmployees>({
    queryKey: ["/api/accounting/labor/employees"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/employees");
      return response.json();
    },
  });
  const centers = useQuery<RevenueCenters>({
    queryKey: ["/api/accounting/labor/revenue-centers"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/accounting/labor/revenue-centers");
      return response.json();
    },
  });
  const backfill = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/accounting/labor/backfill");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/status"] });
      toast({ title: "Backfill started", description: "The last 12 months are loading from Toast. This page updates as it goes." });
    },
    onError: (error: Error) => toast({ title: "The backfill did not start", description: error.message, variant: "destructive" }),
  });
  const saveJob = useMutation({
    mutationFn: async (job: { guid: string; area: string; role: string }) => {
      const response = await apiRequest("PUT", `/api/accounting/labor/jobs/${job.guid}`, { area: job.area, role: job.role });
      return response.json();
    },
    onSuccess: (saved: LaborJob) => {
      queryClient.setQueryData<LaborJobs>(["/api/accounting/labor/jobs"], (current) => {
        if (!current) return current;
        return { ...current, jobs: current.jobs.map((job) => (job.guid === saved.guid ? { ...job, ...saved } : job)) };
      });
    },
    onError: (error: Error) => toast({ title: "The job mapping was not saved", description: error.message, variant: "destructive" }),
  });
  const saveCenter = useMutation({
    mutationFn: async (center: { guid: string; areas: string[] }) => {
      const response = await apiRequest("PUT", `/api/accounting/labor/revenue-centers/${center.guid}`, { areas: center.areas });
      return response.json() as Promise<RevenueCenter>;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<RevenueCenters>(["/api/accounting/labor/revenue-centers"], (current) => {
        if (!current) return current;
        return {
          ...current,
          centers: current.centers.map((center) => (center.guid === saved.guid ? { ...center, areas: saved.areas } : center)),
        };
      });
    },
    onError: (error: Error) => toast({ title: "The revenue center mapping was not saved", description: error.message, variant: "destructive" }),
  });
  const saveEmployee = useMutation({
    mutationFn: async (employee: { guid: string; excluded: boolean }) => {
      const response = await apiRequest("PUT", `/api/accounting/labor/employees/${employee.guid}`, { excluded: employee.excluded });
      return response.json() as Promise<LaborEmployee>;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<LaborEmployees>(["/api/accounting/labor/employees"], (current) => {
        if (!current) return current;
        return {
          ...current,
          employees: current.employees.map((employee) => (employee.guid === saved.guid ? { ...employee, excluded: saved.excluded } : employee)),
        };
      });
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/reports/data-check"] });
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/reports/departments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/reports/employees"] });
      queryClient.invalidateQueries({ queryKey: ["/api/accounting/labor/reports/dinner"] });
    },
    onError: (error: Error) => toast({ title: "The employee was not saved", description: error.message, variant: "destructive" }),
  });

  const last = status.data?.lastRun;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Labor</h2>
        <p className="text-muted-foreground mt-1 max-w-3xl">
          Schedules, punches, guest counts, and labor reports for every department. Job area, role, and revenue-center mapping are set here. Hourly rates stay off this page. Labor dollars appear only as report totals.
        </p>
      </div>

      <LaborReports />
      <LaborFlags />

      <Card>
        <CardHeader>
          <CardTitle>Sync status</CardTitle>
          <CardDescription>
            The nightly read runs at 2:30 AM Eastern standard time, thirty minutes after the customer sync. A backfill reads the last 12 months.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : status.error ? (
            <p className="text-sm text-destructive">{status.error instanceof Error ? status.error.message : "Labor status could not be read."}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={status.data?.running ? "default" : "secondary"}>
                  {status.data?.running ? "Running" : last ? last.status : "No runs yet"}
                </Badge>
                {last ? <span className="text-sm text-muted-foreground">{last.kind === "backfill" ? "Backfill" : last.kind === "covers" ? "Covers" : "Nightly"} · started {easternStamp(last.startedAt)}</span> : null}
              </div>
              {last ? (
                <p className="text-sm">
                  {last.progress || "Waiting"}{last.finishedAt ? ` · finished ${easternStamp(last.finishedAt)}` : ""}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Nothing has been read from Toast yet.</p>
              )}
              {last?.error ? <p className="whitespace-pre-wrap text-sm text-destructive">{last.error}</p> : null}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {totalLabels.map((item) => (
                  <div key={item.key} className="rounded-md border px-3 py-2">
                    <p className="text-xs text-muted-foreground">{item.label}</p>
                    <p className="text-lg font-semibold">{status.data?.totals[item.key] ?? 0}</p>
                  </div>
                ))}
              </div>
            </>
          )}
          <Button
            onClick={() => backfill.mutate()}
            disabled={backfill.isPending || status.data?.running}
            data-testid="button-labor-backfill"
          >
            Backfill last 12 months
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Job mapping</CardTitle>
          <CardDescription>Every Toast job by location. Area and role are saved when you change them, and the next sync leaves that choice in place.</CardDescription>
        </CardHeader>
        <CardContent>
          {jobs.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : jobs.error ? (
            <p className="text-sm text-destructive">{jobs.error instanceof Error ? jobs.error.message : "Jobs could not be read."}</p>
          ) : (jobs.data?.jobs.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Jobs appear here after the first sync.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Location</TableHead>
                    <TableHead>Job</TableHead>
                    <TableHead>Area</TableHead>
                    <TableHead>Role</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.data?.jobs.map((job) => (
                    <TableRow key={job.guid} data-testid={`row-labor-job-${job.guid}`}>
                      <TableCell className="whitespace-nowrap">{job.location}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span>{job.title}</span>
                          {job.deleted ? <Badge variant="outline">Deleted in Toast</Badge> : null}
                          {job.tipped ? <Badge variant="secondary">Tipped</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={jobs.data?.areas.includes(job.area || "") ? job.area || undefined : undefined}
                          onValueChange={(area) => saveJob.mutate({
                            guid: job.guid,
                            area,
                            role: jobs.data?.roles.includes(job.role || "") ? job.role || "Other" : "Other",
                          })}
                        >
                          <SelectTrigger className="w-64" data-testid={`select-labor-area-${job.guid}`}>
                            <SelectValue placeholder="Area" />
                          </SelectTrigger>
                          <SelectContent>
                            {jobs.data?.areas.map((area) => (
                              <SelectItem key={area} value={area}>{area}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={jobs.data?.roles.includes(job.role || "") ? job.role || undefined : undefined}
                          onValueChange={(role) => saveJob.mutate({
                            guid: job.guid,
                            area: jobs.data?.areas.includes(job.area || "") ? job.area || "Admin/Other" : "Admin/Other",
                            role,
                          })}
                        >
                          <SelectTrigger className="w-56" data-testid={`select-labor-role-${job.guid}`}>
                            <SelectValue placeholder="Role" />
                          </SelectTrigger>
                          <SelectContent>
                            {jobs.data?.roles.map((role) => (
                              <SelectItem key={role} value={role}>{role}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Employees</CardTitle>
          <CardDescription>
            People whose punches in the last 12 months all have no wage are listed first. A real employee can appear there when no rate is on file. Tick Exclude only for a shared login or other one-off that is not labor. The sync will not change that choice.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {employees.isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {employees.error ? <p className="text-sm text-destructive">{employees.error instanceof Error ? employees.error.message : "Employees could not be read."}</p> : null}
          {employees.data ? (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Job</TableHead>
                      <TableHead>Location</TableHead>
                      <TableHead>Punches</TableHead>
                      <TableHead>Last punch</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employees.data.candidates.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-muted-foreground">No one in the last 12 months has only unpaid punches.</TableCell>
                      </TableRow>
                    ) : employees.data.candidates.flatMap((person) => person.jobs.map((job) => (
                      <TableRow key={`${person.guid}-${job.job}`}>
                        <TableCell>{person.name}</TableCell>
                        <TableCell>{job.job}</TableCell>
                        <TableCell>{person.location}</TableCell>
                        <TableCell>{job.punches}</TableCell>
                        <TableCell className="whitespace-nowrap">{job.lastPunch}</TableCell>
                      </TableRow>
                    )))}
                  </TableBody>
                </Table>
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Exclude</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Location</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employees.data.employees.map((employee) => {
                      const pending = saveEmployee.isPending && saveEmployee.variables?.guid === employee.guid;
                      return (
                        <TableRow key={employee.guid}>
                          <TableCell>
                            <Checkbox
                              checked={employee.excluded}
                              disabled={pending}
                              data-testid={`check-labor-employee-${employee.guid}`}
                              onCheckedChange={(next) => saveEmployee.mutate({ guid: employee.guid, excluded: next === true })}
                            />
                          </TableCell>
                          <TableCell>
                            {employee.name}
                            {employee.active ? null : <Badge variant="outline" className="ml-2">Inactive</Badge>}
                          </TableCell>
                          <TableCell>{employee.location}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Revenue center mapping</CardTitle>
          <CardDescription>
            Tick every area that works in a Toast revenue center. J's can be both Front of House and Kitchen. Guest counts and sales stay with the center. An area's labor percent is that area's labor divided by the sales of its centers. A combined total counts each center once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {centers.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : centers.error ? (
            <p className="text-sm text-destructive">{centers.error instanceof Error ? centers.error.message : "Revenue centers could not be read."}</p>
          ) : (centers.data?.centers.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Revenue centers appear here after Toast revenue detail has been synced.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Location</TableHead>
                    <TableHead>Revenue center</TableHead>
                    <TableHead>Areas</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {centers.data?.centers.map((center) => (
                    <TableRow key={center.guid} data-testid={`row-labor-center-${center.guid}`}>
                      <TableCell className="whitespace-nowrap">{center.location || "Toast location"}</TableCell>
                      <TableCell className="whitespace-nowrap">{center.name}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {centers.data?.areas.map((area) => {
                            const checked = center.areas.includes(area);
                            const pending = saveCenter.isPending && saveCenter.variables?.guid === center.guid;
                            return (
                              <label key={area} className="flex items-center gap-2 text-sm">
                                <Checkbox
                                  checked={checked}
                                  disabled={pending}
                                  data-testid={`check-labor-center-${center.guid}-${area}`}
                                  onCheckedChange={(next) => {
                                    const areas = next === true
                                      ? [...center.areas, area]
                                      : center.areas.filter((item) => item !== area);
                                    saveCenter.mutate({ guid: center.guid, areas });
                                  }}
                                />
                                <span>{area}</span>
                              </label>
                            );
                          })}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
