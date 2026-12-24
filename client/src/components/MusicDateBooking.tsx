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
import { Inbox, Mail, Send } from "lucide-react";

export type BookingMusician = {
  id: number;
  name: string;
  genre: string | null;
  contactEmail: string | null;
  alreadyInvited: boolean;
  booked: boolean;
};

export type BookingInvitation = {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  sentAt: string | null;
  recipientCount: number;
  openReplies: number;
};

export type BookingInboxItem = {
  id: number;
  musicianName: string;
  contactEmail: string | null;
  invitationName: string;
  licensingAcknowledged: boolean;
  booked: boolean;
  dates: { date: string; available: boolean; booked: boolean; takenBy: string | null; label: string }[];
};

export type MusicBookingOverview = {
  program: {
    location: string;
    startTime: string;
    endTime: string;
    feeCents: number;
    daysLabel: string;
  };
  defaultEmail: { subject: string; body: string };
  musicians: BookingMusician[];
  invitations: BookingInvitation[];
  agreedMusicianIds?: number[];
  inbox: BookingInboxItem[];
};

type InviteResponse = {
  invitationId: number;
  sent: { musicianId: number; name: string }[];
  failed: { musicianId: number; name: string; error: string }[];
  skipped: { musicianId: number; name: string; reason: string }[];
};

const SUGGESTED_START = "2027-01-10";
const SUGGESTED_END = "2027-03-31";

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

function formatFee(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars.toFixed(0)}` : `$${dollars.toFixed(2)}`;
}

function formatTime12(time24: string): string {
  const [h, m] = time24.split(":");
  const hour = parseInt(h, 10);
  const ampm = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${m} ${ampm}`;
}

export default function MusicDateBooking() {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(SUGGESTED_START);
  const [endDate, setEndDate] = useState(SUGGESTED_END);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [panel, setPanel] = useState("new");

  const { data, isLoading, isError, error } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });

  useEffect(() => {
    if (!data || seeded) return;
    const round = data.invitations.length + 1;
    setName(round === 1 ? "Pavilion weekends" : `Pavilion weekends, round ${round}`);
    setEmailSubject(data.defaultEmail.subject);
    setEmailBody(data.defaultEmail.body);
    setSeeded(true);
  }, [data, seeded]);

  const eligible = data?.musicians ?? [];
  const selectableIds = eligible.filter((musician) => musician.contactEmail).map((musician) => musician.id);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-booking"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
  };

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/media/music-booking/invitations", {
        name,
        startDate,
        endDate,
        emailSubject,
        emailBody,
        musicianIds: selectedIds,
      });
      return res.json() as Promise<InviteResponse>;
    },
    onSuccess: (result) => {
      refresh();
      setSelectedIds([]);
      if (result.sent.length > 0) {
        const nextRound = (data?.invitations.length ?? 0) + 2;
        setName(`Pavilion weekends, round ${nextRound}`);
        setEmailSubject(data?.defaultEmail.subject ?? "");
        setEmailBody(data?.defaultEmail.body ?? "");
        setSeeded(true);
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

  const { data: plan } = useQuery<{ dates: { date: string }[]; blocked: { date: string; title: string }[] }>({
    queryKey: ["/api/media/host-plan", "music"],
    queryFn: async () => (await apiRequest("GET", "/api/media/host-plan/music")).json(),
  });

  if (isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (isError || !data) {
    return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load invitations"}</p>;
  }

  const program = `${data.program.location} · ${data.program.daysLabel} · ${formatTime12(data.program.startTime)}–${formatTime12(data.program.endTime)} · ${formatFee(data.program.feeCents)}`;
  const blockedPlan = new Set((plan?.blocked || []).map((row) => row.date));
  const plannedInPeriod = (plan?.dates || [])
    .map((row) => row.date)
    .filter((date) => date >= startDate && date <= endDate && !blockedPlan.has(date))
    .sort();

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground" data-testid="text-program-defaults">
        Each invitation uses the Pavilion program: {program}. The dates come from Planning, so a day such as Sip and Shop can be left out or blocked by an event. Any approved musician can be included.
      </p>

      <Tabs value={panel} onValueChange={setPanel}>
        <TabsList>
          <TabsTrigger value="new" className="gap-2" data-testid="tab-invitation-new">
            <Mail className="h-4 w-4" /> New
          </TabsTrigger>
          <TabsTrigger value="sent" className="gap-2" data-testid="tab-invitation-sent">
            <Send className="h-4 w-4" /> Sent
            {data.invitations.length > 0 && <Badge variant="secondary" className="ml-1">{data.invitations.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="inbox" className="gap-2" data-testid="tab-invitation-inbox">
            <Inbox className="h-4 w-4" /> Inbox
            {data.inbox.length > 0 && <Badge className="ml-1">{data.inbox.length}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="sent" className="mt-4 space-y-2">
          <h3 className="text-sm font-semibold">Sent box</h3>
          {data.invitations.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-sent-empty">Nothing has been sent yet. A finished invitation lands here, and New is ready for the next one.</p>
          ) : (
            data.invitations.map((invitation) => (
              <Card key={invitation.id} data-testid={`card-sent-${invitation.id}`}>
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{invitation.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {formatShort(invitation.startDate)} – {formatShort(invitation.endDate)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Badge variant="secondary">{invitation.recipientCount} emailed</Badge>
                    {invitation.openReplies > 0 && (
                      <Badge className="cursor-pointer" onClick={() => setPanel("inbox")}>{invitation.openReplies} in inbox</Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
          <Button type="button" variant="outline" onClick={() => setPanel("new")} data-testid="button-start-new-invitation">
            Start a new invitation
          </Button>
        </TabsContent>

        <TabsContent value="new" className="mt-4">
      <Card>
        <CardContent className="p-5 space-y-4">
          <div>
            <h3 className="font-semibold">New invitation</h3>
            <p className="text-sm text-muted-foreground">
              Choose who receives this email. Nobody is selected until you check them.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor="invitation-name">Name</Label>
              <Input id="invitation-name" value={name} onChange={(event) => setName(event.target.value)} data-testid="input-invitation-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invitation-start">Starts</Label>
              <Input id="invitation-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} data-testid="input-invitation-start" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invitation-end">Ends</Label>
              <Input id="invitation-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} data-testid="input-invitation-end" />
            </div>
            <p className="text-sm text-muted-foreground sm:col-span-3" data-testid="text-planned-music-dates">
              {plannedInPeriod.length === 0
                ? "No planned music days fall in this period. Pick them on the Planning tab."
                : `${plannedInPeriod.length} planned day${plannedInPeriod.length === 1 ? "" : "s"}: ${plannedInPeriod.map((date) => formatShort(date)).join(", ")}`}
            </p>
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor="invitation-subject">Email subject</Label>
              <Input id="invitation-subject" value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} data-testid="input-invitation-subject" />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor="invitation-body">Email</Label>
              <Textarea
                id="invitation-body"
                rows={12}
                value={emailBody}
                onChange={(event) => setEmailBody(event.target.value)}
                data-testid="input-invitation-body"
              />
              <p className="text-xs text-muted-foreground">
                {"{{name}}"} becomes the musician's name. The calendar is added after this letter. Days already booked in this period are gray and cannot be chosen.
              </p>
            </div>
          </div>

          {eligible.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-eligible-musicians">
              Approve musicians before sending an invitation.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Musicians</p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(selectedIds.length === selectableIds.length ? [] : selectableIds)}
                  data-testid="button-select-eligible"
                >
                  {selectedIds.length === selectableIds.length && selectableIds.length > 0 ? "Clear" : "Select all"}
                </Button>
              </div>
              <div className="divide-y rounded-md border">
                {eligible.map((musician) => {
                  const disabled = !musician.contactEmail;
                  return (
                    <label key={musician.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <Checkbox
                        checked={selectedIds.includes(musician.id)}
                        disabled={disabled}
                        onCheckedChange={(checked) => {
                          setSelectedIds((current) =>
                            checked ? Array.from(new Set([...current, musician.id])) : current.filter((id) => id !== musician.id),
                          );
                        }}
                        data-testid={`checkbox-invite-${musician.id}`}
                      />
                      <span className="flex-1">
                        <span className="font-medium">{musician.name}</span>
                        {musician.genre ? <span className="text-muted-foreground"> · {musician.genre}</span> : null}
                      </span>
                      <span className="text-muted-foreground">{musician.contactEmail || "Add an email address"}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <Button
            type="button"
            disabled={sendMutation.isPending || selectedIds.length === 0 || !name.trim() || !emailSubject.trim() || !emailBody.trim()}
            onClick={() => sendMutation.mutate()}
            data-testid="button-send-invitation"
          >
            <Mail className="mr-2 h-4 w-4" />
            {sendMutation.isPending ? "Sending…" : `Send invitation${selectedIds.length ? ` to ${selectedIds.length}` : ""}`}
          </Button>
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="inbox" className="mt-4 space-y-3">
          <h3 className="font-semibold">Inbox</h3>
          <MusicDateReplies />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function replySort(a: BookingInboxItem, b: BookingInboxItem): number {
  const aOpen = a.dates.some((slot) => slot.available) ? 0 : 1;
  const bOpen = b.dates.some((slot) => slot.available) ? 0 : 1;
  if (aOpen !== bOpen) return aOpen - bOpen;
  return a.musicianName.localeCompare(b.musicianName);
}

export function MusicDateReplies() {
  const { toast } = useToast();
  const { data, isLoading, isError, error } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-booking"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
  };

  const approveMutation = useMutation({
    mutationFn: async ({ id, date }: { id: number; date: string }) => {
      await apiRequest("POST", `/api/media/music-booking/requests/${id}/approve`, { selectedDate: date });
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
      await apiRequest("POST", `/api/media/music-booking/requests/${id}/decline`, {});
    },
    onSuccess: () => {
      refresh();
      toast({ title: "Reply cleared" });
    },
    onError: (err: Error) => {
      toast({ title: "Could not clear that reply", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const unapproveMutation = useMutation({
    mutationFn: async ({ id, date }: { id: number; date: string }) => {
      const res = await apiRequest("POST", `/api/media/music-booking/requests/${id}/unapprove`, { selectedDate: date });
      return res.json() as Promise<{ emailSent: boolean; emailError?: string }>;
    },
    onSuccess: (result) => {
      refresh();
      toast({
        title: "Date unapproved",
        description: result.emailSent ? "The musician was emailed, and the date is open again." : result.emailError,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Could not unapprove that date", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) {
    return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the dates musicians checked"}</p>;
  }

  const replies = [...data.inbox].sort(replySort);
  if (replies.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="text-inbox-empty">
        When a musician checks dates on the invitation calendar and submits them, those dates show up here. Approve an open date to book it.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {replies.map((item) => (
        <Card key={item.id} data-testid={`card-inbox-${item.id}`}>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">{item.musicianName}</p>
                <p className="text-sm text-muted-foreground">
                  {item.invitationName}
                  {item.contactEmail ? ` · ${item.contactEmail}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {item.licensingAcknowledged && <Badge variant="secondary">Song-check agreed</Badge>}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={item.booked || declineMutation.isPending}
                  onClick={() => declineMutation.mutate(item.id)}
                  data-testid={`button-decline-${item.id}`}
                >
                  Clear
                </Button>
              </div>
            </div>
            {item.dates.length === 0 ? (
              <p className="text-sm text-muted-foreground">No dates were saved with this reply.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-medium">Dates checked</p>
                {item.dates.map((slot) => (
                  <div key={slot.date} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{formatLong(slot.date)}</p>
                      <p className="text-xs text-muted-foreground">{slot.label}</p>
                    </div>
                    {slot.booked || slot.label === "Booked" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={unapproveMutation.isPending}
                        onClick={() => {
                          if (!confirm(`Unapprove ${formatLong(slot.date)}? The musician comes off the schedule and the date opens again.`)) return;
                          unapproveMutation.mutate({ id: item.id, date: slot.date });
                        }}
                        data-testid={`button-unapprove-${item.id}-${slot.date}`}
                      >
                        Unapprove
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant={slot.available ? "default" : "secondary"}
                        disabled={!slot.available || approveMutation.isPending}
                        onClick={() => {
                          if (!slot.available) return;
                          approveMutation.mutate({ id: item.id, date: slot.date });
                        }}
                        data-testid={`button-approve-${item.id}-${slot.date}`}
                      >
                        Approve
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
