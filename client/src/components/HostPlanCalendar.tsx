import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type HourSlot = { weekday: number; startTime: string; endTime: string };
type PlanDate = { date: string; startTime: string; endTime: string };
type BlockedDate = { date: string; title: string };
type Plan = { hours: HourSlot[]; dates: PlanDate[]; blocked: BlockedDate[] };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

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

function formatTime12(time24: string): string {
  if (!time24) return "";
  const [h, m] = time24.split(":");
  const hour = parseInt(h, 10);
  const hour12 = hour % 12 || 12;
  return `${hour12}:${m} ${hour >= 12 ? "PM" : "AM"}`;
}

export default function HostPlanCalendar({ program }: { program: "food-truck" | "music" }) {
  const { toast } = useToast();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [hours, setHours] = useState<HourSlot[]>([]);
  const [seeded, setSeeded] = useState(false);

  const { data, isLoading, isError } = useQuery<Plan>({
    queryKey: ["/api/media/host-plan", program],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/media/host-plan/${program}`);
      return res.json();
    },
  });

  useEffect(() => {
    if (!data || seeded) return;
    setHours(data.hours);
    setSeeded(true);
  }, [data, seeded]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/media/host-plan", program] });

  const saveHours = useMutation({
    mutationFn: async (next: HourSlot[]) => {
      const res = await apiRequest("PUT", `/api/media/host-plan/${program}/hours`, { hours: next });
      return res.json();
    },
    onSuccess: () => {
      refresh();
      toast({ title: "Hours saved" });
    },
    onError: (err: Error) => toast({ title: "Could not save hours", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" }),
  });

  const toggleDate = useMutation({
    mutationFn: async (date: string) => {
      const next = hours.length ? hours : data?.hours || [];
      await apiRequest("PUT", `/api/media/host-plan/${program}/hours`, { hours: next });
      const res = await apiRequest("POST", `/api/media/host-plan/${program}/dates`, { date });
      return res.json();
    },
    onSuccess: () => refresh(),
    onError: (err: Error) => toast({ title: "That day was not added", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" }),
  });

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (isError || !data) return <p className="text-sm text-destructive">Could not load the planning calendar.</p>;

  const selected = new Map(data.dates.map((row) => [row.date, row]));
  const blocked = new Map(data.blocked.map((row) => [row.date, row.title]));
  const today = todayYmd();
  const months = [cursor, shiftMonth(cursor.year, cursor.month, 1)];
  const hourByDay = new Map((hours.length ? hours : data.hours).map((slot) => [slot.weekday, slot]));

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Set the start and finish for each day of the week. Click a date to host that day, and it uses those hours. Invitations offer the days you pick that fall in the invitation period. A day blocked by an event cannot be picked.
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {WEEKDAYS.map((name, weekday) => {
          const slot = hourByDay.get(weekday) || { weekday, startTime: "", endTime: "" };
          return (
            <div key={name} className="rounded-md border p-2 space-y-1">
              <p className="text-sm font-medium">{name}</p>
              <div className="flex gap-1">
                <Input
                  type="time"
                  value={slot.startTime}
                  aria-label={`${name} start`}
                  onChange={(event) => setHours((current) => current.map((item) => item.weekday === weekday ? { ...item, startTime: event.target.value } : item))}
                />
                <Input
                  type="time"
                  value={slot.endTime}
                  aria-label={`${name} finish`}
                  onChange={(event) => setHours((current) => current.map((item) => item.weekday === weekday ? { ...item, endTime: event.target.value } : item))}
                />
              </div>
            </div>
          );
        })}
      </div>
      <Button type="button" variant="outline" disabled={saveHours.isPending} onClick={() => saveHours.mutate(hours.length ? hours : data.hours)}>
        {saveHours.isPending ? "Saving hours…" : "Save weekday hours"}
      </Button>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{data.dates.length} day{data.dates.length === 1 ? "" : "s"} planned</p>
        <div className="flex gap-1">
          <Button type="button" size="icon" variant="outline" onClick={() => setCursor(shiftMonth(cursor.year, cursor.month, -1))} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button type="button" size="icon" variant="outline" onClick={() => setCursor(shiftMonth(cursor.year, cursor.month, 1))} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {months.map((month) => {
          const label = new Date(month.year, month.month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
          return (
            <div key={label}>
              <p className="text-sm font-semibold mb-2">{label}</p>
              <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground mb-1">
                {SHORT.map((day) => <div key={day}>{day}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {monthCells(month.year, month.month).map((cell, index) => {
                  if (!cell) return <div key={`empty-${label}-${index}`} />;
                  const weekday = new Date(Number(cell.slice(0, 4)), Number(cell.slice(5, 7)) - 1, Number(cell.slice(8))).getDay();
                  const slot = hourByDay.get(weekday);
                  const hasHours = Boolean(slot?.startTime && slot?.endTime);
                  const picked = selected.get(cell);
                  const blockTitle = blocked.get(cell);
                  const past = cell < today;
                  const disabled = past || Boolean(blockTitle) || (!picked && !hasHours);
                  return (
                    <button
                      key={cell}
                      type="button"
                      disabled={disabled || toggleDate.isPending}
                      title={blockTitle ? `Blocked by ${blockTitle}` : picked ? `${formatTime12(picked.startTime)}–${formatTime12(picked.endTime)}` : hasHours ? `${formatTime12(slot!.startTime)}–${formatTime12(slot!.endTime)}` : "Set this weekday's hours first"}
                      onClick={() => toggleDate.mutate(cell)}
                      className={`aspect-square rounded-md text-sm ${
                        blockTitle
                          ? "bg-amber-100 text-amber-900 cursor-not-allowed"
                          : past
                            ? "text-muted-foreground/40"
                            : picked
                              ? "bg-primary text-primary-foreground font-semibold"
                              : hasHours
                                ? "border hover:bg-accent"
                                : "text-muted-foreground/40"
                      }`}
                      data-testid={`button-plan-${program}-${cell}`}
                    >
                      {Number(cell.slice(-2))}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
