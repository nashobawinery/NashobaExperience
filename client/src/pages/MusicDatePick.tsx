import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle, ExternalLink, Music } from "lucide-react";

type DateSlot = { date: string; taken: boolean; mine?: boolean };

type PublicDatePick = {
  musicianName: string;
  status: string;
  selectedDate: string | null;
  bookedDates?: string[];
  preferredDates: string[];
  licensingAcknowledged: boolean;
  season: {
    location: string;
    startTime: string;
    endTime: string;
    feeCents: number;
    startDate: string;
    endDate: string;
    daysLabel: string;
  };
  dates: DateSlot[];
  letter?: string;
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

function formatMonthDay(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime12(time24: string): string {
  const [h, m] = time24.split(":");
  const hour = parseInt(h, 10);
  const ampm = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${m} ${ampm}`;
}

function formatFee(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars.toFixed(0)}` : `$${dollars.toFixed(2)}`;
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthsCovered(startDate: string, endDate: string): { year: number; month: number; label: string }[] {
  const [startYear, startMonth] = startDate.split("-").map(Number);
  const [endYear, endMonth] = endDate.split("-").map(Number);
  const months: { year: number; month: number; label: string }[] = [];
  let year = startYear;
  let month = startMonth;
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push({
      year,
      month,
      label: new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export default function MusicDatePick() {
  const params = useParams<{ token: string }>();
  const token = params.token || "";
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [loadedToken, setLoadedToken] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const { data, isLoading, isError, error } = useQuery<PublicDatePick>({
    queryKey: [`/api/public/music-date-pick/${token}`],
    enabled: token.length > 0,
  });

  useEffect(() => {
    if (!data || loadedToken === token) return;
    const open = new Set(data.dates.filter((slot) => !slot.taken).map((slot) => slot.date));
    setSelected(data.preferredDates.filter((date) => open.has(date)));
    setAgreed(data.licensingAcknowledged);
    setLoadedToken(token);
  }, [data, loadedToken, token]);

  const submitMutation = useMutation({
    mutationFn: async (dates: string[]) => {
      const res = await apiRequest("POST", `/api/public/music-date-pick/${token}`, {
        dates,
        licensingAcknowledged: true,
      });
      return res.json() as Promise<PublicDatePick>;
    },
    onSuccess: (saved) => {
      const open = new Set(saved.dates.filter((slot) => !slot.taken).map((slot) => slot.date));
      setSelected(saved.preferredDates.filter((date) => open.has(date)));
      setAgreed(true);
      setJustSaved(true);
      queryClient.setQueryData([`/api/public/music-date-pick/${token}`], saved);
      toast({ title: "Dates sent", description: "We will email you for each date you are booked." });
    },
    onError: (err: Error) => toast({ title: "Could not send those dates", description: err.message, variant: "destructive" }),
  });

  const season = data?.season;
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
          <Music className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-xl font-serif font-semibold" data-testid="text-date-pick-title">This winter's music program</h1>
            <p className="text-sm text-muted-foreground">Nashoba Valley Winery</p>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-6 space-y-4">
        {isLoading && (
          <div className="space-y-3">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        )}

        {isError && (
          <Card className="p-8 text-center">
            <p className="font-medium">This invitation is not valid</p>
            <p className="text-sm text-muted-foreground mt-2">
              {error instanceof Error ? error.message.replace(/^\d+:\s*/, "") : "Ask Nashoba Valley Winery to send a new link."}
            </p>
          </Card>
        )}

        {data && season && data.status === "approved" && (
          <Card>
            <CardContent className="p-6 space-y-2">
              <CheckCircle className="w-8 h-8 text-primary" />
              <h2 className="text-lg font-semibold">You're booked, {data.musicianName}</h2>
              {(data.bookedDates && data.bookedDates.length > 0 ? data.bookedDates : data.selectedDate ? [data.selectedDate] : []).length > 0 ? (
                (data.bookedDates && data.bookedDates.length > 0 ? data.bookedDates : [data.selectedDate!]).map((date) => (
                  <p key={date} data-testid="text-booked-date">{formatLong(date)}</p>
                ))
              ) : (
                <p data-testid="text-booked-date">Your date is on the music schedule.</p>
              )}
              <p className="text-sm text-muted-foreground">
                Dates that are not assigned to another musician stay open below. We will email you if you are scheduled.
              </p>
              <p className="text-sm text-muted-foreground">
                {formatTime12(season.startTime)}–{formatTime12(season.endTime)} · {season.location} · {formatFee(season.feeCents)}
              </p>
              <p className="text-sm text-muted-foreground">
                Please song-check every song you intend to play, and skip requests unless you are sure the song and artist are licensed by BMI or ASCAP.
              </p>
            </CardContent>
          </Card>
        )}

        {data && season && (
          <>
            <Card>
              <CardContent className="p-5 space-y-3 text-sm leading-relaxed">
                {data.letter ? (
                  <p className="whitespace-pre-wrap" data-testid="text-invitation-letter">{data.letter}</p>
                ) : (
                  <>
                    <p>Hi {data.musicianName},</p>
                    <p>
                      We have enjoyed your performances at Nashoba Valley Winery, and we would be delighted to welcome you back.
                    </p>
                    <p>
                      Performances are in the {season.location} on {season.daysLabel}, {formatMonthDay(season.startDate)} through {formatMonthDay(season.endDate)}, from {formatTime12(season.startTime)} to {formatTime12(season.endTime)}. The fee is {formatFee(season.feeCents)}.
                    </p>
                    <p>Highlight every date you are available. We may book more than one of the dates you choose.</p>
                  </>
                )}
                {data.status === "declined" && (
                  <p className="text-muted-foreground">Your last dates were not assigned. Highlight a new set if you are still available.</p>
                )}
                {justSaved && (
                  <p className="text-primary" data-testid="text-dates-saved">We have your dates. You can change them until one is booked.</p>
                )}
              </CardContent>
            </Card>

            {data.dates.length === 0 ? (
              <Card className="p-6 text-center text-sm text-muted-foreground">There are no open dates left in this season.</Card>
            ) : (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!agreed) return;
                  submitMutation.mutate(selected);
                }}
              >
                <div className="grid gap-4 md:grid-cols-3">
                  {monthsCovered(season.startDate, season.endDate).map((month) => (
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
                            if (!slot) {
                              return (
                                <div key={cell} className="aspect-square flex items-center justify-center text-sm text-muted-foreground/40">
                                  {Number(cell.slice(-2))}
                                </div>
                              );
                            }
                            const highlighted = selected.includes(cell);
                            return (
                              <button
                                key={cell}
                                type="button"
                                aria-pressed={highlighted}
                                disabled={slot.taken || slot.mine}
                                title={slot.taken ? "Already booked" : slot.mine ? "You're booked this day" : formatLong(cell)}
                                onClick={() => toggle(cell)}
                                className={`aspect-square rounded-md text-sm ${
                                  slot.taken
                                    ? "bg-muted text-muted-foreground cursor-not-allowed"
                                    : slot.mine
                                      ? "bg-primary/20 text-primary font-semibold cursor-default"
                                      : highlighted
                                        ? "bg-primary text-primary-foreground font-semibold"
                                        : "border hover:bg-accent"
                                }`}
                                data-testid={`checkbox-pick-${cell}`}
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
                    ? "Click the days you can play. You may offer more than one day. A day stays gray only when another musician is already booked."
                    : `${selected.length} ${selected.length === 1 ? "day" : "days"} highlighted. Gray days are assigned to another musician.`}
                </p>
                <p className="text-sm" data-testid="text-availability-notice">
                  Submitting these dates is a notice of availability, not a confirmation. We will email you if you are scheduled.
                </p>

                <Card>
                  <CardContent className="p-5 space-y-3 text-sm leading-relaxed">
                    <h2 className="font-semibold">Our music policy</h2>
                    <p className="text-muted-foreground">
                      Nashoba Valley Winery is licensed by BMI and ASCAP. Please play only music licensed by BMI or ASCAP. Original music you wrote is welcome. We are not licensed for SESAC, so please do not perform SESAC-only songs.
                    </p>
                    <p className="text-muted-foreground">
                      By submitting these dates, you agree that you will song-check every song you intend to play that day, and that you will refrain from taking requests unless you are absolutely sure the song and artist are licensed by BMI or ASCAP.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <Button variant="outline" asChild>
                        <a href="https://www.ascap.com/repertory" target="_blank" rel="noopener noreferrer">
                          Search ASCAP <ExternalLink className="h-3 w-3 ml-1" />
                        </a>
                      </Button>
                      <Button variant="outline" asChild>
                        <a href="https://repertoire.bmi.com/" target="_blank" rel="noopener noreferrer">
                          Search BMI <ExternalLink className="h-3 w-3 ml-1" />
                        </a>
                      </Button>
                    </div>
                    <label className="flex items-start gap-3 pt-1">
                      <Checkbox
                        checked={agreed}
                        onCheckedChange={(value) => setAgreed(value === true)}
                        data-testid="checkbox-licensing-agreement"
                      />
                      <span>
                        I agree to song-check every song I intend to play that day, and I will not take a request unless I am sure the song and artist are licensed by BMI or ASCAP.
                      </span>
                    </label>
                  </CardContent>
                </Card>

                <Button
                  type="submit"
                  disabled={selected.length === 0 || !agreed || submitMutation.isPending}
                  data-testid="button-submit-dates"
                >
                  {data.status === "submitted" || data.status === "approved" || justSaved ? "Update my dates" : "Submit my dates"}
                </Button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month - 1, 1);
  const days = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let day = 1; day <= days; day++) cells.push(ymd(year, month, day));
  return cells;
}
