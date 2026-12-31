import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, Loader2 } from "lucide-react";
import type { MarketingLever, MarketingPlan, MarketingQuarter } from "@shared/marketing-program";
import { PromotionsSection } from "./MarketingPromotions";

type MonthTotal = {
  year: number;
  month: number;
  toast: number;
  shopify: number;
  wholesale: number;
  other: number;
  total: number;
};

type Overview = {
  asOf: string;
  baselineYear: number;
  goalYear: number;
  baselineOpen: boolean;
  baseline: number;
  baselineDays: number;
  baselineDaysExpected: number;
  incompleteMonths: string[];
  baselineComplete: boolean;
  priorYear: number;
  baselineChannels: { toast: number; shopify: number; wholesale: number; other: number };
  target: number;
  growthTargetPct: number;
  goalYearTotal: number;
  gap: number;
  samePeriodBaseline: number;
  months: MonthTotal[];
};

type Tracking = {
  campaigns: Array<{
    id: number;
    channel: string;
    message: string;
    status: string;
    result: string;
    reach: number;
    clicks: number;
    conversions: number;
  }>;
  totals: { reach: number; clicks: number; conversions: number };
  calendar: Array<{ id: number; date: string; channel: string; title: string; status: string }>;
  scorecard: { periodLabel: string; insights: string; metrics: string } | null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dollars(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function monthTotal(months: MonthTotal[], year: number, month: number) {
  return months.find((row) => row.year === year && row.month === month)?.total || 0;
}

export default function Marketing() {
  const [section, setSection] = useState<"revenue" | "tracking" | "promotions" | "plan">("revenue");

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <Link href="/">
            <Button variant="ghost" size="icon" aria-label="Back to the hub">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold">Marketing</h1>
            <p className="text-sm text-muted-foreground">
              Revenue, tracking, the 2027 promotional calendar, and the plan to grow revenue by 25%.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b pb-2">
          {([
            ["revenue", "Revenue"],
            ["tracking", "Tracking"],
            ["promotions", "Promotions"],
            ["plan", "Plan"],
          ] as const).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              variant={section === id ? "default" : "ghost"}
              onClick={() => setSection(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        {section === "revenue" && <RevenueSection />}
        {section === "tracking" && <TrackingSection />}
        {section === "promotions" && <PromotionsSection onOpenTracking={() => setSection("tracking")} />}
        {section === "plan" && <PlanSection />}
      </div>
    </div>
  );
}

function RevenueSection() {
  const { data, isLoading, error } = useQuery<Overview>({
    queryKey: ["/api/marketing/overview"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/marketing/overview");
      return res.json();
    },
  });

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !data) return <p className="text-sm">Revenue could not be assessed.</p>;

  const paceTarget = data.samePeriodBaseline * (1 + data.growthTargetPct / 100);
  const coverage = data.baselineComplete
    ? `${data.baselineYear} has a revenue record for every day through ${data.asOf}.`
    : `${data.baselineYear} has revenue recorded for ${data.baselineDays} of ${data.baselineDaysExpected} days. The ${data.growthTargetPct}% goal uses only what is recorded, so it will rise as the missing days are filled.`;
  const assessment = data.baselineOpen
    ? `${data.baselineYear} has recorded ${dollars(data.baseline)} so far. A ${data.growthTargetPct}% increase on that record means ${data.goalYear} needs ${dollars(data.target)}. ${coverage}`
    : data.goalYearTotal >= data.target
      ? `${data.goalYear} has reached the ${data.growthTargetPct}% goal.`
      : `${data.goalYear} has recorded ${dollars(data.goalYearTotal)}. The goal is ${dollars(data.target)}, so ${dollars(data.gap)} remains. Through this date last year the pace target is ${dollars(paceTarget)}.`;

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-2">
        <h2 className="text-lg font-semibold">{data.goalYear} revenue goal</h2>
        <p className="text-sm">{assessment}</p>
        <div className="grid gap-3 sm:grid-cols-3 pt-2">
          <Figure label={`${data.baselineYear} recorded`} value={dollars(data.baseline)} />
          <Figure label={`${data.goalYear} goal`} value={dollars(data.target)} />
          <Figure label={`${data.goalYear} recorded`} value={dollars(data.goalYearTotal)} />
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h2 className="text-lg font-semibold">Where {data.baselineYear} revenue came from</h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <Figure label="Toast" value={dollars(data.baselineChannels.toast)} />
          <Figure label="Shopify" value={dollars(data.baselineChannels.shopify)} />
          <Figure label="Wholesale" value={dollars(data.baselineChannels.wholesale)} />
          <Figure label="Other" value={dollars(data.baselineChannels.other)} />
        </div>
        {!data.baselineComplete && data.incompleteMonths.length > 0 && (
          <p className="text-sm text-amber-800">
            Incomplete months: {data.incompleteMonths.join(", ")}.
          </p>
        )}
        <Link href="/command-center?section=daily-revenue" className="text-sm text-primary underline underline-offset-4">
          Open daily revenue
        </Link>
      </Card>

      <Card className="p-4 space-y-3 overflow-x-auto">
        <h2 className="text-lg font-semibold">Month by month</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-3 font-medium">Month</th>
              <th className="py-1 pr-3 font-medium">{data.baselineYear}</th>
              <th className="py-1 pr-3 font-medium">{data.goalYear}</th>
              <th className="py-1 font-medium">{data.goalYear} pace</th>
            </tr>
          </thead>
          <tbody>
            {MONTHS.map((label, index) => {
              const baseline = monthTotal(data.months, data.baselineYear, index + 1);
              const goal = monthTotal(data.months, data.goalYear, index + 1);
              return (
                <tr key={label} className="border-t">
                  <td className="py-1 pr-3">{label}</td>
                  <td className="py-1 pr-3">{dollars(baseline)}</td>
                  <td className="py-1 pr-3">{dollars(goal)}</td>
                  <td className="py-1">{dollars(baseline * (1 + data.growthTargetPct / 100))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function TrackingSection() {
  const { data, isLoading, error } = useQuery<Tracking>({
    queryKey: ["/api/marketing/tracking"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/marketing/tracking");
      return res.json();
    },
  });

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !data) return <p className="text-sm">Marketing tracking could not be opened.</p>;

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-2">
        <h2 className="text-lg font-semibold">What the campaigns recorded</h2>
        <p className="text-sm text-muted-foreground">
          Reach, clicks, and conversions come from the campaigns already logged. A sale is counted here only when someone entered it on the campaign.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Figure label="Reach" value={data.totals.reach.toLocaleString("en-US")} />
          <Figure label="Clicks" value={data.totals.clicks.toLocaleString("en-US")} />
          <Figure label="Conversions" value={data.totals.conversions.toLocaleString("en-US")} />
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h2 className="text-lg font-semibold">Recent campaigns</h2>
        {data.campaigns.length === 0 ? (
          <p className="text-sm text-muted-foreground">No campaigns are logged yet.</p>
        ) : (
          <div className="space-y-3">
            {data.campaigns.map((campaign) => (
              <div key={campaign.id} className="border-t pt-2">
                <p className="text-sm font-medium">{campaign.channel} · {campaign.status}</p>
                <p className="text-sm whitespace-pre-wrap">{campaign.message || "No message recorded."}</p>
                <p className="text-xs text-muted-foreground">
                  Reach {campaign.reach} · Clicks {campaign.clicks} · Conversions {campaign.conversions}
                  {campaign.result ? ` · ${campaign.result}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/command-center?section=rcc-campaigns" className="text-primary underline underline-offset-4">Revenue campaigns</Link>
          <Link href="/command-center?section=sms-campaigns" className="text-primary underline underline-offset-4">SMS campaigns</Link>
          <Link href="/command-center?section=scorecard" className="text-primary underline underline-offset-4">Scorecard</Link>
          <Link href="/command-center?section=google-analytics" className="text-primary underline underline-offset-4">Website reports</Link>
        </div>
      </Card>

      <Card className="p-4 space-y-2">
        <h2 className="text-lg font-semibold">Coming up</h2>
        {data.calendar.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is on the content calendar yet.</p>
        ) : (
          data.calendar.map((item) => (
            <p key={item.id} className="text-sm">
              {item.date} · {item.channel} · {item.title} · {item.status}
            </p>
          ))
        )}
        <Link href="/command-center?section=content-calendar" className="text-sm text-primary underline underline-offset-4">
          Open the content calendar
        </Link>
      </Card>

      {data.scorecard && (
        <Card className="p-4 space-y-2">
          <h2 className="text-lg font-semibold">Latest scorecard · {data.scorecard.periodLabel}</h2>
          <p className="text-sm whitespace-pre-wrap">{data.scorecard.insights || "No insights were saved with this scorecard."}</p>
        </Card>
      )}
    </div>
  );
}

function PlanSection() {
  const { data, isLoading, error } = useQuery<MarketingPlan>({
    queryKey: ["/api/marketing/plan"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/marketing/plan");
      return res.json();
    },
  });

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  if (error || !data) return <p className="text-sm">The marketing plan could not be opened.</p>;
  return <PlanForm initial={data} />;
}

function PlanForm({ initial }: { initial: MarketingPlan }) {
  const [plan, setPlan] = useState(initial);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setPlan(initial);
  }, [initial]);

  const save = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/marketing/plan", plan);
      return res.json() as Promise<MarketingPlan>;
    },
    onSuccess: (saved) => {
      setPlan(saved);
      setNotice("Plan saved.");
      queryClient.invalidateQueries({ queryKey: ["/api/marketing/plan"] });
      queryClient.invalidateQueries({ queryKey: ["/api/marketing/overview"] });
    },
    onError: (error: Error) => setNotice(error.message.replace(/^\d+:\s*/, "")),
  });

  const updateLever = (id: string, patch: Partial<MarketingLever>) => {
    setPlan((current) => ({
      ...current,
      levers: current.levers.map((lever) => (lever.id === id ? { ...lever, ...patch } : lever)),
    }));
  };

  const updateQuarter = (quarter: string, focus: string) => {
    setPlan((current) => ({
      ...current,
      quarters: current.quarters.map((item: MarketingQuarter) => (item.quarter === quarter ? { ...item, focus } : item)),
    }));
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-2">
        <h2 className="text-lg font-semibold">2027 plan</h2>
        <p className="text-sm">
          Grow revenue by {plan.growthTargetPct}% over 2026. The work is to delight the people who already cross the street for Nashoba, and to give them a story they can tell.
        </p>
      </Card>

      <Card className="p-4 space-y-3">
        <Field label="Who this is for" value={plan.tribe} onChange={(tribe) => setPlan({ ...plan, tribe })} />
        <Field label="The promise" value={plan.promise} onChange={(promise) => setPlan({ ...plan, promise })} />
        <Field label="What people should remark on" value={plan.remarkable} onChange={(remarkable) => setPlan({ ...plan, remarkable })} />
        <Field label="What we will not do" value={plan.willNot} onChange={(willNot) => setPlan({ ...plan, willNot })} />
      </Card>

      <Card className="p-4 space-y-4">
        <h2 className="text-lg font-semibold">Four ways to the 25%</h2>
        {plan.levers.map((lever) => (
          <div key={lever.id} className="space-y-2 border-t pt-3">
            <p className="text-sm font-medium">{lever.title}</p>
            <p className="text-sm text-muted-foreground">{lever.aim}</p>
            <div className="flex flex-wrap gap-2">
              {([
                ["not_started", "Not started"],
                ["underway", "Underway"],
                ["working", "Working"],
              ] as const).map(([status, label]) => (
                <Button
                  key={status}
                  type="button"
                  size="sm"
                  variant={lever.status === status ? "default" : "outline"}
                  onClick={() => updateLever(lever.id, { status })}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Textarea
              value={lever.note}
              onChange={(event) => updateLever(lever.id, { note: event.target.value })}
              placeholder="What is happening on this."
              rows={2}
            />
          </div>
        ))}
      </Card>

      <Card className="p-4 space-y-3">
        <h2 className="text-lg font-semibold">The year</h2>
        {plan.quarters.map((quarter) => (
          <Field
            key={quarter.quarter}
            label={quarter.quarter}
            value={quarter.focus}
            onChange={(focus) => updateQuarter(quarter.quarter, focus)}
          />
        ))}
      </Card>

      {notice && <p className="text-sm">{notice}</p>}
      <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? "Saving…" : "Save the plan"}
      </Button>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold">{value}</p>
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Textarea value={value} onChange={(event) => onChange(event.target.value)} rows={3} />
    </div>
  );
}
