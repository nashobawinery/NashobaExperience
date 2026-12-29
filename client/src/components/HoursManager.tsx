import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { HOURS_HOLIDAYS, HOURS_LOCATIONS, LOCATION_NAMES, dayHours, holidayYears, type HoursBook, type HoursLocation } from "@shared/hours";
import { Plus, Trash2 } from "lucide-react";

const API = "/api/media/hours";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const newId = (p: string) => p + Date.now().toString(36) + Math.floor(Math.random() * 1000);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

export default function HoursManager() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<{ content: HoursBook }>({ queryKey: [API] });
  const [book, setBook] = useState<HoursBook | null>(null);
  const [place, setPlace] = useState<HoursLocation>("winery");
  const [picked, setPicked] = useState(today());
  const [month, setMonth] = useState(today().slice(0, 7));
  useEffect(() => { if (data?.content) setBook(structuredClone(data.content)); }, [data]);
  const save = useMutation({
    mutationFn: async (content: HoursBook) => (await apiRequest("PUT", API, { content })).json(),
    onSuccess: (next) => { queryClient.setQueryData([API], next); toast({ title: "Hours saved" }); },
    onError: (e: Error) => toast({ title: "Hours were not saved", description: e.message.replace(/^\d+: /, ""), variant: "destructive" }),
  });
  const year = Number(today().slice(0, 4));
  const holidays = useMemo(() => holidayYears(year, 2), [year]);
  if (isLoading || !book) return <p className="text-sm text-muted-foreground">{error ? "Hours could not be loaded." : "Loading hours…"}</p>;
  const set = (fn: (x: HoursBook) => void) => setBook((old) => { const next = structuredClone(old!); fn(next); return next; });
  const week = book.week[place];
  const day = picked ? dayHours(book, picked) : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Button disabled={save.isPending} onClick={() => save.mutate(book)} data-testid="button-save-hours-book">Save hours</Button>
        <p className="text-sm text-muted-foreground">This is the central hours record. The website, the Ask box, function scheduling, daily reports, and opening and closing procedures all use it. A private event can still be booked on a closed day after a warning.</p>
      </div>

      <Card className="p-4 space-y-4">
        <h3 className="font-semibold">Usual week</h3>
        <div className="flex gap-2 flex-wrap">
          {HOURS_LOCATIONS.map((id) => <Button key={id} size="sm" variant={place === id ? "default" : "outline"} onClick={() => setPlace(id)}>{LOCATION_NAMES[id]}</Button>)}
        </div>
        <div className="space-y-3">
          {week.map((d, i) => (
            <div key={DAYS[i]} className="grid gap-2 md:grid-cols-[120px_repeat(6,minmax(0,1fr))] items-end border-t pt-3">
              <p className="font-medium">{DAYS[i]}</p>
              <label className="text-sm flex items-center gap-2"><Checkbox checked={d.open} onCheckedChange={(v) => set((x) => { x.week[place][i].open = !!v; })} />Open</label>
              <label className="text-sm">Opens<Input type="time" value={d.start} onChange={(e) => set((x) => { x.week[place][i].start = e.target.value; })} /></label>
              <label className="text-sm">Closes<Input type="time" value={d.end} onChange={(e) => set((x) => { x.week[place][i].end = e.target.value; })} /></label>
              <label className="text-sm flex items-center gap-2"><Checkbox checked={d.food} onCheckedChange={(v) => set((x) => { x.week[place][i].food = !!v; })} />Food offered</label>
              <label className="text-sm">Food from<Input type="time" value={d.foodStart} onChange={(e) => set((x) => { x.week[place][i].foodStart = e.target.value; })} /></label>
              <label className="text-sm">Food until<Input type="time" value={d.foodEnd} onChange={(e) => set((x) => { x.week[place][i].foodEnd = e.target.value; })} /></label>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Holidays, every year</h3>
        <p className="text-sm text-muted-foreground">These dates move from year to year. A check means that location is not open that day.</p>
        <div className="overflow-x-auto">
          <table className="text-sm w-full">
            <thead><tr className="text-left"><th className="py-1 pr-4">Holiday</th><th className="pr-4">This year</th><th className="pr-4">Next year</th>{HOURS_LOCATIONS.map((id) => <th key={id} className="pr-4">{LOCATION_NAMES[id]} closed</th>)}</tr></thead>
            <tbody>
              {(Object.keys(HOURS_HOLIDAYS) as (keyof typeof HOURS_HOLIDAYS)[]).map((key) => (
                <tr key={key} className="border-t">
                  <td className="py-2 pr-4">{HOURS_HOLIDAYS[key]}</td>
                  <td className="pr-4">{holidays.find((h) => h.key === key && h.year === year)?.date}</td>
                  <td className="pr-4">{holidays.find((h) => h.key === key && h.year === year + 1)?.date}</td>
                  {HOURS_LOCATIONS.map((id) => (
                    <td key={id} className="pr-4"><Checkbox checked={!!book.holidays[key]?.[id]} onCheckedChange={(v) => set((x) => { x.holidays[key] = { ...(x.holidays[key] ?? { winery: false, knoll: false, pavilion: false, js: false }), [id]: !!v }; })} aria-label={`${HOURS_HOLIDAYS[key]}, ${LOCATION_NAMES[id]} closed`} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Closures and food seasons</h3>
        <p className="text-sm text-muted-foreground">Use this for J’s winter or summer break, or for the months when The Knoll is closed for food.</p>
        {book.closures.map((c, i) => (
          <div key={c.id} className="flex items-end gap-2 flex-wrap">
            <select className="h-10 rounded-md border px-3 text-sm" value={c.location} onChange={(e) => set((x) => { x.closures[i].location = e.target.value as HoursLocation; })}>{HOURS_LOCATIONS.map((id) => <option key={id} value={id}>{LOCATION_NAMES[id]}</option>)}</select>
            <select className="h-10 rounded-md border px-3 text-sm" value={c.kind} onChange={(e) => set((x) => { x.closures[i].kind = e.target.value as "closed" | "food"; })}><option value="closed">Closed</option><option value="food">Food closed</option></select>
            <label className="text-sm">First day<Input type="date" value={c.from} onChange={(e) => set((x) => { x.closures[i].from = e.target.value; })} /></label>
            <label className="text-sm">Last day<Input type="date" value={c.to} onChange={(e) => set((x) => { x.closures[i].to = e.target.value; })} /></label>
            <label className="text-sm flex-1 min-w-40">Reason<Input value={c.reason} onChange={(e) => set((x) => { x.closures[i].reason = e.target.value; })} /></label>
            <Button size="icon" variant="ghost" aria-label="Remove this closure" onClick={() => set((x) => { x.closures.splice(i, 1); })}><Trash2 className="w-4 h-4" /></Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => set((x) => { x.closures.push({ id: newId("c"), location: "js", from: today(), to: today(), kind: "closed", reason: "winter break" }); })}><Plus className="w-4 h-4 mr-2" />Add a closure</Button>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">One date</h3>
        <div className="flex gap-2 flex-wrap items-end">
          <label className="text-sm">Month<Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="text-sm">Date<Input type="date" value={picked} onChange={(e) => { setPicked(e.target.value); setMonth(e.target.value.slice(0, 7)); }} /></label>
        </div>
        <MonthGrid month={month} picked={picked} onPick={setPicked} />
        {day && (
          <div className="grid gap-2 md:grid-cols-2">
            {HOURS_LOCATIONS.map((id) => {
              const row = day[id];
              return <p key={id} className="text-sm"><b>{LOCATION_NAMES[id]}:</b> {row.why}{row.open ? ` Open ${row.start} to ${row.end}.` : ""}{row.food ? ` Food ${row.foodStart} to ${row.foodEnd}.` : row.open ? " No food that day." : ""}</p>;
            })}
          </div>
        )}
        <p className="text-sm text-muted-foreground">Override this date for one location. A saved override replaces the usual week, holiday and closure for that day.</p>
        {book.overrides.filter((o) => o.date === picked).map((o) => {
          const i = book.overrides.findIndex((x) => x.id === o.id);
          return (
            <div key={o.id} className="flex items-end gap-2 flex-wrap">
              <select className="h-10 rounded-md border px-3 text-sm" value={o.location} onChange={(e) => set((x) => { x.overrides[i].location = e.target.value as HoursLocation; })}>{HOURS_LOCATIONS.map((id) => <option key={id} value={id}>{LOCATION_NAMES[id]}</option>)}</select>
              <label className="text-sm flex items-center gap-2"><Checkbox checked={o.open} onCheckedChange={(v) => set((x) => { x.overrides[i].open = !!v; })} />Open</label>
              <label className="text-sm">Opens<Input type="time" value={o.start} onChange={(e) => set((x) => { x.overrides[i].start = e.target.value; })} /></label>
              <label className="text-sm">Closes<Input type="time" value={o.end} onChange={(e) => set((x) => { x.overrides[i].end = e.target.value; })} /></label>
              <label className="text-sm flex items-center gap-2"><Checkbox checked={o.food} onCheckedChange={(v) => set((x) => { x.overrides[i].food = !!v; })} />Food</label>
              <Button size="icon" variant="ghost" aria-label="Remove this override" onClick={() => set((x) => { x.overrides.splice(i, 1); })}><Trash2 className="w-4 h-4" /></Button>
            </div>
          );
        })}
        <Button size="sm" variant="outline" onClick={() => set((x) => { x.overrides.push({ id: newId("o"), date: picked, location: place, open: false, start: "11:00", end: "17:00", food: false, foodStart: "11:00", foodEnd: "16:00" }); })}><Plus className="w-4 h-4 mr-2" />Override this date</Button>
      </Card>
    </div>
  );
}

function MonthGrid({ month, picked, onPick }: { month: string; picked: string; onPick: (d: string) => void }) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1, 12)).getUTCDay();
  const last = new Date(Date.UTC(y, m, 0, 12)).getUTCDate();
  const cells = [...Array(first).fill(""), ...Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <div className="grid grid-cols-7 gap-1 max-w-md">
      {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={d + i} className="text-center text-xs text-muted-foreground">{d}</div>)}
      {cells.map((d, i) => d ? <Button key={d} size="sm" variant={d === picked ? "default" : "outline"} onClick={() => onPick(d)}>{Number(d.slice(8))}</Button> : <div key={"e" + i} />)}
    </div>
  );
}
