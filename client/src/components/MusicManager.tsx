import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Plus,
  Trash2,
  Users,
  Calendar,
  Pencil,
  Music,
  Globe,
  Mail,
  Phone,
  Clock,
  MapPin,
  CheckCircle,
  XCircle,
  FileText,
  ExternalLink,
  Link,
  Copy,
  Printer,
  Eye,
  CalendarCheck,
} from "lucide-react";
import { format } from "date-fns";
import type { Musician, MusicEvent, MusicianSubmission } from "@shared/schema";
import EventFlyerPrinter from "./EventFlyerPrinter";
import { MediaDayBannersSection } from "@/components/media/MediaDayBannersSection";
import MusicDateBooking, { MusicDateReplies, type BookingInboxItem, type MusicBookingOverview } from "@/components/MusicDateBooking";
import HostPlanCalendar from "@/components/HostPlanCalendar";
import { PageIntro, TabHelp } from "@/components/PageIntro";
function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatScheduleDate(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function formatTime12(time24: string | null | undefined): string {
  if (!time24) return "";
  const [h, m] = time24.split(":");
  const hour = parseInt(h, 10);
  const ampm = hour >= 12 ? "PM" : "AM";
  const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${hour12}:${m} ${ampm}`;
}

export default function MusicManager() {
  const [activeTab, setActiveTab] = useState("musicians");
  const { data: bookingOverview } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });
  const queueCount = bookingOverview?.inbox.length ?? 0;
  const openDateCount = (bookingOverview?.inbox || []).filter((item) => item.dates.some((slot) => slot.available)).length;

  return (
    <div className="space-y-6">
      <PageIntro
        title="Live Music"
        purpose="This page keeps the Pavilion musicians, the days you will host music, the invitations, and the booked performances. Activities shows these days next to food trucks and events. The list and the bookings stay here."
        steps={[
          "Approve musicians on Submissions, or add them on Musicians. A musician needs an email address before an invitation can be sent. Dates they check on the invitation calendar also show on Submissions.",
          "On Planning, set the start and finish for each weekday, then click the dates you will host. Leave a day off, or block it from the event, when there should be no music.",
          "On Invitations, choose a period and the musicians. The email offers only the planned days in that period. They mark availability. Approve each open date you want to book.",
          "The performance appears on Schedule. Unapprove it there, or on the dates the musician checked, if the date should open again.",
        ]}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 h-auto w-full max-w-6xl">
          <TabsTrigger value="musicians" className="flex items-center gap-2" data-testid="tab-musicians">
            <Users className="h-4 w-4" /> Musicians
          </TabsTrigger>
          <TabsTrigger value="planning" className="flex items-center gap-2" data-testid="tab-music-planning">
            <Calendar className="h-4 w-4" /> Planning
          </TabsTrigger>
          <TabsTrigger value="queue" className="flex items-center gap-2" data-testid="tab-date-queue">
            <CalendarCheck className="h-4 w-4" /> Invitations
            {queueCount > 0 && <Badge variant="default" className="ml-1">{queueCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="schedule" className="flex items-center gap-2" data-testid="tab-schedule">
            <Calendar className="h-4 w-4" /> Schedule
          </TabsTrigger>
          <TabsTrigger value="submissions" className="flex items-center gap-2" data-testid="tab-submissions">
            <FileText className="h-4 w-4" /> Submissions
            {openDateCount > 0 && <Badge variant="default" className="ml-1">{openDateCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="flyer" className="flex items-center gap-2" data-testid="tab-music-flyer">
            <Printer className="h-4 w-4" /> Flyer Printer
          </TabsTrigger>
          <TabsTrigger value="links" className="flex items-center gap-2" data-testid="tab-links">
            <Link className="h-4 w-4" /> Links
          </TabsTrigger>
        </TabsList>

        <TabsContent value="musicians" className="mt-6">
          <TabHelp>The musicians who can be invited. Add a contact email, and leave someone inactive if they should not be offered dates.</TabHelp>
          <MusiciansPanel />
        </TabsContent>

        <TabsContent value="planning" className="mt-6">
          <TabHelp>Set the hours for each day of the week, save them, then click a date to host music that day. Click it again to take it off the plan. Invitations use these dates.</TabHelp>
          <HostPlanCalendar program="music" />
        </TabsContent>

        <TabsContent value="queue" className="mt-6">
          <TabHelp>New starts an invitation for a period. Sent keeps invitations already emailed. Inbox is where you approve one of the dates a musician offered. Approving books the Schedule and closes that date.</TabHelp>
          <MusicDateBooking />
        </TabsContent>

        <TabsContent value="schedule" className="mt-6">
          <TabHelp>Future dates and past dates are separate. A day from Planning appears here even before a musician is chosen. Use Assign Musician to book one, and check whether that musician has signed the PRO agreement. Unapprove takes the musician off that date and opens the day again.</TabHelp>
          <SchedulePanel />
        </TabsContent>

        <TabsContent value="submissions" className="mt-6">
          <TabHelp>Dates musicians checked on the invitation calendar are listed first. Approve an open date to book it. Unapprove a booked date to take the musician off and open the day again. Below that are applications from the public music page. Approve an application to add that musician to the list used for invitations.</TabHelp>
          <SubmissionsPanel />
        </TabsContent>

        <TabsContent value="flyer" className="mt-6">
          <TabHelp>Print a flyer from the booked music schedule.</TabHelp>
          <EventFlyerPrinter mode="music" />
        </TabsContent>

        <TabsContent value="links" className="mt-6">
          <TabHelp>Copy the public music page, the musician application, or an embed link for the website.</TabHelp>
          <LinksPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MusiciansPanel() {
  const { toast } = useToast();
  const [showDialog, setShowDialog] = useState(false);
  const [editMusician, setEditMusician] = useState<Musician | null>(null);
  const [form, setForm] = useState({
    name: "",
    genre: "",
    bio: "",
    imageUrl: "",
    websiteUrl: "",
    contactEmail: "",
    contactPhone: "",
    isApproved: true,
    isActive: true,
  });

  const { data: musicians, isLoading } = useQuery<Musician[]>({
    queryKey: ["/api/media/musicians"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      const res = await apiRequest("POST", "/api/media/musicians", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/musicians"] });
      closeDialog();
      toast({ title: "Musician added" });
    },
    onError: () => toast({ title: "Failed to add musician", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: typeof form }) => {
      const res = await apiRequest("PUT", `/api/media/musicians/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/musicians"] });
      closeDialog();
      toast({ title: "Musician updated" });
    },
    onError: () => toast({ title: "Failed to update musician", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/media/musicians/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/musicians"] });
      toast({ title: "Musician deleted" });
    },
  });

  const resetForm = () => setForm({ name: "", genre: "", bio: "", imageUrl: "", websiteUrl: "", contactEmail: "", contactPhone: "", isApproved: true, isActive: true });

  const closeDialog = () => {
    setShowDialog(false);
    setEditMusician(null);
    resetForm();
  };

  const openCreate = () => {
    resetForm();
    setShowDialog(true);
  };

  const openEdit = (m: Musician) => {
    setForm({
      name: m.name,
      genre: m.genre || "",
      bio: m.bio || "",
      imageUrl: m.imageUrl || "",
      websiteUrl: m.websiteUrl || "",
      contactEmail: m.contactEmail || "",
      contactPhone: m.contactPhone || "",
      isApproved: m.isApproved,
      isActive: m.isActive,
    });
    setEditMusician(m);
    setShowDialog(true);
  };

  const handleSubmit = () => {
    if (!form.name) return;
    if (editMusician) {
      updateMutation.mutate({ id: editMusician.id, data: form });
    } else {
      createMutation.mutate(form);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-40" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-48" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold" data-testid="text-musicians-heading">Musicians</h2>
        <Button onClick={openCreate} data-testid="button-add-musician">
          <Plus className="w-4 h-4 mr-2" /> Add Musician
        </Button>
      </div>

      {(!musicians || musicians.length === 0) ? (
        <Card className="p-8 text-center">
          <Music className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No Musicians Yet</h3>
          <p className="text-muted-foreground mb-4">Add your first musician to get started.</p>
          <Button onClick={openCreate} data-testid="button-add-first-musician">
            <Plus className="w-4 h-4 mr-2" /> Add Musician
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {musicians.map(m => (
            <Card key={m.id} className="overflow-visible" data-testid={`card-musician-${m.id}`}>
              {m.imageUrl ? (
                <div className="aspect-video w-full overflow-hidden rounded-t-md relative">
                  <img
                    src={m.imageUrl}
                    alt={m.name}
                    className="w-full h-full object-cover"
                    data-testid={`img-musician-${m.id}`}
                  />
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    <Button size="icon" variant="secondary" onClick={() => openEdit(m)} data-testid={`button-edit-musician-${m.id}`}>
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="secondary"
                      onClick={() => {
                        if (confirm(`Delete "${m.name}"?`)) deleteMutation.mutate(m.id);
                      }}
                      data-testid={`button-delete-musician-${m.id}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="aspect-video w-full overflow-hidden rounded-t-md bg-muted flex items-center justify-center relative">
                  <Music className="w-16 h-16 text-muted-foreground" />
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    <Button size="icon" variant="secondary" onClick={() => openEdit(m)} data-testid={`button-edit-musician-${m.id}`}>
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="secondary"
                      onClick={() => {
                        if (confirm(`Delete "${m.name}"?`)) deleteMutation.mutate(m.id);
                      }}
                      data-testid={`button-delete-musician-${m.id}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              )}
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <h3 className="font-semibold text-base" data-testid={`text-musician-name-${m.id}`}>{m.name}</h3>
                  {m.genre && (
                    <Badge variant="secondary">{m.genre}</Badge>
                  )}
                </div>

                {m.bio && (
                  <p className="text-sm text-muted-foreground line-clamp-2">{m.bio}</p>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant={m.isActive ? "default" : "secondary"}>
                    {m.isActive ? "Active" : "Inactive"}
                  </Badge>
                  <Badge variant={m.isApproved ? "default" : "outline"}>
                    {m.isApproved ? "Approved" : "Pending"}
                  </Badge>
                </div>

                <div className="space-y-1.5 text-sm text-muted-foreground">
                  {m.contactEmail && (
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 shrink-0" />
                      <span>{m.contactEmail}</span>
                    </div>
                  )}
                  {m.contactPhone && (
                    <div className="flex items-center gap-2">
                      <Phone className="h-4 w-4 shrink-0" />
                      <span>{m.contactPhone}</span>
                    </div>
                  )}
                </div>

                {m.websiteUrl && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    asChild
                    data-testid={`link-musician-website-${m.id}`}
                  >
                    <a
                      href={m.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Globe className="h-4 w-4 mr-2" />
                      Visit Website
                      <ExternalLink className="h-3 w-3 ml-1" />
                    </a>
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={showDialog || !!editMusician} onOpenChange={(v) => { if (!v) closeDialog(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editMusician ? "Edit Musician" : "Add Musician"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label>Name *</Label>
              <Input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="Musician name" data-testid="input-musician-name" />
            </div>
            <div className="space-y-2">
              <Label>Genre</Label>
              <Input value={form.genre} onChange={e => setForm(p => ({ ...p, genre: e.target.value }))} placeholder="e.g., Jazz, Rock, Acoustic" data-testid="input-musician-genre" />
            </div>
            <div className="space-y-2">
              <Label>Bio</Label>
              <Textarea value={form.bio} onChange={e => setForm(p => ({ ...p, bio: e.target.value }))} placeholder="Short biography" data-testid="input-musician-bio" />
            </div>
            <div className="space-y-2">
              <Label>Image URL</Label>
              <Input value={form.imageUrl} onChange={e => setForm(p => ({ ...p, imageUrl: e.target.value }))} placeholder="https://..." data-testid="input-musician-image" />
            </div>
            <div className="space-y-2">
              <Label>Website URL</Label>
              <Input value={form.websiteUrl} onChange={e => setForm(p => ({ ...p, websiteUrl: e.target.value }))} placeholder="https://..." data-testid="input-musician-website" />
            </div>
            <div className="space-y-2">
              <Label>Contact Email</Label>
              <Input value={form.contactEmail} onChange={e => setForm(p => ({ ...p, contactEmail: e.target.value }))} placeholder="email@example.com" data-testid="input-musician-email" />
            </div>
            <div className="space-y-2">
              <Label>Contact Phone</Label>
              <Input value={form.contactPhone} onChange={e => setForm(p => ({ ...p, contactPhone: e.target.value }))} placeholder="(555) 123-4567" data-testid="input-musician-phone" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Approved</Label>
                <p className="text-xs text-muted-foreground">Musician is approved to perform</p>
              </div>
              <Switch checked={form.isApproved} onCheckedChange={v => setForm(p => ({ ...p, isApproved: v }))} data-testid="switch-musician-approved" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Active</Label>
                <p className="text-xs text-muted-foreground">Show in public listings</p>
              </div>
              <Switch checked={form.isActive} onCheckedChange={v => setForm(p => ({ ...p, isActive: v }))} data-testid="switch-musician-active" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} data-testid="button-cancel-musician">Cancel</Button>
            <Button
              onClick={handleSubmit}
              disabled={!form.name || createMutation.isPending || updateMutation.isPending}
              data-testid="button-save-musician"
            >
              {editMusician ? "Save Changes" : "Add Musician"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SchedulePanel() {
  const { toast } = useToast();
  const [showDialog, setShowDialog] = useState(false);
  const [editEvent, setEditEvent] = useState<MusicEvent | null>(null);
  const [form, setForm] = useState({
    musicianId: null as number | null,
    title: "",
    eventDate: "",
    startTime: "",
    endTime: "",
    location: "",
    description: "",
    imageUrl: "",
    isActive: true,
    isFeatured: false,
  });

  const { data: events, isLoading } = useQuery<MusicEvent[]>({
    queryKey: ["/api/media/music-events"],
  });

  const { data: musicians } = useQuery<Musician[]>({
    queryKey: ["/api/media/musicians"],
  });
  const { data: plan } = useQuery<{ dates: { date: string; startTime: string; endTime: string }[] }>({
    queryKey: ["/api/media/host-plan", "music"],
  });
  const { data: booking } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });
  const { data: submissions } = useQuery<MusicianSubmission[]>({
    queryKey: ["/api/media/musician-submissions"],
  });
  const [when, setWhen] = useState<"future" | "past">("future");

  const createMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      const res = await apiRequest("POST", "/api/media/music-events", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
      closeDialog();
      toast({ title: "Event added" });
    },
    onError: () => toast({ title: "Failed to add event", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: typeof form }) => {
      const res = await apiRequest("PUT", `/api/media/music-events/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
      closeDialog();
      toast({ title: "Event updated" });
    },
    onError: () => toast({ title: "Failed to update event", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/media/music-events/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-booking"] });
      toast({ title: "Event deleted" });
    },
  });

  const unapproveMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/media/music-booking/events/${id}/unapprove`, {});
      return res.json() as Promise<{ emailSent: boolean; emailError?: string }>;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-events"] });
      queryClient.invalidateQueries({ queryKey: ["/api/media/music-booking"] });
      toast({
        title: "Date unapproved",
        description: result.emailSent ? "The musician was emailed, and the date is open again." : result.emailError,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Could not unapprove that date", description: err.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const resetForm = () => setForm({ musicianId: null, title: "", eventDate: "", startTime: "", endTime: "", location: "", description: "", imageUrl: "", isActive: true, isFeatured: false });

  const closeDialog = () => {
    setShowDialog(false);
    setEditEvent(null);
    resetForm();
  };

  const openCreate = () => {
    resetForm();
    setShowDialog(true);
  };

  const openAssign = (date: string, startTime: string, endTime: string) => {
    setEditEvent(null);
    setForm({
      musicianId: null,
      title: "",
      eventDate: date,
      startTime: startTime.slice(0, 5),
      endTime: endTime.slice(0, 5),
      location: "Pavilion",
      description: "",
      imageUrl: "",
      isActive: true,
      isFeatured: false,
    });
    setShowDialog(true);
  };

  const openEdit = (ev: MusicEvent) => {
    setForm({
      musicianId: ev.musicianId,
      title: ev.title,
      eventDate: ev.eventDate,
      startTime: ev.startTime,
      endTime: ev.endTime || "",
      location: ev.location || "",
      description: ev.description || "",
      imageUrl: ev.imageUrl || "",
      isActive: ev.isActive,
      isFeatured: ev.isFeatured,
    });
    setEditEvent(ev);
    setShowDialog(true);
  };

  const handleSubmit = () => {
    if (!form.title || !form.eventDate || !form.startTime) return;
    if (editEvent) {
      updateMutation.mutate({ id: editEvent.id, data: form });
    } else {
      createMutation.mutate(form);
    }
  };

  const musicianMap = new Map(musicians?.map(m => [m.id, m]) || []);
  const today = todayYmd();
  const activeDates = new Set((events || []).filter((ev) => ev.isActive).map((ev) => ev.eventDate));
  const inPeriod = (date: string) => (when === "future" ? date >= today : date < today);
  const periodEvents = (events || []).filter((ev) => inPeriod(ev.eventDate));
  const periodPlans = (plan?.dates || []).filter((row) => inPeriod(row.date) && !activeDates.has(row.date));
  const groupedEvents = periodEvents.reduce<Record<string, MusicEvent[]>>((acc, ev) => {
    const date = ev.eventDate;
    if (!acc[date]) acc[date] = [];
    acc[date].push(ev);
    return acc;
  }, {});
  const openByDate = new Map(periodPlans.map((row) => [row.date, row]));
  const sortedDates = Array.from(new Set([...Object.keys(groupedEvents), ...periodPlans.map((row) => row.date)])).sort((a, b) => when === "future" ? a.localeCompare(b) : b.localeCompare(a));
  const agreedIds = new Set(booking?.agreedMusicianIds || []);
  const proSigned = (musician: Musician) => {
    if (agreedIds.has(musician.id)) return true;
    const name = musician.name.trim().toLowerCase();
    return (submissions || []).some((submission) => submission.status === "approved" && submission.proAcknowledged && submission.musicianName.trim().toLowerCase() === name);
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <MediaDayBannersSection
        heading="Special day labels (public calendar)"
        description={<>Shown above performances on that calendar day. Managed here only — not inside Add Event.</>}
        publicPathLabel="/music"
        mediaListUrl="/api/media/music-day-banners"
        publicListUrl="/api/public/music-day-banners"
        addButtonTestId="button-add-music-day-banner"
      />
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold" data-testid="text-schedule-heading">Music Schedule</h2>
          <Tabs value={when} onValueChange={(value) => setWhen(value as "future" | "past")}>
            <TabsList>
              <TabsTrigger value="future" data-testid="tab-music-schedule-future">Future dates</TabsTrigger>
              <TabsTrigger value="past" data-testid="tab-music-schedule-past">Past dates</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => window.open("/music", "_blank")} data-testid="button-preview-music-calendar">
            <Eye className="w-4 h-4 mr-2" /> Preview Calendar
          </Button>
          <Button onClick={openCreate} data-testid="button-add-music-event">
            <Plus className="w-4 h-4 mr-2" /> Add Event
          </Button>
        </div>
      </div>

      {sortedDates.length === 0 ? (
        <Card className="p-8 text-center">
          <Calendar className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">{when === "future" ? "No future dates" : "No past dates"}</h3>
          <p className="text-muted-foreground mb-4">
            {when === "future"
              ? "Choose days on Planning. They show up here so a musician can be assigned."
              : "Past performances will collect here."}
          </p>
          <Button onClick={openCreate} data-testid="button-add-first-event">
            <Plus className="w-4 h-4 mr-2" /> Add Event
          </Button>
        </Card>
      ) : (
        <div className="space-y-6">
          {sortedDates.map(date => (
            <div key={date} className="space-y-3">
              <h3 className="text-sm font-medium text-muted-foreground" data-testid={`text-date-group-${date}`}>
                {formatScheduleDate(date)}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {openByDate.get(date) && (
                  <Card data-testid={`card-open-music-${date}`}>
                    <CardContent className="p-4 space-y-2">
                      <h4 className="font-semibold">Music planned</h4>
                      <p className="text-sm text-muted-foreground">
                        {formatTime12(openByDate.get(date)!.startTime)}–{formatTime12(openByDate.get(date)!.endTime)}
                      </p>
                      <Badge variant="outline">No musician assigned</Badge>
                      <div>
                        <Button type="button" size="sm" onClick={() => openAssign(date, openByDate.get(date)!.startTime, openByDate.get(date)!.endTime)} data-testid={`button-assign-musician-${date}`}>
                          Assign Musician
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}
                {(groupedEvents[date] || []).map(ev => {
                  const musician = ev.musicianId ? musicianMap.get(ev.musicianId) : null;
                  const signed = musician ? proSigned(musician) : false;
                  return (
                    <Card key={ev.id} className="overflow-visible" data-testid={`card-music-event-${ev.id}`}>
                      <CardContent className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="font-semibold truncate" data-testid={`text-event-title-${ev.id}`}>{ev.title}</h4>
                            {musician && (
                              <span className="text-sm text-muted-foreground flex items-center gap-1">
                                <Music className="w-3 h-3" /> {musician.name}
                                {musician.genre && <Badge variant="outline" className="ml-1">{musician.genre}</Badge>}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <Button size="icon" variant="ghost" onClick={() => openEdit(ev)} data-testid={`button-edit-event-${ev.id}`}>
                              <Pencil className="w-4 h-4" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => window.open("/music", "_blank")} title="Preview Calendar">
                              <Eye className="w-4 h-4" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => window.open(`/music?event=${ev.id}`, "_blank")} title="Preview Event">
                              <Calendar className="w-4 h-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => {
                                if (confirm(`Delete "${ev.title}"?`)) deleteMutation.mutate(ev.id);
                              }}
                              data-testid={`button-delete-event-${ev.id}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatTime12(ev.startTime)}{ev.endTime ? ` - ${formatTime12(ev.endTime)}` : ""}
                          </span>
                          {ev.location && (
                            <span className="flex items-center gap-1">
                              <MapPin className="w-3 h-3" /> {ev.location}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant={ev.isActive ? "default" : "secondary"}>
                            {ev.isActive ? "Active" : "Inactive"}
                          </Badge>
                          {musician && (
                            <Badge variant={signed ? "default" : "destructive"}>
                              {signed ? "PRO signed" : "PRO not signed"}
                            </Badge>
                          )}
                          {ev.isFeatured && <Badge variant="outline">Featured</Badge>}
                        </div>
                        {ev.musicianId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={unapproveMutation.isPending}
                            onClick={() => {
                              const who = musician?.name || ev.title;
                              if (!confirm(`Unapprove ${who} on ${formatScheduleDate(ev.eventDate)}? The musician comes off the schedule and the date opens again.`)) return;
                              unapproveMutation.mutate(ev.id);
                            }}
                            data-testid={`button-unapprove-event-${ev.id}`}
                          >
                            Unapprove
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={showDialog || !!editEvent} onOpenChange={(v) => { if (!v) closeDialog(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editEvent ? "Edit Event" : "Add Music Event"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label>Musician *</Label>
              <Select
                value={form.musicianId ? String(form.musicianId) : "none"}
                onValueChange={v => {
                  const mid = v === "none" ? null : parseInt(v);
                  const musician = mid ? (musicians || []).find(m => m.id === mid) : null;
                  setForm(p => ({
                    ...p,
                    musicianId: mid,
                    title: musician ? `${musician.name} Live` : p.title,
                  }));
                }}
              >
                <SelectTrigger data-testid="select-event-musician">
                  <SelectValue placeholder="Select Approved Musician" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Select Approved Musician</SelectItem>
                  {(musicians || []).filter(m => m.isApproved).map(m => (
                    <SelectItem key={m.id} value={String(m.id)}>{m.name}{m.genre ? ` (${m.genre})` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} placeholder="Event title" data-testid="input-event-title" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Date *</Label>
                <Input type="date" value={form.eventDate} onChange={e => setForm(p => ({ ...p, eventDate: e.target.value }))} data-testid="input-event-date" />
              </div>
              <div className="space-y-2">
                <Label>Location</Label>
                <Input value={form.location} onChange={e => setForm(p => ({ ...p, location: e.target.value }))} placeholder="e.g., Pavilion" data-testid="input-event-location" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Time *</Label>
                <Input type="time" value={form.startTime} onChange={e => setForm(p => ({ ...p, startTime: e.target.value }))} data-testid="input-event-start-time" />
              </div>
              <div className="space-y-2">
                <Label>End Time</Label>
                <Input type="time" value={form.endTime} onChange={e => setForm(p => ({ ...p, endTime: e.target.value }))} data-testid="input-event-end-time" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Event description" data-testid="input-event-description" />
            </div>
            <div className="space-y-2">
              <Label>Image URL</Label>
              <Input value={form.imageUrl} onChange={e => setForm(p => ({ ...p, imageUrl: e.target.value }))} placeholder="https://..." data-testid="input-event-image" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Active</Label>
                <p className="text-xs text-muted-foreground">Show in public calendar</p>
              </div>
              <Switch checked={form.isActive} onCheckedChange={v => setForm(p => ({ ...p, isActive: v }))} data-testid="switch-event-active" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Featured</Label>
                <p className="text-xs text-muted-foreground">Highlight this event</p>
              </div>
              <Switch checked={form.isFeatured} onCheckedChange={v => setForm(p => ({ ...p, isFeatured: v }))} data-testid="switch-event-featured" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} data-testid="button-cancel-event">Cancel</Button>
            <Button
              onClick={handleSubmit}
              disabled={!form.title || !form.eventDate || !form.startTime || createMutation.isPending || updateMutation.isPending}
              data-testid="button-save-event"
            >
              {editEvent ? "Save Changes" : "Add Event"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function sameMusician(submission: MusicianSubmission, reply: BookingInboxItem): boolean {
  const email = submission.contactEmail.trim().toLowerCase();
  const replyEmail = reply.contactEmail?.trim().toLowerCase() || "";
  if (email && replyEmail && email === replyEmail) return true;
  return submission.musicianName.trim().toLowerCase() === reply.musicianName.trim().toLowerCase();
}

function formatCheckedDate(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function SubmissionsPanel() {
  const { toast } = useToast();
  const [reviewSubmission, setReviewSubmission] = useState<MusicianSubmission | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");

  const { data: submissions, isLoading } = useQuery<MusicianSubmission[]>({
    queryKey: ["/api/media/musician-submissions"],
  });
  const { data: bookingOverview } = useQuery<MusicBookingOverview>({
    queryKey: ["/api/media/music-booking"],
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, status, reviewNotes }: { id: number; status: string; reviewNotes: string }) => {
      const res = await apiRequest("PUT", `/api/media/musician-submissions/${id}`, { status, reviewNotes });
      return res.json();
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/media/musician-submissions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/media/musicians"] });
      setReviewSubmission(null);
      setReviewNotes("");
      toast({ title: vars.status === "approved" ? "Submission approved - musician created" : "Submission declined" });
    },
    onError: () => toast({ title: "Failed to review submission", variant: "destructive" }),
  });

  const statusBadge = (status: string) => {
    switch (status) {
      case "pending": return <Badge variant="outline">Pending</Badge>;
      case "approved": return <Badge variant="default">Approved</Badge>;
      case "declined": return <Badge variant="secondary">Declined</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h2 className="text-lg font-semibold" data-testid="text-checked-dates-heading">Dates musicians checked</h2>
        <p className="text-sm text-muted-foreground">
          The invitation email opens a calendar. Each musician checks the dates they can play and submits them. Those dates are listed here so you can approve one and book it.
        </p>
        <MusicDateReplies />
      </div>

      <h2 className="text-lg font-semibold" data-testid="text-submissions-heading">Musician Submissions</h2>

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (!submissions || submissions.length === 0) ? (
        <Card className="p-8 text-center">
          <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold mb-2">No Submissions</h3>
          <p className="text-muted-foreground">Musician submissions will appear here when they apply through the public form.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {submissions.map(sub => {
            const replies = (bookingOverview?.inbox || []).filter((reply) => sameMusician(sub, reply));
            const checkedDates = replies.flatMap((reply) => reply.dates.map((slot) => ({ ...slot, invitationName: reply.invitationName })));
            return (
            <Card key={sub.id} className="overflow-visible" data-testid={`card-submission-${sub.id}`}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-semibold truncate" data-testid={`text-submission-name-${sub.id}`}>{sub.musicianName}</h4>
                    {sub.genre && <p className="text-sm text-muted-foreground">{sub.genre}</p>}
                  </div>
                  <div className="flex-shrink-0">
                    {statusBadge(sub.status)}
                  </div>
                </div>

                {sub.bio && <p className="text-sm text-muted-foreground line-clamp-2">{sub.bio}</p>}

                <div className="space-y-1 text-sm">
                  <p className="flex items-center gap-1 text-muted-foreground">
                    <Mail className="w-3 h-3" /> {sub.contactEmail}
                  </p>
                  {sub.contactPhone && (
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <Phone className="w-3 h-3" /> {sub.contactPhone}
                    </p>
                  )}
                  {sub.websiteUrl && (
                    <a href={sub.websiteUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-muted-foreground">
                      <Globe className="w-3 h-3" /> Website <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <div className="space-y-1">
                  <p className="text-xs font-medium">Dates checked:</p>
                  {checkedDates.length === 0 ? (
                    <p className="text-xs text-muted-foreground" data-testid={`text-submission-dates-${sub.id}`}>No invitation dates submitted yet.</p>
                  ) : (
                    <ul className="space-y-1" data-testid={`text-submission-dates-${sub.id}`}>
                      {checkedDates.map((slot) => (
                        <li key={`${slot.invitationName}-${slot.date}`} className="text-xs text-muted-foreground">
                          {formatCheckedDate(slot.date)} · {slot.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-1">
                  <p className="text-xs font-medium">Song List:</p>
                  <p className="text-xs text-muted-foreground whitespace-pre-wrap line-clamp-3">{sub.songList}</p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant={sub.proAcknowledged ? "default" : "destructive"}>
                    {sub.proAcknowledged ? "PRO Acknowledged" : "PRO Not Acknowledged"}
                  </Badge>
                </div>

                {sub.message && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">Message:</p>
                    <p className="text-xs text-muted-foreground line-clamp-2">{sub.message}</p>
                  </div>
                )}

                {sub.reviewNotes && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium">Review Notes:</p>
                    <p className="text-xs text-muted-foreground">{sub.reviewNotes}</p>
                  </div>
                )}

                <p className="text-xs text-muted-foreground">
                  Submitted {sub.createdAt ? format(new Date(sub.createdAt), "MMM d, yyyy") : "N/A"}
                </p>

                {sub.status === "pending" && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="default"
                      onClick={() => { setReviewSubmission(sub); setReviewNotes(""); }}
                      className="flex items-center gap-1"
                      data-testid={`button-review-submission-${sub.id}`}
                    >
                      <CheckCircle className="w-4 h-4" /> Review
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      <Dialog open={!!reviewSubmission} onOpenChange={(v) => { if (!v) { setReviewSubmission(null); setReviewNotes(""); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Review Submission: {reviewSubmission?.musicianName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-sm"><strong>Genre:</strong> {reviewSubmission?.genre || "Not specified"}</p>
              <p className="text-sm"><strong>Email:</strong> {reviewSubmission?.contactEmail}</p>
              {reviewSubmission?.contactPhone && <p className="text-sm"><strong>Phone:</strong> {reviewSubmission.contactPhone}</p>}
              <p className="text-sm"><strong>PRO Acknowledged:</strong> {reviewSubmission?.proAcknowledged ? "Yes" : "No"}</p>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">Song List:</p>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{reviewSubmission?.songList}</p>
            </div>
            <div className="space-y-2">
              <Label>Review Notes (optional)</Label>
              <Textarea value={reviewNotes} onChange={e => setReviewNotes(e.target.value)} placeholder="Notes about this decision..." data-testid="input-review-notes" />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => {
                if (reviewSubmission) {
                  reviewMutation.mutate({ id: reviewSubmission.id, status: "declined", reviewNotes });
                }
              }}
              disabled={reviewMutation.isPending}
              className="flex items-center gap-1"
              data-testid="button-decline-submission"
            >
              <XCircle className="w-4 h-4" /> Decline
            </Button>
            <Button
              onClick={() => {
                if (reviewSubmission) {
                  reviewMutation.mutate({ id: reviewSubmission.id, status: "approved", reviewNotes });
                }
              }}
              disabled={reviewMutation.isPending}
              className="flex items-center gap-1"
              data-testid="button-approve-submission"
            >
              <CheckCircle className="w-4 h-4" /> Approve
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LinksPanel() {
  const { toast } = useToast();
  const baseUrl = window.location.origin;

  const links = [
    {
      label: "Music Lineup Page",
      description: "Public page showing upcoming live music performances with musician cards, photos, and details. Share this with customers or link from your website.",
      url: `${baseUrl}/music`,
      embedUrl: `${baseUrl}/music?embed=1`,
    },
    {
      label: "Musician Submission Form",
      description: "Public page where new musicians can apply to perform at your venue. Includes the PRO licensing policy notice and requires a song list. Share this link with musicians who want to book a gig.",
      url: `${baseUrl}/music#submit`,
      embedUrl: `${baseUrl}/music?embed=1#submit`,
      note: "The submission form is at the bottom of the Music Lineup page.",
    },
    {
      label: "Events Schedule",
      description: "Public page showing upcoming special events with dates, details, and ticket links. Share this with customers or embed on your website.",
      url: `${baseUrl}/events`,
      embedUrl: `${baseUrl}/events?embed=1`,
    },
  ];

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied!", description: `${label} copied to clipboard.` });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="text-lg font-semibold">Public Links & Embed Codes</h3>
        <span className="text-sm text-muted-foreground block">Share these links or embed them on your website using iframes.</span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {links.map((link) => (
          <Card key={link.label} className="overflow-visible">
            <CardContent className="p-5 space-y-4">
              <div>
                <h4 className="font-semibold flex items-center gap-2" data-testid={`text-link-label-${link.label}`}>
                  <Globe className="h-4 w-4 text-muted-foreground" />
                  {link.label}
                </h4>
                <span className="text-sm text-muted-foreground mt-1 block">{link.description}</span>
                {link.note && (
                  <span className="text-xs text-muted-foreground italic mt-1 block">{link.note}</span>
                )}
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Direct Link</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={link.url}
                      className="text-sm font-mono"
                      data-testid={`input-direct-link-${link.label}`}
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => copyToClipboard(link.url, "Direct link")}
                      data-testid={`button-copy-link-${link.label}`}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => window.open(link.url, "_blank")}
                      data-testid={`button-open-link-${link.label}`}
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Embed Code (iframe)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={`<iframe src="${link.embedUrl}" width="100%" height="800" frameborder="0" style="border:none;"></iframe>`}
                      className="text-sm font-mono"
                      data-testid={`input-embed-code-${link.label}`}
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => copyToClipboard(
                        `<iframe src="${link.embedUrl}" width="100%" height="800" frameborder="0" style="border:none;"></iframe>`,
                        "Embed code"
                      )}
                      data-testid={`button-copy-embed-${link.label}`}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
