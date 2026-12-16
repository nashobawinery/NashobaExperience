import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Globe, TrendingDown, TrendingUp, Minus } from "lucide-react";

type WebsitePage = {
  name: string;
  views: number;
  activeUsers: number;
  bounceRate: number;
  suspect: boolean;
  broken: boolean;
};

type WebsiteReport = {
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

function Change({ value }: { value: number | null }) {
  if (value == null) return null;
  const Icon = value < 0 ? TrendingDown : value > 0 ? TrendingUp : Minus;
  const tone = value < 0 ? "text-red-600 dark:text-red-400" : value > 0 ? "text-green-600 dark:text-green-400" : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${tone}`}>
      <Icon className="h-3 w-3" />
      {formatPercent(Math.abs(value))}
    </span>
  );
}

function useLatestWebsiteReport() {
  return useQuery<WebsiteReport[]>({
    queryKey: ["/api/rcc/website-reports"],
  });
}

export function WebsiteReportStrip({ onOpen }: { onOpen: () => void }) {
  const { data } = useLatestWebsiteReport();
  const report = data?.[0];
  if (!report) return null;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3" data-testid="website-report-strip">
      <div className="flex items-start gap-3">
        <Globe className="h-4 w-4 mt-0.5 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">
            Website · {formatDay(report.periodStart)} – {formatDay(report.periodEnd, true)}
          </p>
          <p className="text-sm text-muted-foreground">
            {formatCount(report.activeUsers)} active users
            {report.activeUsersChange != null ? ` · ${report.activeUsersChange < 0 ? "down" : "up"} ${formatPercent(Math.abs(report.activeUsersChange))}` : ""}
            {report.avgEngagementSeconds != null ? ` · ${report.avgEngagementSeconds}s on site` : ""}
          </p>
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={onOpen} data-testid="button-open-website-report">
        View in Campaigns
      </Button>
    </div>
  );
}

export function WebsiteReportCard() {
  const { data, isLoading, isError } = useLatestWebsiteReport();
  const report = data?.[0];

  return (
    <Card data-testid="website-report-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Globe className="h-5 w-5 text-sky-600" />
          Website performance
        </CardTitle>
        <CardDescription>
          Google Analytics emails sent to support@nashobawinery.com land here instead of the support inbox.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading the latest report…</p>
        ) : isError ? (
          <p className="text-sm text-muted-foreground">The website report could not be loaded.</p>
        ) : !report ? (
          <p className="text-sm text-muted-foreground">
            No website report yet. Forward the Google Analytics performance email to support@nashobawinery.com and it will show up here.
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm font-medium" data-testid="website-report-period">
              {formatDay(report.periodStart)} – {formatDay(report.periodEnd, true)}
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Metric label="Active users" value={formatCount(report.activeUsers)} change={report.activeUsersChange} />
              <Metric label="New users" value={formatCount(report.newUsers)} change={report.newUsersChange} />
              <Metric label="Time on site" value={report.avgEngagementSeconds != null ? `${report.avgEngagementSeconds}s` : "—"} change={report.avgEngagementChange} />
              <Metric label="Events" value={formatCount(report.eventCount)} change={report.eventCountChange} />
            </div>
            {report.pages.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 pr-3 font-medium">Views</th>
                      <th className="py-2 pr-3 font-medium">People</th>
                      <th className="py-2 font-medium">Bounce</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.pages.map((page) => (
                      <tr key={page.name} className="border-b last:border-0">
                        <td className="py-2 pr-3">
                          <span className={page.suspect ? "text-muted-foreground" : ""}>{page.name}</span>
                          {page.broken && <Badge variant="outline" className="ml-2">Broken link</Badge>}
                          {page.suspect && <Badge variant="outline" className="ml-2">Not our site</Badge>}
                        </td>
                        <td className="py-2 pr-3">{page.views.toLocaleString("en-US")}</td>
                        <td className="py-2 pr-3">{page.activeUsers.toLocaleString("en-US")}</td>
                        <td className="py-2">{formatPercent(page.bounceRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Compare these visitors with Toast and Shopify for the same days. This report does not say which channel sent them.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Metric({ label, value, change }: { label: string; value: string; change: number | null }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      <Change value={change} />
    </div>
  );
}
