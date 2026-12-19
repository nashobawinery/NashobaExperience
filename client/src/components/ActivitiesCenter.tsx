import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Music, UtensilsCrossed, CalendarDays } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { PageIntro } from "@/components/PageIntro";
import { PlanningWalkthrough } from "@/components/PlanningWalkthrough";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type HourSlot = { weekday: number; startTime: string; endTime: string };
type Timed = { date: string; startTime: string; endTime: string | null };
type Booked = Timed & { id: number; title: string; location: string | null };
type Planned = { date: string; startTime: string; endTime: string };
type ActivityEvent = Booked & { blockMusic: boolean; blockFoodTrucks: boolean };
type Check = { severity: "conflict" | "notice" | "open"; date: string; kind: string; message: string };
type Activities = {
  musicHours: HourSlot[];
  foodTruckHours: HourSlot[];
  musicPlan: Planned[];
  foodTruckPlan: Planned[];
  musicBooked: Booked[];
  foodTruckBooked: Booked[];
  events: ActivityEvent[];
  checks: Check[];
};

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function todayYmd(): string {
  const now = new Date();
  return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function shiftMonth(year: number, month: number, delta: number) {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month - 1, 1);
  const days = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let day = 1; day <= days; day++) cells.push(ymd(year, month, day));
  return cells;
}

function weekdayOf(date: string): number {
  return new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8))).getDay();
}

function formatLong(date: string): string {
  return new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8))).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatTime12(time24: string | null | undefined): string {
  if (!time24) return "";
  const [h, m] = time24.split(":");
  const hour = parseInt(h, 10);
  const hour12 = hour % 12 || 12;
  return `${hour12}:${m} ${hour >= 12 ? "PM" : "AM"}`;
}

function hoursLabel(start: string | null | undefined, end: string | null | undefined): string {
  if (!start) return "";
  return end ? `${formatTime12(start)}–${formatTime12(end)}` : formatTime12(start);
}

function byDate<T extends { date: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.date) || [];
    list.push(row);
    grouped.set(row.date, list);
  }
  return grouped;
}

export default function ActivitiesCenter({
  canMusic,
  canTrucks,
  canEvents,
  onOpen,
}: {
  canMusic: boolean;
  canTrucks: boolean;
  canEvents: boolean;
  onOpen: (section: "live-music" | "food-trucks" | "special-events") => void;
}) {
  const { toast } = useToast();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [selected, setSelected] = useState(todayYmd());
  const [showMusic, setShowMusic] = useState(true);
  const [showTrucks, setShowTrucks] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [showAllOpen, setShowAllOpen] = useState(false);

  const { data, isLoading, isError } = useQuery<Activities>({
    queryKey: ["/api/media/activities-plan"],
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/activities-plan"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/host-plan"] });
  };

  const togglePlan = useMutation({
    mutationFn: async ({ program, date }: { program: "music" | "food-truck"; date: string }) => {
      const res = await apiRequest("POST", `/api/media/host-plan/${program}/dates`, { date });
      return res.json();
    },
    onSuccess: () => refresh(),
    onError: (err: Error) => toast({ title: "That day was not changed", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" }),
  });

  const musicByDate = useMemo(() => byDate(data?.musicBooked || []), [data]);
  const trucksByDate = useMemo(() => byDate(data?.foodTruckBooked || []), [data]);
  const eventsByDate = useMemo(() => byDate(data?.events || []), [data]);
  const musicPlanByDate = useMemo(() => new Map((data?.musicPlan || []).map((row) => [row.date, row])), [data]);
  const truckPlanByDate = useMemo(() => new Map((data?.foodTruckPlan || []).map((row) => [row.date, row])), [data]);
  const musicBlockByDate = useMemo(() => {
    const blocked = new Map<string, string>();
    for (const event of data?.events || []) if (event.blockMusic && !blocked.has(event.date)) blocked.set(event.date, event.title);
    return blocked;
  }, [data]);
  const truckBlockByDate = useMemo(() => {
    const blocked = new Map<string, string>();
    for (const event of data?.events || []) if (event.blockFoodTrucks && !blocked.has(event.date)) blocked.set(event.date, event.title);
    return blocked;
  }, [data]);

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) return <p className="text-sm text-destructive">Could not load the activities calendar.</p>;

  const today = todayYmd();
  const conflicts = data.checks.filter((check) => check.severity === "conflict");
  const notices = data.checks.filter((check) => check.severity === "notice");
  const open = data.checks.filter((check) => check.severity === "open");
  const visibleOpen = showAllOpen ? open : open.slice(0, 6);
  const conflictDates = new Set(conflicts.map((check) => check.date));
  const label = new Date(cursor.year, cursor.month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const dayMusic = musicByDate.get(selected) || [];
  const dayTrucks = trucksByDate.get(selected) || [];
  const dayEvents = eventsByDate.get(selected) || [];
  const dayMusicPlan = musicPlanByDate.get(selected);
  const dayTruckPlan = truckPlanByDate.get(selected);
  const musicBlock = musicBlockByDate.get(selected);
  const truckBlock = truckBlockByDate.get(selected);
  const weekday = weekdayOf(selected);
  const musicHours = data.musicHours.find((slot) => slot.weekday === weekday);
  const truckHours = data.foodTruckHours.find((slot) => slot.weekday === weekday);

  const chooseDate = (date: string) => {
    setSelected(date);
    setCursor({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
  };

  return (
    <div className="space-y-4">
      <PlanningWalkthrough />
      <PageIntro
        title="Activities"
        purpose="This page is the shared calendar. It shows live music, food trucks, and special events on the same month so you can see what shares a day and what still needs a decision. Musicians, vendors, invitations, and the event form stay in their own sections."
        steps={[
          "Use Music, Food trucks, and Events to show or hide each layer. A filled mark is booked. An outline is planned and still needs someone. A red border is a conflict.",
          "Click a day. The panel lists who is booked, what is only planned, and whether an event blocks music or food trucks.",
          "Host music or a food truck to add that day to its plan. Take it off the plan if it should no longer be offered. Set the weekday hours on that section’s Planning tab first.",
          "Open Live Music, Food Trucks, or Special Events to invite someone, approve a date, or edit the event. A change there shows up here.",
        ]}
      />
      <div className="flex flex-wrap gap-2">
        {canMusic && (
          <Button type="button" variant="outline" onClick={() => onOpen("live-music")} data-testid="button-open-live-music">
            <Music className="mr-2 h-4 w-4" /> Live Music
          </Button>
        )}
        {canTrucks && (
          <Button type="button" variant="outline" onClick={() => onOpen("food-trucks")} data-testid="button-open-food-trucks">
            <UtensilsCrossed className="mr-2 h-4 w-4" /> Food Trucks
          </Button>
        )}
        {canEvents && (
          <Button type="button" variant="outline" onClick={() => onOpen("special-events")} data-testid="button-open-special-events">
            <CalendarDays className="mr-2 h-4 w-4" /> Special Events
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">{conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}</Badge>
        <Badge variant="secondary">{open.length} open day{open.length === 1 ? "" : "s"}</Badge>
        <Badge variant="secondary">{notices.length} note{notices.length === 1 ? "" : "s"}</Badge>
      </div>

      {conflicts.length > 0 && (
        <div className="space-y-2">
          {conflicts.map((check) => (
            <button key={`${check.kind}-${check.date}-${check.message}`} type="button" onClick={() => chooseDate(check.date)} className="block w-full rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-left text-sm">
              {check.message}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.8fr)]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Button type="button" size="icon" variant="outline" onClick={() => setCursor(shiftMonth(cursor.year, cursor.month, -1))} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <p className="min-w-36 text-center text-sm font-semibold">{label}</p>
              <Button type="button" size="icon" variant="outline" onClick={() => setCursor(shiftMonth(cursor.year, cursor.month, 1))} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button type="button" size="sm" variant={showMusic ? "default" : "outline"} onClick={() => setShowMusic((value) => !value)}>Music</Button>
              <Button type="button" size="sm" variant={showTrucks ? "default" : "outline"} onClick={() => setShowTrucks((value) => !value)}>Food trucks</Button>
              <Button type="button" size="sm" variant={showEvents ? "default" : "outline"} onClick={() => setShowEvents((value) => !value)}>Events</Button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
            {SHORT.map((day) => <div key={day}>{day}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthCells(cursor.year, cursor.month).map((cell, index) => {
              if (!cell) return <div key={`empty-${index}`} />;
              const music = (showMusic && (musicByDate.has(cell) || musicPlanByDate.has(cell))) || false;
              const trucks = (showTrucks && (trucksByDate.has(cell) || truckPlanByDate.has(cell))) || false;
              const events = (showEvents && eventsByDate.has(cell)) || false;
              const musicBooked = musicByDate.has(cell);
              const truckBooked = trucksByDate.has(cell);
              return (
                <button
                  key={cell}
                  type="button"
                  onClick={() => setSelected(cell)}
                  className={`min-h-16 rounded-md border p-1 text-left text-xs ${cell === selected ? "border-primary ring-1 ring-primary" : conflictDates.has(cell) ? "border-destructive" : "border-border"} ${cell === today ? "bg-muted/50" : ""}`}
                  data-testid={`button-activity-${cell}`}
                >
                  <span className="font-medium">{Number(cell.slice(-2))}</span>
                  <span className="mt-1 flex flex-col gap-0.5">
                    {music && <span className={`truncate rounded px-1 ${musicBooked ? "bg-primary text-primary-foreground" : "border"}`}>Music</span>}
                    {trucks && <span className={`truncate rounded px-1 ${truckBooked ? "bg-amber-800 text-white" : "border border-amber-800 text-amber-900"}`}>Truck</span>}
                    {events && <span className="truncate rounded bg-[#C9A961]/30 px-1">{(eventsByDate.get(cell) || [])[0]?.title}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">Filled marks are booked. Outlined marks are planned and still open. A red border is a conflict.</p>
        </div>

        <Card>
          <CardContent className="space-y-4 p-4">
            <div>
              <p className="font-semibold">{formatLong(selected)}</p>
              <p className="text-xs text-muted-foreground">{WEEKDAYS[weekday]} hours come from each section’s Planning tab.</p>
            </div>

            {canMusic && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Music</p>
                {dayMusic.length > 0 ? dayMusic.map((row) => (
                  <p key={row.id} className="text-sm">{row.title} · {hoursLabel(row.startTime, row.endTime)}</p>
                )) : dayMusicPlan ? (
                  <p className="text-sm text-muted-foreground">Planned {hoursLabel(dayMusicPlan.startTime, dayMusicPlan.endTime)}. No musician booked yet.</p>
                ) : musicBlock ? (
                  <p className="text-sm text-muted-foreground">Blocked by {musicBlock}.</p>
                ) : (
                  <p className="text-sm text-muted-foreground">{musicHours?.startTime ? `Not on the plan. ${WEEKDAYS[weekday]} is ${hoursLabel(musicHours.startTime, musicHours.endTime)}.` : `Set ${WEEKDAYS[weekday]} hours in Live Music before adding this day.`}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="button" size="sm" variant="outline" disabled={togglePlan.isPending || Boolean(musicBlock && !dayMusicPlan)} onClick={() => togglePlan.mutate({ program: "music", date: selected })}>
                    {dayMusicPlan ? "Take music off the plan" : "Host music this day"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => onOpen("live-music")}>Open Live Music</Button>
                </div>
              </div>
            )}

            {canTrucks && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Food trucks</p>
                {dayTrucks.length > 0 ? dayTrucks.map((row) => (
                  <p key={row.id} className="text-sm">{row.title} · {hoursLabel(row.startTime, row.endTime)}</p>
                )) : dayTruckPlan ? (
                  <p className="text-sm text-muted-foreground">Planned {hoursLabel(dayTruckPlan.startTime, dayTruckPlan.endTime)}. No vendor booked yet.</p>
                ) : truckBlock ? (
                  <p className="text-sm text-muted-foreground">Blocked by {truckBlock}.</p>
                ) : (
                  <p className="text-sm text-muted-foreground">{truckHours?.startTime ? `Not on the plan. ${WEEKDAYS[weekday]} is ${hoursLabel(truckHours.startTime, truckHours.endTime)}.` : `Set ${WEEKDAYS[weekday]} hours in Food Trucks before adding this day.`}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="button" size="sm" variant="outline" disabled={togglePlan.isPending || Boolean(truckBlock && !dayTruckPlan)} onClick={() => togglePlan.mutate({ program: "food-truck", date: selected })}>
                    {dayTruckPlan ? "Take food trucks off the plan" : "Host a food truck this day"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => onOpen("food-trucks")}>Open Food Trucks</Button>
                </div>
              </div>
            )}

            {canEvents && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Events</p>
                {dayEvents.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No event this day.</p>
                ) : dayEvents.map((event) => (
                  <p key={event.id} className="text-sm">
                    {event.title} · {hoursLabel(event.startTime, event.endTime)}
                    {event.blockMusic ? " · blocks music" : ""}
                    {event.blockFoodTrucks ? " · blocks food trucks" : ""}
                  </p>
                ))}
                <Button type="button" size="sm" variant="ghost" onClick={() => onOpen("special-events")}>Open Special Events</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {(open.length > 0 || notices.length > 0) && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Still to settle</p>
          {visibleOpen.map((check) => (
            <button key={`${check.kind}-${check.date}`} type="button" onClick={() => chooseDate(check.date)} className="block w-full rounded-md border px-3 py-2 text-left text-sm">
              {check.message}
            </button>
          ))}
          {open.length > 6 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllOpen((value) => !value)}>
              {showAllOpen ? "Show fewer open days" : `Show ${open.length - 6} more open days`}
            </Button>
          )}
          {notices.slice(0, 8).map((check) => (
            <button key={`${check.kind}-${check.date}-${check.message}`} type="button" onClick={() => chooseDate(check.date)} className="block w-full rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-left text-sm text-amber-950">
              {check.message}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
