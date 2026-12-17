import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChevronLeft, ChevronRight, Inbox, Mail, Send } from "lucide-react";

type Slot = { weekday: number; label: string; startTime: string; endTime: string };

type Truck = {
  id: number;
  name: string;
  cuisineType: string | null;
  contactEmail: string | null;
  booked: boolean;
};

type Invitation = {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  dateCount: number;
  recipientCount: number;
  openReplies: number;
};

type InboxItem = {
  id: number;
  truckName: string;
  contactEmail: string | null;
  invitationName: string;
  permitAcknowledged: boolean;
  booked: boolean;
  dates: { date: string; available: boolean; label: string; hoursLabel: string }[];
};

type Overview = {
  program: { location: string; slots: Slot[] };
  takenDates: string[];
  defaultEmail: { subject: string; body: string };
  trucks: Truck[];
  invitations: Invitation[];
  inbox: InboxItem[];
};

type InviteResponse = {
  invitationId: number;
  sent: { truckId: number; name: string }[];
  failed: { truckId: number; name: string; error: string }[];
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

function formatShort(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function todayYmd(): string {
  const now = new Date();
  return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month - 1, 1);
  const days = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let day = 1; day <= days; day++) cells.push(ymd(year, month, day));
  return cells;
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export default function FoodTruckDateBooking() {
  const { toast } = useToast();
  const now = new Date();
  const [name, setName] = useState("Food truck dates");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [panel, setPanel] = useState("new");
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });

  const { data, isLoading, isError, error } = useQuery<Overview>({
    queryKey: ["/api/media/food-truck-booking"],
  });

  useEffect(() => {
    if (!data || seeded) return;
    setEmailSubject(data.defaultEmail.subject);
    setEmailBody(data.defaultEmail.body);
    setSeeded(true);
  }, [data, seeded]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/food-truck-booking"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/food-truck-events"] });
  };

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/media/food-truck-booking/invitations", {
        name,
        emailSubject,
        emailBody,
        truckIds: selectedIds,
        dates: selectedDates,
      });
      return res.json() as Promise<InviteResponse>;
    },
    onSuccess: (result) => {
      refresh();
      setSelectedIds([]);
      setSelectedDates([]);
      if (result.sent.length > 0) {
        setName("Food truck dates");
        setEmailSubject(data?.defaultEmail.subject ?? "");
        setEmailBody(data?.defaultEmail.body ?? "");
        setPanel("sent");
      }
      const failed = result.failed.map((row) => `${row.name}: ${row.error}`).join("; ");
      toast({
        title: result.sent.length > 0 ? `Sent ${result.sent.length} invitation${result.sent.length === 1 ? "" : "s"}` : "No invitations were sent",
        description: failed || undefined,
        variant: result.failed.length > 0 && result.sent.length === 0 ? "destructive" : undefined,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Could not send the invitation", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async ({ id, date }: { id: number; date: string }) => {
      await apiRequest("POST", `/api/media/food-truck-booking/requests/${id}/approve`, { selectedDate: date });
    },
    onSuccess: () => {
      refresh();
      toast({ title: "Booked on the schedule" });
    },
    onError: (err: Error) => {
      toast({ title: "Could not book that date", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const declineMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("POST", `/api/media/food-truck-booking/requests/${id}/decline`, {});
    },
    onSuccess: () => {
      refresh();
      toast({ title: "Reply cleared" });
    },
    onError: (err: Error) => {
      toast({ title: "Could not clear that reply", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load invitations"}</p>;
  }

  const openWeekdays = new Set(data.program.slots.map((slot) => slot.weekday));
  const taken = new Set(data.takenDates);
  const today = todayYmd();
  const trucks = data.trucks;
  const selectableIds = trucks.filter((truck) => truck.contactEmail).map((truck) => truck.id);
  const months = [cursor, shiftMonth(cursor.year, cursor.month, 1)];
  const sortedDates = selectedDates.slice().sort();

  const toggleDate = (date: string) => {
    setSelectedDates((current) => current.includes(date) ? current.filter((item) => item !== date) : [...current, date].sort());
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground" data-testid="text-food-truck-hours">
        Click the Fridays, Saturdays, and Sundays you want to offer. {data.program.slots.map((slot) => slot.label).join(". ")}.
      </p>

      <Tabs value={panel} onValueChange={setPanel}>
        <TabsList>
          <TabsTrigger value="new" className="gap-2" data-testid="tab-truck-invitation-new"><Mail className="h-4 w-4" /> New</TabsTrigger>
          <TabsTrigger value="sent" className="gap-2" data-testid="tab-truck-invitation-sent">
            <Send className="h-4 w-4" /> Sent
            {data.invitations.length > 0 && <Badge variant="secondary" className="ml-1">{data.invitations.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="inbox" className="gap-2" data-testid="tab-truck-invitation-inbox">
            <Inbox className="h-4 w-4" /> Inbox
            {data.inbox.length > 0 && <Badge className="ml-1">{data.inbox.length}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="sent" className="mt-4 space-y-2">
          {data.invitations.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has been sent yet.</p>
          ) : data.invitations.map((invitation) => (
            <Card key={invitation.id}>
              <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{invitation.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {invitation.dateCount} date{invitation.dateCount === 1 ? "" : "s"} · {formatShort(invitation.startDate)} – {formatShort(invitation.endDate)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Badge variant="secondary">{invitation.recipientCount} emailed</Badge>
                  {invitation.openReplies > 0 && <Badge className="cursor-pointer" onClick={() => setPanel("inbox")}>{invitation.openReplies} in inbox</Badge>}
                </div>
              </CardContent>
            </Card>
          ))}
          <Button type="button" variant="outline" onClick={() => setPanel("new")}>Start a new invitation</Button>
        </TabsContent>

        <TabsContent value="new" className="mt-4">
          <Card>
            <CardContent className="p-5 space-y-4">
              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="truck-invitation-name">Name</Label>
                  <Input id="truck-invitation-name" value={name} onChange={(event) => setName(event.target.value)} data-testid="input-truck-invitation-name" />
                </div>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">Dates</p>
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
                          {WEEKDAYS.map((day) => <div key={day}>{day}</div>)}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {monthCells(month.year, month.month).map((cell, index) => {
                            if (!cell) return <div key={`empty-${label}-${index}`} />;
                            const weekday = new Date(Number(cell.slice(0, 4)), Number(cell.slice(5, 7)) - 1, Number(cell.slice(8))).getDay();
                            const offeredDay = openWeekdays.has(weekday) && cell >= today;
                            const booked = taken.has(cell);
                            const chosen = selectedDates.includes(cell);
                            if (!offeredDay) {
                              return <div key={cell} className="aspect-square flex items-center justify-center text-sm text-muted-foreground/40">{Number(cell.slice(-2))}</div>;
                            }
                            return (
                              <button
                                key={cell}
                                type="button"
                                disabled={booked}
                                title={booked ? "Already booked" : formatLong(cell)}
                                onClick={() => toggleDate(cell)}
                                className={`aspect-square rounded-md text-sm ${booked ? "bg-muted text-muted-foreground cursor-not-allowed" : chosen ? "bg-primary text-primary-foreground font-semibold" : "border hover:bg-accent"}`}
                                data-testid={`button-offer-${cell}`}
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
                <p className="text-sm text-muted-foreground" data-testid="text-selected-truck-dates">
                  {sortedDates.length === 0
                    ? "No dates selected. Weekdays and past days stay closed."
                    : sortedDates.map((date) => formatLong(date)).join("; ")}
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="truck-invitation-subject">Email subject</Label>
                  <Input id="truck-invitation-subject" value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="truck-invitation-body">Email</Label>
                  <Textarea id="truck-invitation-body" rows={10} value={emailBody} onChange={(event) => setEmailBody(event.target.value)} />
                  <p className="text-xs text-muted-foreground">{"{{name}}"} becomes the food truck's name. The calendar after the letter shows only the dates you selected.</p>
                </div>
              </div>

              {trucks.length === 0 ? (
                <p className="text-sm text-muted-foreground">Approve a food truck before sending an invitation.</p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">Food trucks</p>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(selectedIds.length === selectableIds.length ? [] : selectableIds)}>
                      {selectedIds.length === selectableIds.length && selectableIds.length > 0 ? "Clear" : "Select all with email"}
                    </Button>
                  </div>
                  <div className="divide-y rounded-md border">
                    {trucks.map((truck) => (
                      <label key={truck.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <Checkbox
                          checked={selectedIds.includes(truck.id)}
                          disabled={!truck.contactEmail}
                          onCheckedChange={(checked) => {
                            setSelectedIds((current) => checked ? Array.from(new Set([...current, truck.id])) : current.filter((id) => id !== truck.id));
                          }}
                          data-testid={`checkbox-invite-truck-${truck.id}`}
                        />
                        <span className="flex-1 font-medium">{truck.name}{truck.cuisineType ? <span className="text-muted-foreground font-normal"> · {truck.cuisineType}</span> : null}</span>
                        <span className="text-muted-foreground">{truck.contactEmail || "Add an email address"}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <Button
                type="button"
                disabled={sendMutation.isPending || selectedIds.length === 0 || selectedDates.length === 0 || !name.trim() || !emailSubject.trim() || !emailBody.trim()}
                onClick={() => sendMutation.mutate()}
                data-testid="button-send-truck-invitation"
              >
                <Mail className="mr-2 h-4 w-4" />
                {sendMutation.isPending ? "Sending…" : `Send invitation${selectedIds.length ? ` to ${selectedIds.length}` : ""}`}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="inbox" className="mt-4 space-y-3">
          {data.inbox.length === 0 ? (
            <p className="text-sm text-muted-foreground">Replies show up here with an approve button on each open date.</p>
          ) : data.inbox.map((item) => (
            <Card key={item.id}>
              <CardContent className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{item.truckName}</p>
                    <p className="text-sm text-muted-foreground">{item.invitationName}{item.contactEmail ? ` · ${item.contactEmail}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.permitAcknowledged && <Badge variant="secondary">Permit agreed</Badge>}
                    <Button type="button" variant="ghost" size="sm" disabled={item.booked || declineMutation.isPending} onClick={() => declineMutation.mutate(item.id)}>Clear</Button>
                  </div>
                </div>
                <div className="space-y-2">
                  {item.dates.map((slot) => (
                    <div key={slot.date} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                      <div>
                        <p className="text-sm font-medium">{formatLong(slot.date)}</p>
                        <p className="text-xs text-muted-foreground">{slot.hoursLabel} · {slot.label}</p>
                      </div>
                      <Button type="button" size="sm" variant={slot.available ? "default" : "secondary"} disabled={!slot.available || approveMutation.isPending} onClick={() => approveMutation.mutate({ id: item.id, date: slot.date })}>
                        Approve
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
