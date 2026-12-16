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
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { CalendarCheck, Copy, Mail, Pencil } from "lucide-react";

export type BookingDateSlot = {
  date: string;
  taken: boolean;
  takenBy: string | null;
  past: boolean;
};

export type BookingRequestView = {
  id: number;
  status: string;
  preferredDates: string[];
  selectedDate: string | null;
  emailSentAt: string | null;
  submittedAt: string | null;
  reviewNotes: string | null;
  licensingAcknowledged: boolean;
  pickUrl: string;
  musicEventId: number | null;
};

export type BookingMusician = {
  id: number;
  name: string;
  genre: string | null;
  contactEmail: string | null;
  scheduledDate: string | null;
  request: BookingRequestView | null;
};

export type MusicBookingOverview = {
  season: {
    id: number;
    name: string;
    startDate: string;
    endDate: string;
    daysOfWeek: string;
    location: string;
    startTime: string;
    endTime: string;
    feeCents: number;
    daysLabel: string;
  };
  dates: BookingDateSlot[];
  musicians: BookingMusician[];
};

type InviteResponse = {
  sent: { musicianId: number; name: string }[];
  failed: { musicianId: number; name: string; error: string }[];
  skipped: { musicianId: number; name: string; reason: string }[];
};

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
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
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

function monthLabel(ymd: string): string {
  const [year, month] = ymd.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function isBooked(musician: BookingMusician): boolean {
  return Boolean(musician.scheduledDate) || musician.request?.status === "approved";
}

export default function MusicDateBooking() {
  const { toast } = useToast();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [choiceByRequest, setChoiceByRequest] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState(false);
  const [seasonForm, setSeasonForm] = useState({
    startDate: "",
    endDate: "",
    startTime: "",
    endTime: "",
    location: "",
    feeDollars: "250",
  });

  const { data, isLoading, isError, error } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });

  useEffect(() => {
    if (!data || initialized) return;
    setSelectedIds(
      data.musicians
        .filter((musician) => (
          musician.contactEmail
          && !isBooked(musician)
          && musician.request?.status !== "submitted"
          && !musician.request?.emailSentAt
        ))
        .map((musician) => musician.id),
    );
    setInitialized(true);
  }, [data, initialized]);

  useEffect(() => {
    if (!data) return;
    setChoiceByRequest((prev) => {
      const next = { ...prev };
      for (const musician of data.musicians) {
        const request = musician.request;
        if (!request || request.status !== "submitted" || next[request.id]) continue;
        const open = request.preferredDates.find((date) => {
          const slot = data.dates.find((item) => item.date === date);
          return slot && !slot.taken && !slot.past;
        });
        if (open) next[request.id] = open;
      }
      return next;
    });
  }, [data]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-booking"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
    queryClient.invalidateQueries({ queryKey: ["/api/public/music-calendar"] });
  };

  const inviteMutation = useMutation({
    mutationFn: async (musicianIds: number[]) => {
      const res = await apiRequest("POST", "/api/media/music-booking/invites", { musicianIds });
      return res.json() as Promise<InviteResponse>;
    },
    onSuccess: (result) => {
      invalidate();
      const failed = result.failed.map((row) => row.name).join(", ");
      const skipped = result.skipped.map((row) => `${row.name} (${row.reason})`).join(", ");
      const detail = [
        failed ? `Could not email ${failed}` : null,
        skipped ? `Skipped ${skipped}` : null,
      ].filter(Boolean).join(". ");
      toast({
        title: result.sent.length > 0 ? `Emailed ${result.sent.length} musician${result.sent.length === 1 ? "" : "s"}` : "No emails sent",
        description: detail || "They can pick more than one date. Assign one from the queue.",
        variant: result.sent.length === 0 ? "destructive" : "default",
      });
    },
    onError: (err: Error) => toast({ title: "Could not send date emails", description: err.message, variant: "destructive" }),
  });

  const approveMutation = useMutation({
    mutationFn: async ({ id, selectedDate }: { id: number; selectedDate: string }) => {
      const res = await apiRequest("POST", `/api/media/music-booking/requests/${id}/approve`, { selectedDate });
      return res.json() as Promise<{ emailSent: boolean; emailError?: string }>;
    },
    onSuccess: (result, vars) => {
      invalidate();
      toast({
        title: "Booked on the music schedule",
        description: result.emailSent
          ? `${formatShort(vars.selectedDate)} is on the schedule, and a confirmation email was sent.`
          : `${formatShort(vars.selectedDate)} is on the schedule. Confirmation email failed${result.emailError ? `: ${result.emailError}` : ""}.`,
      });
    },
    onError: (err: Error) => toast({ title: "Could not book that date", description: err.message, variant: "destructive" }),
  });

  const declineMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/media/music-booking/requests/${id}/decline`, {});
      return res.json();
    },
    onSuccess: () => {
      invalidate();
      toast({ title: "Date request declined" });
    },
    onError: (err: Error) => toast({ title: "Could not decline that request", description: err.message, variant: "destructive" }),
  });

  const seasonMutation = useMutation({
    mutationFn: async (body: typeof seasonForm) => {
      const res = await apiRequest("PUT", "/api/media/music-booking/season", {
        ...body,
        feeDollars: Number(body.feeDollars),
      });
      return res.json();
    },
    onSuccess: () => {
      invalidate();
      setEditing(false);
      toast({ title: "Pavilion season updated" });
    },
    onError: (err: Error) => toast({ title: "Could not update the season", description: err.message, variant: "destructive" }),
  });

  const copyLink = async (musician: BookingMusician) => {
    try {
      let url = musician.request?.pickUrl;
      if (!url) {
        const res = await apiRequest("POST", "/api/media/music-booking/link", { musicianId: musician.id });
        const body = await res.json() as { pickUrl: string };
        url = body.pickUrl;
        invalidate();
      }
      await navigator.clipboard.writeText(url);
      toast({ title: "Date link copied", description: musician.name });
    } catch (err) {
      toast({
        title: "Could not copy the date link",
        description: err instanceof Error ? err.message : "Copy failed",
        variant: "destructive",
      });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card className="p-8 text-center">
        <p className="font-medium">Date booking is unavailable</p>
        <p className="text-sm text-muted-foreground mt-2">{error instanceof Error ? error.message : "Reload and try again."}</p>
      </Card>
    );
  }

  const { season, dates, musicians } = data;
  const openDates = dates.filter((slot) => !slot.past && !slot.taken);
  const outreach = musicians.filter((musician) => !isBooked(musician));
  const queue = musicians
    .filter((musician) => musician.request?.status === "submitted")
    .sort((a, b) => (a.request?.submittedAt || "").localeCompare(b.request?.submittedAt || ""));
  const booked = musicians.filter((musician) => isBooked(musician));
  const selectable = outreach.filter((musician) => musician.contactEmail && musician.request?.status !== "submitted");
  const allSelected = selectable.length > 0 && selectable.every((musician) => selectedIds.includes(musician.id));

  const openSeasonEditor = () => {
    setSeasonForm({
      startDate: season.startDate,
      endDate: season.endDate,
      startTime: season.startTime.slice(0, 5),
      endTime: season.endTime.slice(0, 5),
      location: season.location,
      feeDollars: String(season.feeCents / 100),
    });
    setEditing(true);
  };

  const groups: { label: string; dates: BookingDateSlot[] }[] = [];
  for (const slot of dates) {
    const label = monthLabel(slot.date);
    const last = groups[groups.length - 1];
    if (!last || last.label !== label) groups.push({ label, dates: [slot] });
    else last.dates.push(slot);
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-lg font-semibold" data-testid="text-booking-season">Pavilion date requests</h2>
              <p className="text-sm text-muted-foreground mt-1">
                {season.daysLabel}, {formatMonthDay(season.startDate)} through {formatMonthDay(season.endDate)}.
                {" "}{season.location}, {formatTime12(season.startTime)}–{formatTime12(season.endTime)}. Fee {formatFee(season.feeCents)}.
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {openDates.length} open {openDates.length === 1 ? "date" : "dates"}. Musicians may pick several. Assign one, and it is booked on the schedule.
              </p>
            </div>
            <Button variant="outline" onClick={openSeasonEditor} data-testid="button-edit-booking-season">
              <Pencil className="w-4 h-4 mr-2" /> Edit season
            </Button>
          </div>
          <div className="space-y-3">
            {groups.map((group) => (
              <div key={group.label}>
                <p className="text-xs font-medium text-muted-foreground mb-2">{group.label}</p>
                <div className="flex flex-wrap gap-2">
                  {group.dates.map((slot) => (
                    <Badge
                      key={slot.date}
                      variant={slot.taken ? "default" : "outline"}
                      className={slot.past ? "opacity-50" : ""}
                      data-testid={`badge-slot-${slot.date}`}
                    >
                      {formatShort(slot.date)}
                      {slot.taken ? ` · ${slot.takenBy || "Booked"}` : slot.past ? " · Passed" : " · Open"}
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-base font-semibold">Annie's queue</h3>
            <p className="text-sm text-muted-foreground">Each date they highlighted is marked Available, or Already accepted if an earlier invitation was booked on that day.</p>
          </div>
          <Badge variant={queue.length > 0 ? "default" : "secondary"} data-testid="badge-queue-count">{queue.length} waiting</Badge>
        </div>
        {queue.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted-foreground">
            No date requests yet. Email approved musicians, and their picks will show up here.
          </Card>
        ) : (
          <div className="space-y-3">
            {queue.map((musician) => {
              const request = musician.request!;
              const alreadyOnSchedule = Boolean(musician.scheduledDate);
              const availablePreferred = request.preferredDates.filter((date) => {
                const slot = dates.find((item) => item.date === date);
                return slot && !slot.taken && !slot.past;
              });
              const chosen = choiceByRequest[request.id];
              return (
                <Card key={request.id} data-testid={`card-date-request-${request.id}`}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div>
                        <p className="font-semibold">{musician.name}</p>
                        <p className="text-sm text-muted-foreground">{musician.contactEmail}</p>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => copyLink(musician)}>
                        <Copy className="w-4 h-4 mr-2" /> Copy link
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {request.licensingAcknowledged
                        ? "Agreed to song-check every song and to play only BMI or ASCAP music."
                        : "Licensing agreement was not recorded with these dates."}
                    </p>
                    {alreadyOnSchedule ? (
                      <p className="text-sm">Already on the schedule for {formatLong(musician.scheduledDate!)}. Decline this request if you do not need it.</p>
                    ) : availablePreferred.length === 0 ? (
                      <p className="text-sm">Every date they picked is already accepted or has passed. Decline this so they can choose again.</p>
                    ) : null}
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={`Dates for ${musician.name}`}>
                      {request.preferredDates.map((date) => {
                        const slot = dates.find((item) => item.date === date);
                        const accepted = Boolean(slot?.taken);
                        const passed = Boolean(slot?.past) || !slot;
                        const unavailable = accepted || passed || alreadyOnSchedule;
                        const selected = chosen === date;
                        const status = accepted
                          ? `Already accepted${slot?.takenBy ? ` · ${slot.takenBy}` : ""}`
                          : passed
                            ? "Passed"
                            : "Available";
                        return (
                          <button
                            key={date}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={unavailable}
                            onClick={() => setChoiceByRequest((prev) => ({ ...prev, [request.id]: date }))}
                            className={`rounded-md border px-3 py-1.5 text-left text-sm disabled:opacity-70 ${selected ? "border-primary bg-primary/10" : accepted ? "border-amber-600/40 bg-amber-500/10" : "border-border"}`}
                            data-testid={`button-choose-date-${request.id}-${date}`}
                          >
                            <span className="block font-medium">{formatShort(date)}</span>
                            <span className="block text-xs text-muted-foreground">{status}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        disabled={alreadyOnSchedule || !chosen || availablePreferred.length === 0 || approveMutation.isPending}
                        onClick={() => {
                          if (!chosen) return;
                          if (confirm(`Book ${musician.name} on ${formatLong(chosen)}? This adds them to the music schedule.`)) {
                            approveMutation.mutate({ id: request.id, selectedDate: chosen });
                          }
                        }}
                        data-testid={`button-approve-date-${request.id}`}
                      >
                        <CalendarCheck className="w-4 h-4 mr-2" />
                        {chosen ? `Book ${formatShort(chosen)}` : "Book on schedule"}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={declineMutation.isPending}
                        onClick={() => {
                          if (confirm(`Decline date request from ${musician.name}?`)) declineMutation.mutate(request.id);
                        }}
                        data-testid={`button-decline-date-${request.id}`}
                      >
                        Decline
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-base font-semibold">Email approved musicians</h3>
            <p className="text-sm text-muted-foreground">Approving a new submission also sends this email. Each person gets one date.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={selectable.length === 0}
              onClick={() => setSelectedIds(allSelected ? [] : selectable.map((musician) => musician.id))}
            >
              {allSelected ? "Clear" : "Select all"}
            </Button>
            <Button
              disabled={selectedIds.length === 0 || inviteMutation.isPending}
              onClick={() => inviteMutation.mutate(selectedIds)}
              data-testid="button-email-musicians"
            >
              <Mail className="w-4 h-4 mr-2" />
              {selectedIds.length > 0 ? `Email ${selectedIds.length} selected` : "Email selected"}
            </Button>
          </div>
        </div>
        {outreach.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted-foreground">Every approved musician is already booked for this season.</Card>
        ) : (
          <div className="space-y-2">
            {outreach.map((musician) => {
              const status = musician.request?.status;
              const label = !musician.contactEmail
                ? "No email"
                : status === "submitted"
                  ? "In queue"
                  : status === "declined"
                    ? "Declined"
                    : musician.request?.emailSentAt
                      ? "Email sent"
                      : musician.request
                        ? "Link ready"
                        : "Not contacted";
              return (
                <div key={musician.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2" data-testid={`row-musician-invite-${musician.id}`}>
                  <label className="flex items-center gap-3 min-w-0">
                    <Checkbox
                      checked={selectedIds.includes(musician.id)}
                      disabled={!musician.contactEmail || status === "submitted"}
                      onCheckedChange={(checked) => {
                        setSelectedIds((prev) => checked === true ? [...prev, musician.id] : prev.filter((id) => id !== musician.id));
                      }}
                      data-testid={`checkbox-invite-${musician.id}`}
                    />
                    <span className="min-w-0">
                      <span className="font-medium block truncate">{musician.name}</span>
                      <span className="text-xs text-muted-foreground block truncate">{musician.contactEmail || "Add an email on the Musicians tab"}</span>
                    </span>
                  </label>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline">{label}</Badge>
                    <Button variant="ghost" size="sm" onClick={() => copyLink(musician)} disabled={isBooked(musician)}>
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {booked.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-base font-semibold">Booked this season</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {booked.map((musician) => {
              const date = musician.scheduledDate || musician.request?.selectedDate;
              return (
                <Card key={musician.id} data-testid={`card-booked-musician-${musician.id}`}>
                  <CardContent className="p-4">
                    <p className="font-semibold">{musician.name}</p>
                    <p className="text-sm text-muted-foreground">{date ? formatLong(date) : "On the schedule"}</p>
                    <p className="text-sm text-muted-foreground">{season.location} · {formatTime12(season.startTime)}–{formatTime12(season.endTime)} · {formatFee(season.feeCents)}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Pavilion season</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Musicians are offered every Saturday and Sunday in this range.</p>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start date</Label>
                <Input type="date" value={seasonForm.startDate} onChange={(e) => setSeasonForm((prev) => ({ ...prev, startDate: e.target.value }))} data-testid="input-season-start" />
              </div>
              <div className="space-y-2">
                <Label>End date</Label>
                <Input type="date" value={seasonForm.endDate} onChange={(e) => setSeasonForm((prev) => ({ ...prev, endDate: e.target.value }))} data-testid="input-season-end" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start time</Label>
                <Input type="time" value={seasonForm.startTime} onChange={(e) => setSeasonForm((prev) => ({ ...prev, startTime: e.target.value }))} data-testid="input-season-start-time" />
              </div>
              <div className="space-y-2">
                <Label>End time</Label>
                <Input type="time" value={seasonForm.endTime} onChange={(e) => setSeasonForm((prev) => ({ ...prev, endTime: e.target.value }))} data-testid="input-season-end-time" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Location</Label>
                <Input value={seasonForm.location} onChange={(e) => setSeasonForm((prev) => ({ ...prev, location: e.target.value }))} data-testid="input-season-location" />
              </div>
              <div className="space-y-2">
                <Label>Fee (dollars)</Label>
                <Input type="number" min="1" step="1" value={seasonForm.feeDollars} onChange={(e) => setSeasonForm((prev) => ({ ...prev, feeDollars: e.target.value }))} data-testid="input-season-fee" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button
              disabled={seasonMutation.isPending}
              onClick={() => seasonMutation.mutate(seasonForm)}
              data-testid="button-save-season"
            >
              Save season
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
