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

export type FoodTruckInboxItem = {
  id: number;
  truckName: string;
  contactEmail: string | null;
  invitationName: string;
  permitAcknowledged: boolean;
  booked: boolean;
  dates: { date: string; available: boolean; booked: boolean; label: string; hoursLabel: string }[];
};

type InboxItem = FoodTruckInboxItem;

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

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export default function FoodTruckDateBooking() {
  const { toast } = useToast();
  const [name, setName] = useState("Food truck dates");
  const [startDate, setStartDate] = useState(todayYmd());
  const [endDate, setEndDate] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [panel, setPanel] = useState("new");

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
        startDate,
        endDate,
      });
      return res.json() as Promise<InviteResponse>;
    },
    onSuccess: (result) => {
      refresh();
      setSelectedIds([]);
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

  const { data: plan } = useQuery<{ dates: { date: string }[]; blocked: { date: string; title: string }[] }>({
    queryKey: ["/api/media/host-plan", "food-truck"],
    queryFn: async () => (await apiRequest("GET", "/api/media/host-plan/food-truck")).json(),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load invitations"}</p>;
  }

  const trucks = data.trucks;
  const selectableIds = trucks.filter((truck) => truck.contactEmail).map((truck) => truck.id);
  const blocked = new Set((plan?.blocked || []).map((row) => row.date));
  const offeredInPeriod = (plan?.dates || [])
    .map((row) => row.date)
    .filter((date) => date >= startDate && (!endDate || date <= endDate) && date >= todayYmd() && !blocked.has(date))
    .sort();

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground" data-testid="text-food-truck-hours">
        Choose the period. The invitation offers the days already picked on Planning that fall in that period. {data.program.slots.map((slot) => slot.label).join(". ")}.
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
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="truck-invitation-start">Period starts</Label>
                    <Input id="truck-invitation-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="truck-invitation-end">Period ends</Label>
                    <Input id="truck-invitation-end" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
                  </div>
                </div>
                <p className="text-sm text-muted-foreground" data-testid="text-selected-truck-dates">
                  {offeredInPeriod.length === 0
                    ? "No planned days fall in this period. Pick them on the Planning tab."
                    : offeredInPeriod.map((date) => formatLong(date)).join("; ")}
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
                disabled={sendMutation.isPending || selectedIds.length === 0 || offeredInPeriod.length === 0 || !startDate || !endDate || !name.trim() || !emailSubject.trim() || !emailBody.trim()}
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
          <FoodTruckDateReplies />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function replySort(a: InboxItem, b: InboxItem): number {
  const aOpen = a.dates.some((slot) => slot.available) ? 0 : 1;
  const bOpen = b.dates.some((slot) => slot.available) ? 0 : 1;
  if (aOpen !== bOpen) return aOpen - bOpen;
  return a.truckName.localeCompare(b.truckName);
}

export function FoodTruckDateReplies() {
  const { toast } = useToast();
  const { data, isLoading, isError, error } = useQuery<Overview>({
    queryKey: ["/api/media/food-truck-booking"],
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/media/food-truck-booking"] });
    queryClient.invalidateQueries({ queryKey: ["/api/media/food-truck-events"] });
  };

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

  const unapproveMutation = useMutation({
    mutationFn: async ({ id, date }: { id: number; date: string }) => {
      const res = await apiRequest("POST", `/api/media/food-truck-booking/requests/${id}/unapprove`, { selectedDate: date });
      return res.json() as Promise<{ emailSent: boolean; emailError?: string }>;
    },
    onSuccess: (result) => {
      refresh();
      toast({
        title: "Date unapproved",
        description: result.emailSent ? "The food truck was emailed, and the date is open again." : result.emailError,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Could not unapprove that date", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) {
    return <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load the dates food trucks checked"}</p>;
  }

  const replies = [...data.inbox].sort(replySort);
  if (replies.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        When a food truck checks dates on the invitation calendar and submits them, those dates show up here. Approve an open date to book it.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {replies.map((item) => (
        <Card key={item.id} data-testid={`card-truck-inbox-${item.id}`}>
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
            {item.dates.length === 0 ? (
              <p className="text-sm text-muted-foreground">No dates were saved with this reply.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-medium">Dates checked</p>
                {item.dates.map((slot) => (
                  <div key={slot.date} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{formatLong(slot.date)}</p>
                      <p className="text-xs text-muted-foreground">{slot.hoursLabel} · {slot.label}</p>
                    </div>
                    {slot.booked || slot.label === "Booked" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={unapproveMutation.isPending}
                        onClick={() => {
                          if (!confirm(`Unapprove ${formatLong(slot.date)}? The food truck comes off the schedule and the date opens again.`)) return;
                          unapproveMutation.mutate({ id: item.id, date: slot.date });
                        }}
                        data-testid={`button-unapprove-truck-${item.id}-${slot.date}`}
                      >
                        Unapprove
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant={slot.available ? "default" : "secondary"}
                        disabled={!slot.available || approveMutation.isPending}
                        onClick={() => approveMutation.mutate({ id: item.id, date: slot.date })}
                        data-testid={`button-approve-truck-${item.id}-${slot.date}`}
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
