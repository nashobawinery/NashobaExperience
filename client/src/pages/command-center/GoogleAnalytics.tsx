import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Globe, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type WebsitePage = {
  name: string;
  views: number;
  activeUsers: number;
  bounceRate: number;
  suspect: boolean;
  broken: boolean;
};

export type WebsiteReport = {
  id: number;
  periodStart: string;
  periodEnd: string;
  activeUsers: number | null;
  activeUsersChange: number | null;
  newUsers: number | null;
  newUsersChange: number | null;
  avgEngagementSeconds: number | null;
  avgEngagementChange: number | null;
  eventCount: number | null;
  eventCountChange: number | null;
  pages: WebsitePage[];
};

type TrendMetric = "visitors" | "engagement" | "events";

function formatDay(iso: string, withYear = false): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
  });
}

function formatCount(value: number | null): string {
  if (value == null) return "—";
  if (value >= 1000) {
    const thousands = value / 1000;
    const text = thousands >= 10 ? thousands.toFixed(0) : thousands.toFixed(1);
    return `${text.replace(/\.0$/, "")}K`;
  }
  return value.toLocaleString("en-US");
}

function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded.toFixed(0)}%` : `${rounded}%`;
}

function changeFromPrevious(previous: number | null, current: number | null): number | null {
  if (previous == null || current == null || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

function Change({ value, label }: { value: number | null; label?: string }) {
  if (value == null) return null;
  const Icon = value < 0 ? TrendingDown : value > 0 ? TrendingUp : Minus;
  const tone = value < 0 ? "text-red-600 dark:text-red-400" : value > 0 ? "text-green-600 dark:text-green-400" : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${tone}`}>
      <Icon className="h-3 w-3" />
      {formatPercent(Math.abs(value))}
      {label ? <span className="text-muted-foreground">{label}</span> : null}
    </span>
  );
}

export function GoogleAnalyticsPanel() {
  const { data, isLoading, isError } = useQuery<WebsiteReport[]>({
    queryKey: ["/api/rcc/website-reports"],
  });
  const reports = data ?? [];
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [metric, setMetric] = useState<TrendMetric>("visitors");

  const chronological = useMemo(
    () => [...reports].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.id - b.id),
    [reports],
  );
  const selected = reports.find((report) => report.id === selectedId) ?? reports[0] ?? null;
  const previous = selected
    ? chronological[chronological.findIndex((report) => report.id === selected.id) - 1]
    : undefined;

  const chartData = chronological.map((report) => ({
    label: formatDay(report.periodEnd),
    activeUsers: report.activeUsers,
    newUsers: report.newUsers,
    engagement: report.avgEngagementSeconds,
    events: report.eventCount,
  }));

  return (
    <div className="space-y-6" data-testid="google-analytics">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Globe className="h-5 w-5 text-sky-600" />
          Google Analytics
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Performance emails forwarded to support@nashobawinery.com are filed here and removed from the support inbox.
        </p>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading filed reports…</p>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">Google Analytics reports could not be loaded.</p>
      ) : reports.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            No reports filed yet. Forward a Google Analytics performance email to support@nashobawinery.com and it will show up here.
          </CardContent>
        </Card>
      ) : selected ? (
        <>
          <div className="flex flex-wrap gap-2" data-testid="google-analytics-reports">
            {reports.map((report) => (
              <Button
                key={report.id}
                size="sm"
                variant={report.id === selected.id ? "default" : "outline"}
                onClick={() => setSelectedId(report.id)}
                data-testid={`button-report-${report.id}`}
              >
                {formatDay(report.periodStart)} – {formatDay(report.periodEnd, true)}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Metric
              label="Active users"
              value={formatCount(selected.activeUsers)}
              emailChange={selected.activeUsersChange}
              filedChange={changeFromPrevious(previous?.activeUsers ?? null, selected.activeUsers)}
            />
            <Metric
              label="New users"
              value={formatCount(selected.newUsers)}
              emailChange={selected.newUsersChange}
              filedChange={changeFromPrevious(previous?.newUsers ?? null, selected.newUsers)}
            />
            <Metric
              label="Time on site"
              value={selected.avgEngagementSeconds != null ? `${selected.avgEngagementSeconds}s` : "—"}
              emailChange={selected.avgEngagementChange}
              filedChange={changeFromPrevious(previous?.avgEngagementSeconds ?? null, selected.avgEngagementSeconds)}
            />
            <Metric
              label="Events"
              value={formatCount(selected.eventCount)}
              emailChange={selected.eventCountChange}
              filedChange={changeFromPrevious(previous?.eventCount ?? null, selected.eventCount)}
            />
          </div>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <CardTitle className="text-base">Trend</CardTitle>
                  <CardDescription>
                    {chronological.length < 2
                      ? "This is the first filed report. The next email adds the next point."
                      : "Each point is one filed report, oldest to newest."}
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <MetricButton current={metric} value="visitors" onSelect={setMetric}>Visitors</MetricButton>
                  <MetricButton current={metric} value="engagement" onSelect={setMetric}>Time on site</MetricButton>
                  <MetricButton current={metric} value="events" onSelect={setMetric}>Events</MetricButton>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-64 w-full" data-testid="google-analytics-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.15} />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} width={48} />
                    <Tooltip />
                    <Legend />
                    {metric === "visitors" && (
                      <>
                        <Line type="monotone" dataKey="activeUsers" name="Active users" stroke="#0369a1" strokeWidth={2} dot connectNulls />
                        <Line type="monotone" dataKey="newUsers" name="New users" stroke="#0f766e" strokeWidth={2} dot connectNulls />
                      </>
                    )}
                    {metric === "engagement" && (
                      <Line type="monotone" dataKey="engagement" name="Seconds on site" stroke="#0369a1" strokeWidth={2} dot connectNulls />
                    )}
                    {metric === "events" && (
                      <Line type="monotone" dataKey="events" name="Events" stroke="#0369a1" strokeWidth={2} dot connectNulls />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Pages</CardTitle>
              <CardDescription>
                {previous
                  ? `Views compared with ${formatDay(previous.periodStart)} – ${formatDay(previous.periodEnd, true)}.`
                  : "Views and bounce for this report. The next filing adds a comparison."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 pr-3 font-medium">Views</th>
                      <th className="py-2 pr-3 font-medium">Previous</th>
                      <th className="py-2 pr-3 font-medium">People</th>
                      <th className="py-2 font-medium">Bounce</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.pages.map((page) => {
                      const earlier = previous?.pages.find((item) => item.name === page.name);
                      const viewChange = changeFromPrevious(earlier?.views ?? null, page.views);
                      return (
                        <tr key={page.name} className="border-b last:border-0">
                          <td className="py-2 pr-3 max-w-md">
                            <span className={page.suspect ? "text-muted-foreground" : ""} title={page.name}>{page.name}</span>
                            {page.broken && <Badge variant="outline" className="ml-2">Broken link</Badge>}
                            {page.suspect && <Badge variant="outline" className="ml-2">Not our site</Badge>}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            {page.views.toLocaleString("en-US")}
                            {viewChange != null && (
                              <span className="ml-2"><Change value={viewChange} /></span>
                            )}
                          </td>
                          <td className="py-2 pr-3">{earlier ? earlier.views.toLocaleString("en-US") : "—"}</td>
                          <td className="py-2 pr-3">{page.activeUsers.toLocaleString("en-US")}</td>
                          <td className="py-2">{formatPercent(page.bounceRate)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function MetricButton({
  current,
  value,
  onSelect,
  children,
}: {
  current: TrendMetric;
  value: TrendMetric;
  onSelect: (value: TrendMetric) => void;
  children: string;
}) {
  return (
    <Button size="sm" variant={current === value ? "default" : "outline"} onClick={() => onSelect(value)}>
      {children}
    </Button>
  );
}

function Metric({
  label,
  value,
  emailChange,
  filedChange,
}: {
  label: string;
  value: string;
  emailChange: number | null;
  filedChange: number | null;
}) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      <div className="mt-1 space-y-0.5">
        <Change value={emailChange} label="in the email" />
        {filedChange != null && <div><Change value={filedChange} label="since last report" /></div>}
      </div>
    </div>
  );
}
