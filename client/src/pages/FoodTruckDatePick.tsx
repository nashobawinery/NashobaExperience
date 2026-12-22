import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle, UtensilsCrossed } from "lucide-react";

type DateSlot = { date: string; taken: boolean; mine?: boolean; startTime: string; endTime: string; hoursLabel: string };

type PublicDatePick = {
  truckName: string;
  status: string;
  selectedDate: string | null;
  bookedDates?: string[];
  preferredDates: string[];
  permitAcknowledged: boolean;
  letter?: string;
  season: { location: string; startDate: string; endDate: string };
  dates: DateSlot[];
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatLong(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthsCovered(dates: string[]): { year: number; month: number; label: string }[] {
  const keys = Array.from(new Set(dates.map((date) => date.slice(0, 7)))).sort();
  return keys.map((key) => {
    const [year, month] = key.split("-").map(Number);
    return {
      year,
      month,
      label: new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    };
  });
}

function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month - 1, 1);
  const days = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let day = 1; day <= days; day++) cells.push(ymd(year, month, day));
  return cells;
}

export default function FoodTruckDatePick() {
  const params = useParams<{ token: string }>();
  const token = params.token || "";
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [loadedToken, setLoadedToken] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const { data, isLoading, isError, error } = useQuery<PublicDatePick>({
    queryKey: [`/api/public/food-truck-date-pick/${token}`],
    enabled: token.length > 0,
  });

  useEffect(() => {
    if (!data || loadedToken === token) return;
    const open = new Set(data.dates.filter((slot) => !slot.taken).map((slot) => slot.date));
    setSelected(data.preferredDates.filter((date) => open.has(date)));
    setAgreed(data.permitAcknowledged);
    setLoadedToken(token);
  }, [data, loadedToken, token]);

  const submitMutation = useMutation({
    mutationFn: async (dates: string[]) => {
      const res = await apiRequest("POST", `/api/public/food-truck-date-pick/${token}`, {
        dates,
        permitAcknowledged: true,
      });
      return res.json() as Promise<PublicDatePick>;
    },
    onSuccess: (saved) => {
      const open = new Set(saved.dates.filter((slot) => !slot.taken).map((slot) => slot.date));
      setSelected(saved.preferredDates.filter((date) => open.has(date)));
      setAgreed(true);
      setJustSaved(true);
      queryClient.setQueryData([`/api/public/food-truck-date-pick/${token}`], saved);
      toast({ title: "Dates sent", description: "We will email you for each date you are scheduled." });
    },
    onError: (err: Error) => toast({ title: "Could not send those dates", description: err.message, variant: "destructive" }),
  });

  const offered = new Map((data?.dates || []).map((slot) => [slot.date, slot]));

  const toggle = (date: string) => {
    const slot = offered.get(date);
    if (!slot || slot.taken || slot.mine) return;
    setSelected((prev) => prev.includes(date) ? prev.filter((item) => item !== date) : [...prev, date]);
    setJustSaved(false);
  };

  return (
    <div className="min-h-screen bg-background pb-12">
      <header className="border-b bg-card">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-3">
          <UtensilsCrossed className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-xl font-serif font-semibold">Food truck dates</h1>
            <p className="text-sm text-muted-foreground">Nashoba Valley Winery</p>
          </div>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 pt-6 space-y-4">
        {isLoading && <Skeleton className="h-72 w-full" />}
        {isError && (
          <Card className="p-8 text-center">
            <p className="font-medium">This invitation is not valid</p>
            <p className="text-sm text-muted-foreground mt-2">{error instanceof Error ? error.message.replace(/^\d+:\s*/, "") : "Ask Nashoba Valley Winery to send a new link."}</p>
          </Card>
        )}
        {data && data.status === "approved" && (
          <Card>
            <CardContent className="p-6 space-y-2">
              <CheckCircle className="w-8 h-8 text-primary" />
              <h2 className="text-lg font-semibold">You're booked, {data.truckName}</h2>
              {(data.bookedDates && data.bookedDates.length > 0 ? data.bookedDates : data.selectedDate ? [data.selectedDate] : []).map((date) => {
                const slot = offered.get(date);
                return (
                  <p key={date}>
                    {formatLong(date)}
                    {slot?.hoursLabel ? ` · ${slot.hoursLabel}` : ""}
                  </p>
                );
              })}
              {(!data.bookedDates || data.bookedDates.length === 0) && !data.selectedDate && (
                <p>Your date is on the food truck schedule.</p>
              )}
              <p className="text-sm text-muted-foreground">Dates that are not assigned to another food truck stay open below. We will email you if you are scheduled.</p>
            </CardContent>
          </Card>
        )}
        {data && (
          <>
            <Card>
              <CardContent className="p-5 text-sm leading-relaxed whitespace-pre-wrap">{data.letter}</CardContent>
            </Card>
            {data.dates.length === 0 ? (
              <Card className="p-6 text-center text-sm text-muted-foreground">There are no open dates on this invitation.</Card>
            ) : (
              <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (agreed) submitMutation.mutate(selected); }}>
                <div className="grid gap-4 md:grid-cols-2">
                  {monthsCovered(data.dates.map((slot) => slot.date)).map((month) => (
                    <Card key={month.label}>
                      <CardContent className="p-4">
                        <h2 className="text-sm font-semibold mb-3">{month.label}</h2>
                        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground mb-1">
                          {WEEKDAYS.map((label) => <div key={label}>{label}</div>)}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {monthCells(month.year, month.month).map((cell, index) => {
                            if (!cell) return <div key={`empty-${month.label}-${index}`} />;
                            const slot = offered.get(cell);
                            if (!slot) return <div key={cell} className="aspect-square flex items-center justify-center text-sm text-muted-foreground/40">{Number(cell.slice(-2))}</div>;
                            const highlighted = selected.includes(cell);
                            return (
                              <button
                                key={cell}
                                type="button"
                                disabled={slot.taken || slot.mine}
                                title={slot.taken ? "Already booked" : slot.mine ? "You're booked this day" : `${formatLong(cell)} · ${slot.hoursLabel}`}
                                onClick={() => toggle(cell)}
                                className={`aspect-square rounded-md text-sm ${slot.taken ? "bg-muted text-muted-foreground cursor-not-allowed" : slot.mine ? "bg-primary/20 text-primary font-semibold cursor-default" : highlighted ? "bg-primary text-primary-foreground font-semibold" : "border hover:bg-accent"}`}
                              >
                                {Number(cell.slice(-2))}
                              </button>
                            );
                          })}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">
                  {selected.length === 0
                    ? "Click the days you can come. Only the open days on this invitation can be chosen."
                    : selected.slice().sort().map((date) => `${formatLong(date)} (${offered.get(date)?.hoursLabel || ""})`).join("; ")}
                </p>
                <p className="text-sm">Submitting these dates is a notice of availability, not a confirmation. We will email you if you are scheduled.</p>
                <Card>
                  <CardContent className="p-5 space-y-3 text-sm">
                    <h2 className="font-semibold">Nashoba Board of Health permit</h2>
                    <p className="text-muted-foreground">Food Truck Friday is 4:00 PM to 7:00 PM. Saturday is 11:00 AM to 6:30 PM. Sunday is 11:00 AM to 5:30 PM. An annual permit running through October 31 may be sent before your first date. Every other permit must be on file 30 days before, or that date is removed.</p>
                    <label className="flex items-start gap-3">
                      <Checkbox checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} data-testid="checkbox-permit-agreement" />
                      <span>I will have a valid Nashoba Board of Health food permit on file by the deadline for any date I am scheduled.</span>
                    </label>
                  </CardContent>
                </Card>
                <Button type="submit" disabled={selected.length === 0 || !agreed || submitMutation.isPending}>
                  {justSaved || data.status === "submitted" || data.status === "approved" ? "Update my dates" : "Submit my dates"}
                </Button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
