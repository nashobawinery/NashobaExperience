import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { draftUrl, photoSrc } from "@/lib/website-url";
import { useToast } from "@/hooks/use-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MediaPicker } from "@/components/MediaPicker";
import EventBookManager from "@/components/EventBookManager";
import { AlertTriangle, Check, ExternalLink, History, ImagePlus, Loader2, Monitor, Plus, Smartphone, Sparkles, Trash2, Undo2, Upload } from "lucide-react";
import { HOLIDAYS, PHOTOS, TEMPLATES, type Activity, type Holiday, type HolidayRule, type Recipe, type WebsiteContent, type WebsiteHistoryItem, type WebsiteState } from "@shared/website";
import { SITE_PATHS } from "@shared/website-payload";

const API = "/api/media/website";
const HISTORY = `${API}/history`;
type Place = "winery" | "js";
type Change = Record<string, unknown> & { type: string };
type AiResult = { status: "question"; message: string } | { status: "changed"; message: string; changes: { path: string; before: string; after: string }[]; checkNumbers: string[]; state: WebsiteState };
type Shared = { site: WebsiteState; busy: boolean; save: (c: Change, done?: () => void) => void; setSite: (s: WebsiteState) => void; onError: (e: Error) => void };

const cleanError = (e: Error) => e.message.replace(/^\d{3}: /, "");
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const newId = (p: string) => p + Date.now().toString(36) + Math.floor(Math.random() * 1000);
const select = "h-10 rounded-md border border-input bg-background px-3 text-sm";

// ==================== Live preview ====================

function Frame({ src, title, width, height, className = "", onFrame, still }: { src: string; title: string; width: number; height: number; className?: string; onFrame?: (f: HTMLIFrameElement | null) => void; still?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const [shown, setShown] = useState(!still);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / width)));
    ro.observe(box.current);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setShown(true), { rootMargin: "300px" });
    io.observe(box.current);
    return () => { ro.disconnect(); io.disconnect(); };
  }, [width]);
  return (
    <div ref={box} className={`relative w-full overflow-hidden rounded-md border bg-muted ${className}`} style={{ height: height * scale }}>
      {shown && (
        <iframe ref={onFrame} title={title} src={src} tabIndex={still ? -1 : undefined} aria-hidden={still || undefined} style={{ width, height, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", position: "absolute", left: width * scale < (box.current?.clientWidth ?? 0) ? `calc(50% - ${(width * scale) / 2}px)` : 0, pointerEvents: still ? "none" : undefined }} />
      )}
    </div>
  );
}

// ==================== Choosing a photo ====================

function PhotoDialog({ open, onClose, onPick, busy }: { open: boolean; onClose: () => void; onPick: (p: { src: string; alt: string }) => void; busy: boolean }) {
  const [src, setSrc] = useState("");
  const [alt, setAlt] = useState("");
  useEffect(() => { if (open) { setSrc(""); setAlt(""); } }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Choose a photo</DialogTitle>
          <DialogDescription>Pick one from the farm, or use one from your Media Library.</DialogDescription>
        </DialogHeader>
        <MediaPicker label="From the Media Library" value={src.startsWith("/website/") ? "" : src} onChange={setSrc} mediaType="image" placeholder="Choose from the Media Library" />
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {Object.entries(PHOTOS).map(([k, a]) => (
            <button key={k} type="button" aria-pressed={src === `/website/img/${k}.jpg`} onClick={() => { setSrc(`/website/img/${k}.jpg`); setAlt(a); }} className={`rounded-md overflow-hidden border-2 ${src === `/website/img/${k}.jpg` ? "border-primary" : "border-transparent"}`} data-testid={`button-photo-${k}`}>
              <img src={photoSrc(`/website/img/${k}.jpg`)} alt={a} loading="lazy" className="aspect-[4/3] w-full object-cover" />
            </button>
          ))}
        </div>
        <label className="text-sm font-medium space-y-1 block">
          Describe the photo for people who can’t see it
          <Input value={alt} maxLength={200} onChange={(e) => setAlt(e.target.value)} data-testid="input-photo-alt" />
        </label>
        <Button disabled={!src || !alt.trim() || busy} onClick={() => onPick({ src, alt: alt.trim() })} data-testid="button-use-photo">Use this photo</Button>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Pages ====================

type EventView = "page" | "why" | "book";
const EVENT_PAGES: [EventView, string][] = [["page", "Weddings and private events"], ["why", "Why Nashoba"], ["book", "Flip book"]];
const eventViewOf = (slug: string): EventView => slug === "why-nashoba" ? "why" : slug === "celebrate" ? "book" : "page";

function PagesTab({ site, busy, save, setSite, onError, onEventsPage }: Shared & { onEventsPage?: (on: boolean) => void }) {
  const [place, setPlace] = useState<Place>("winery");
  const [page, setPage] = useState("");
  const [eventsView, setEventsView] = useState<EventView | null>(null);
  const [phone, setPhone] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [result, setResult] = useState<AiResult | null>(null);
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const post = (m: object) => frame.current?.contentWindow?.postMessage(m, window.location.origin);
  const latest = useRef(save);
  latest.current = save;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === "website-edit") latest.current({ type: "edit", path: String(e.data.path), value: String(e.data.value) });
      if (e.data?.type === "website-photo") setPhotoPath(String(e.data.path));
      if (e.data?.type === "website-events") setEventsView(eventViewOf(String(e.data.page || "")));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => { post({ type: "website-refresh" }); }, [site.draftVersion]);
  useEffect(() => { onEventsPage?.(!!eventsView); }, [eventsView, onEventsPage]);
  const show = (p: Place, id: string) => { setEventsView(null); setPlace(p); setPage(id); post({ type: "website-go", site: p, page: id }); };

  const jsPages = ["dinner", "lunch", "brunch"];
  const ai = useMutation({
    mutationFn: async (): Promise<AiResult> => (await apiRequest("POST", `${API}/ai`, { draftVersion: site.draftVersion, instruction, viewing: `${place === "js" ? "J's Restaurant" : "the winery"}, ${page ? site.content.activities[page]?.title : "home page"}` })).json(),
    onSuccess: (r) => {
      setResult(r);
      if (r.status === "changed") { setSite(r.state); setInstruction(""); }
    },
    onError,
  });
  const src = useMemo(() => draftUrl(SITE_PATHS.winery, { edit: "1" }), []);
  const onFrame = useCallback((f: HTMLIFrameElement | null) => { frame.current = f; }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <label className="sr-only" htmlFor="website-page">Page</label>
        <select id="website-page" className={select} value={eventsView ? `events/${eventsView}` : `${place}/${page}`} onChange={(e) => { const [p, id] = e.target.value.split("/"); if (p === "events") setEventsView(id as EventView); else show(p as Place, id); }} data-testid="select-website-page">
          <optgroup label="Nashoba Valley Winery">
            <option value="winery/">Home page</option>
            {Object.entries(site.content.activities).filter(([k]) => !jsPages.includes(k)).map(([k, a]) => <option key={k} value={`winery/${k}`}>{a.title}</option>)}
          </optgroup>
          <optgroup label="J’s Restaurant">
            <option value="js/">Home page</option>
            {jsPages.filter((k) => site.content.activities[k]).map((k) => <option key={k} value={`js/${k}`}>{site.content.activities[k].title}</option>)}
          </optgroup>
          <optgroup label="Weddings and events">
            {EVENT_PAGES.map(([id, name]) => <option key={id} value={`events/${id}`}>{name}</option>)}
          </optgroup>
        </select>
        {!eventsView && <>
        <Button size="sm" variant={phone ? "outline" : "default"} aria-pressed={!phone} onClick={() => setPhone(false)} data-testid="button-website-computer"><Monitor className="w-4 h-4 mr-2" />Computer</Button>
        <Button size="sm" variant={phone ? "default" : "outline"} aria-pressed={phone} onClick={() => setPhone(true)} data-testid="button-website-phone"><Smartphone className="w-4 h-4 mr-2" />Phone</Button>
        <p className="text-sm text-muted-foreground">Click any words to change them, or press Change photo. Events links open the events pages.</p>
        </>}
      </div>
      {eventsView ? <EventBookManager startView={eventsView} onView={setEventsView} /> : <>
      <Frame src={src} title="Draft website" width={phone ? 390 : 1320} height={phone ? 780 : 860} onFrame={onFrame} />
      <Card className="p-4 space-y-3">
        <label htmlFor="website-instruction" className="font-semibold block">Or tell the AI what to change</label>
        <Textarea id="website-instruction" rows={3} maxLength={2000} value={instruction} disabled={ai.isPending} onChange={(e) => setInstruction(e.target.value)} placeholder="For example: J’s will be closed March 1 to March 9 for spring break" data-testid="input-website-instruction" />
        <Button disabled={busy || ai.isPending || !site.aiReady || instruction.trim().length < 3} onClick={() => ai.mutate()} data-testid="button-website-ai">
          {ai.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
          {ai.isPending ? "Making the change" : "Make the change"}
        </Button>
        {!site.aiReady && <p className="text-sm text-muted-foreground">AI is not set up: OPENAI_API_KEY is missing on the server.</p>}
        {result && (
          <div className="border-t pt-3 space-y-2 text-sm" role="status" data-testid="card-website-result">
            <p>{result.status === "question" && <b>Nothing changed yet. </b>}{result.message}</p>
            {result.status === "changed" && result.checkNumbers.length > 0 && <p className="flex gap-2 font-medium"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />Please check these numbers, which weren’t in your request: {result.checkNumbers.join(", ")}</p>}
            {result.status === "changed" && result.changes.map((c, i) => (
              <div key={i}>
                {c.before && <p className="line-through text-muted-foreground break-words">{c.before}</p>}
                <p className="break-words">{c.after || "Removed"}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
      <PhotoDialog open={!!photoPath} busy={busy} onClose={() => setPhotoPath(null)} onPick={(p) => save({ type: "photo", path: photoPath, ...p }, () => setPhotoPath(null))} />
      </>}
    </div>
  );
}

// ==================== Templates ====================

function TemplatesTab({ site, busy, save, setSite, onError }: Shared) {
  const { toast } = useToast();
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [shot, setShot] = useState<{ name: string; data: string } | null>(null);
  const [adjust, setAdjust] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>("winery");
  const all: { id: string; recipe: Recipe; from?: string }[] = [...site.content.custom.slice().reverse(), ...Object.entries(TEMPLATES).map(([id, recipe]) => ({ id, recipe }))];

  /** Large screenshots are made smaller first, so they upload quickly. */
  const readShot = async (file?: File) => {
    if (!file) return setShot(null);
    try {
      const img = await createImageBitmap(file), k = Math.min(1, 1400 / img.width), c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.min(2200, Math.round(img.height * k));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, Math.round(img.height * k));
      setShot({ name: file.name, data: c.toDataURL("image/jpeg", 0.85) });
    } catch {
      toast({ title: "That file isn’t a picture we can read. Please use a PNG or JPG.", variant: "destructive" });
    }
  };
  const make = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/template`, { draftVersion: site.draftVersion, ...(address.trim() ? { address: address.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(shot ? { screenshot: shot.data } : {}) })).json() as Promise<{ id: string; state: WebsiteState }>,
    onSuccess: (r) => { setSite(r.state); setAddress(""); setNote(""); setShot(null); setOpen(r.id); },
    onError,
  });
  const change = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${API}/template/adjust`, { draftVersion: site.draftVersion, id, request })).json() as Promise<{ id: string; state: WebsiteState }>,
    onSuccess: (r) => { setSite(r.state); setRequest(""); setAdjust(null); toast({ title: "Template changed" }); },
    onError,
  });
  const working = busy || make.isPending || change.isPending;
  const current = open ? all.find((t) => t.id === open) : undefined;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground max-w-[75ch]">A template changes only the look. Your words, photos, hours, menus and features stay the same, and you can switch back at any time.</p>
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Make a template from a website you like</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm font-medium space-y-1">Web address
            <Input value={address} maxLength={400} onChange={(e) => setAddress(e.target.value)} placeholder="https://example.com" disabled={make.isPending} data-testid="input-template-address" />
          </label>
          <label className="text-sm font-medium space-y-1">What you like about it (optional)
            <Input value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} placeholder="The large photos and soft colors" disabled={make.isPending} data-testid="input-template-note" />
          </label>
        </div>
        <label className="text-sm font-medium space-y-1 block">Screenshot (optional, but it gives a closer match)
          <Input key={shot ? "has" : "none"} type="file" accept="image/png,image/jpeg,image/webp" disabled={make.isPending} onChange={(e) => readShot(e.target.files?.[0])} data-testid="input-template-screenshot" />
        </label>
        {shot && <p className="text-sm flex items-center gap-2"><Check className="w-4 h-4" />{shot.name}<Button size="sm" variant="ghost" onClick={() => setShot(null)}>Remove</Button></p>}
        <Button disabled={working || !site.aiReady || !(address.trim() || note.trim() || shot)} onClick={() => make.mutate()} data-testid="button-make-template">
          {make.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
          {make.isPending ? "Looking at the website" : "Make a template"}
        </Button>
        <p className="text-sm text-muted-foreground">It borrows the style, such as colors, lettering and layout. It never copies their logo, words or photos.</p>
      </Card>

      <div className="grid gap-6 md:grid-cols-2 2xl:grid-cols-3">
        {all.map((t) => {
          const inUse = site.content.template === t.id;
          return (
            <Card key={t.id} className="p-4 space-y-3 flex flex-col" data-testid={`card-template-${t.id}`}>
              <Frame still src={draftUrl(SITE_PATHS.winery, { template: t.id, mini: "1", v: JSON.stringify(t.recipe).length + "-" + t.recipe.ground.slice(1) + t.recipe.accent.slice(1) + t.recipe.hero + t.recipe.nav })} title={`${t.recipe.name}, small preview`} width={1320} height={820} />
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{t.recipe.name}</h3>
                {inUse && <Badge data-testid="badge-template-in-use">In use</Badge>}
              </div>
              <p className="text-sm text-muted-foreground flex-1">{t.recipe.why}{t.from ? ` Made from ${t.from}.` : ""}</p>
              {adjust === t.id && (
                <div className="space-y-2">
                  <Textarea rows={2} maxLength={600} value={request} autoFocus onChange={(e) => setRequest(e.target.value)} placeholder="For example: make the red darker and the menu bar plain" aria-label={`What to change about ${t.recipe.name}`} data-testid="input-adjust-template" />
                  <Button size="sm" disabled={working || request.trim().length < 3} onClick={() => change.mutate(t.id)} data-testid="button-adjust-template-go">{change.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Make the change</Button>
                </div>
              )}
              <div className="flex gap-2 flex-wrap">
                {!inUse && <Button size="sm" disabled={working} onClick={() => save({ type: "template", id: t.id })} data-testid={`button-use-template-${t.id}`}>Use this template</Button>}
                <Button size="sm" variant="outline" onClick={() => setOpen(t.id)} data-testid={`button-open-template-${t.id}`}>See it</Button>
                {site.aiReady && <Button size="sm" variant="outline" aria-expanded={adjust === t.id} onClick={() => { setAdjust(adjust === t.id ? null : t.id); setRequest(""); }} data-testid={`button-adjust-template-${t.id}`}>Change with AI</Button>}
                {t.from && !inUse && <Button size="sm" variant="ghost" disabled={working} onClick={() => save({ type: "remove-template", id: t.id })} data-testid={`button-remove-template-${t.id}`}><Trash2 className="w-4 h-4 mr-2" />Remove</Button>}
              </div>
            </Card>
          );
        })}
      </div>

      <Dialog open={!!current} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-[96vw] w-[96vw] max-h-[94vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{current?.recipe.name}</DialogTitle>
            <DialogDescription>{current?.recipe.why}</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant={place === "winery" ? "default" : "outline"} aria-pressed={place === "winery"} onClick={() => setPlace("winery")}>Winery</Button>
            <Button size="sm" variant={place === "js" ? "default" : "outline"} aria-pressed={place === "js"} onClick={() => setPlace("js")} data-testid="button-template-js">J’s Restaurant</Button>
            {current && site.content.template !== current.id && <Button size="sm" disabled={working} onClick={() => save({ type: "template", id: current.id }, () => setOpen(null))} data-testid="button-use-open-template">Use this template</Button>}
          </div>
          {current && <Frame key={current.id + place} src={draftUrl(SITE_PATHS[place], { template: current.id })} title={`${current.recipe.name}, full preview`} width={1320} height={780} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ==================== Hours and closings ====================

const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const;
function PlaceSelect({ value, onChange, both }: { value: string; onChange: (v: any) => void; both?: boolean }) {
  return <select aria-label="Place" className={select} value={value} onChange={(e) => onChange(e.target.value)}><option value="winery">Winery</option><option value="js">J’s</option>{both && <option value="both">Both</option>}</select>;
}

function HoursTab({ site, busy, save }: Shared) {
  type Form = Pick<WebsiteContent, "hours" | "holidays" | "closings" | "special">;
  const from = (c: WebsiteContent): Form => structuredClone({ hours: c.hours, holidays: c.holidays, closings: c.closings, special: c.special });
  const [f, setF] = useState<Form>(() => from(site.content));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(from(site.content)); }, [site.draftVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (fn: (x: Form) => void) => { setDirty(true); setF((old) => { const x = structuredClone(old); fn(x); return x; }); };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const bin = (label: string, fn: () => void) => <Button size="icon" variant="ghost" aria-label={label} title={label} onClick={fn}><Trash2 className="w-4 h-4" /></Button>;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Button disabled={!dirty || busy} onClick={() => save({ type: "hours", ...f }, () => setDirty(false))} data-testid="button-save-hours">Save hours to the draft</Button>
        {dirty && <Button variant="outline" onClick={() => { setDirty(false); setF(from(site.content)); }}>Discard</Button>}
        <p className="text-sm text-muted-foreground">The calendar, the notices on the page and the Ask box all use these.</p>
      </div>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Closings</h3>
        <p className="text-sm text-muted-foreground">A notice appears on the website two weeks before each one starts. The winery and J’s are separate.</p>
        {f.closings.map((c, i) => c.to < today ? null : (
          <div key={c.id} className="flex items-end gap-2 flex-wrap" data-testid="row-closing">
            <PlaceSelect both value={c.place} onChange={(v) => edit((x) => { x.closings[i].place = v; })} />
            <label className="text-sm">First day closed<Input type="date" value={c.from} onChange={(e) => edit((x) => { x.closings[i].from = e.target.value; if (x.closings[i].to < e.target.value) x.closings[i].to = e.target.value; })} /></label>
            <label className="text-sm">Last day closed<Input type="date" value={c.to} min={c.from} onChange={(e) => edit((x) => { x.closings[i].to = e.target.value; })} /></label>
            <label className="text-sm flex-1 min-w-48">Closed for<Input value={c.reason} maxLength={80} placeholder="winter break" onChange={(e) => edit((x) => { x.closings[i].reason = e.target.value; })} data-testid="input-closing-reason" /></label>
            {bin("Remove this closing", () => edit((x) => { x.closings.splice(i, 1); }))}
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => edit((x) => { x.closings.push({ id: newId("c"), place: "js", from: today, to: today, reason: "" }); })} data-testid="button-add-closing"><Plus className="w-4 h-4 mr-2" />Add a closing</Button>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Different hours on one date</h3>
        <p className="text-sm text-muted-foreground">Use this for New Year’s Eve, a private event or an early close. It overrides the holiday setting below.</p>
        {f.special.map((s, i) => s.date < today ? null : (
          <div key={s.id} className="flex items-end gap-2 flex-wrap">
            <PlaceSelect value={s.place} onChange={(v) => edit((x) => { x.special[i].place = v; })} />
            <label className="text-sm">Date<Input type="date" value={s.date} onChange={(e) => edit((x) => { x.special[i].date = e.target.value; })} /></label>
            <label className="text-sm">Opens<Input type="time" value={s.start} onChange={(e) => edit((x) => { x.special[i].start = e.target.value; })} /></label>
            <label className="text-sm">Closes<Input type="time" value={s.end} onChange={(e) => edit((x) => { x.special[i].end = e.target.value; })} /></label>
            {bin("Remove these hours", () => edit((x) => { x.special.splice(i, 1); }))}
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => edit((x) => { x.special.push({ id: newId("s"), place: "winery", date: today, start: "11:00", end: "17:00" }); })} data-testid="button-add-special"><Plus className="w-4 h-4 mr-2" />Add a date</Button>
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Holidays, every year</h3>
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead><tr className="text-left"><th className="pr-6 py-1 font-medium">Holiday</th><th className="pr-6 font-medium">Winery</th><th className="font-medium">J’s</th></tr></thead>
            <tbody>
              {(Object.entries(HOLIDAYS) as [Holiday, string][]).map(([k, name]) => (
                <tr key={k}>
                  <td className="pr-6 py-1">{name}</td>
                  {(["winery", "js"] as const).map((p) => (
                    <td key={p} className="pr-6 py-1">
                      <select aria-label={`${name}, ${p === "js" ? "J’s" : "winery"}`} className={select} value={f.holidays[k]?.[p] ?? "usual"} onChange={(e) => edit((x) => { x.holidays[k] = { ...(x.holidays[k] ?? { winery: "usual", js: "usual" }), [p]: e.target.value as HolidayRule }; })}>
                        <option value="usual">Usual hours</option><option value="closed">Closed</option><option value="ask">Not posted yet</option>
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-4 space-y-4">
        <h3 className="font-semibold">The usual week</h3>
        {(["winery", "js"] as const).map((p) => (
          <div key={p} className="space-y-3">
            <h4 className="text-sm font-semibold">{p === "js" ? "J’s Restaurant" : "Winery"}</h4>
            {f.hours.map((r, i) => r.place !== p ? null : (
              <div key={r.id} className="flex items-end gap-2 flex-wrap border-t pt-3">
                <select aria-label="Activity" className={select} value={r.activity} onChange={(e) => edit((x) => { x.hours[i].activity = e.target.value; })}>{Object.entries(site.content.activities).map(([k, a]) => <option key={k} value={k}>{a.title}</option>)}</select>
                <div className="flex gap-1 flex-wrap" role="group" aria-label="Days">
                  {DAYS.map(([d, n]) => <Button key={d} type="button" size="sm" variant={r.days.includes(d) ? "default" : "outline"} aria-pressed={r.days.includes(d)} className="px-2" onClick={() => edit((x) => { const h = x.hours[i]; h.days = h.days.includes(d) ? h.days.filter((y) => y !== d) : [...h.days, d]; })}>{n}</Button>)}
                </div>
                <label className="text-sm">From<Input type="time" value={r.start} onChange={(e) => edit((x) => { x.hours[i].start = e.target.value; })} /></label>
                <label className="text-sm">To<Input type="time" value={r.end} onChange={(e) => edit((x) => { x.hours[i].end = e.target.value; })} /></label>
                <label className="text-sm">Starts (optional)<Input type="date" value={r.from ?? ""} onChange={(e) => edit((x) => { if (e.target.value) x.hours[i].from = e.target.value; else delete x.hours[i].from; })} /></label>
                <label className="text-sm">Ends (optional)<Input type="date" value={r.until ?? ""} onChange={(e) => edit((x) => { if (e.target.value) x.hours[i].until = e.target.value; else delete x.hours[i].until; })} /></label>
                {r.until && <label className="text-sm flex-1 min-w-64">What to say after it ends (optional)<Input value={r.after ?? ""} maxLength={200} placeholder="A new menu is on its way." onChange={(e) => edit((x) => { x.hours[i].after = e.target.value || undefined; })} /></label>}
                {bin("Remove this line", () => edit((x) => { x.hours.splice(i, 1); }))}
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => edit((x) => { x.hours.push({ id: newId("h"), place: p, activity: p === "js" ? "dinner" : "tasting", days: [6], start: "11:00", end: "17:00" }); })}><Plus className="w-4 h-4 mr-2" />Add a line</Button>
          </div>
        ))}
      </Card>
    </div>
  );
}

// ==================== Activities ====================

const EMPTY: Activity = { title: "", price: "", short: "", body: "", facts: [], photo: { src: "/website/img/aerial.jpg", alt: PHOTOS.aerial }, button: "Book now", link: "" };
function ActivitiesTab({ site, busy, save }: Shared) {
  const [id, setId] = useState<string>("tasting");
  const [a, setA] = useState<Activity>(() => structuredClone(site.content.activities.tasting ?? EMPTY));
  const [photo, setPhoto] = useState(false);
  const adding = id === "";
  const pick = (x: string) => { setId(x); setA(structuredClone(x ? site.content.activities[x] : EMPTY)); };
  useEffect(() => { const x = site.content.activities[id]; if (x) setA(structuredClone(x)); }, [site.draftVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (x: Partial<Activity>) => setA((old) => ({ ...old, ...x }));
  const slug = () => { const s = a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 28) || "activity"; return site.content.activities[s] ? newId("a") : s.length < 2 ? s + "-page" : s; };
  const field = "text-sm font-medium space-y-1 block";
  return (
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <div className="space-y-1">
        {Object.entries(site.content.activities).map(([k, x]) => <Button key={k} variant={k === id ? "secondary" : "ghost"} aria-pressed={k === id} className="w-full justify-start h-auto whitespace-normal text-left" onClick={() => pick(k)} data-testid={`button-activity-${k}`}>{x.title}</Button>)}
        <Button variant="outline" className="w-full" onClick={() => pick("")} data-testid="button-add-activity"><Plus className="w-4 h-4 mr-2" />Add an activity</Button>
      </div>
      <Card className="p-4 space-y-4">
        <p className="text-sm text-muted-foreground">This is the page guests see when they press the activity on the calendar. Music, special events and food trucks make their own pages from their Media Center tabs.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={field}>Name<Input value={a.title} maxLength={90} onChange={(e) => set({ title: e.target.value })} data-testid="input-activity-title" /></label>
          <label className={field}>Price (leave empty if none)<Input value={a.price} maxLength={60} onChange={(e) => set({ price: e.target.value })} data-testid="input-activity-price" /></label>
        </div>
        <label className={field}>One-line description<Input value={a.short} maxLength={300} onChange={(e) => set({ short: e.target.value })} /></label>
        <label className={field}>Full description<Textarea rows={5} value={a.body} maxLength={1800} onChange={(e) => set({ body: e.target.value })} /></label>
        <label className={field}>Good to know, one per line<Textarea rows={5} value={a.facts.join("\n")} onChange={(e) => set({ facts: e.target.value.split("\n") })} /></label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={field}>Booking link<Input value={a.link} maxLength={600} placeholder="https://" onChange={(e) => set({ link: e.target.value.trim() })} data-testid="input-activity-link" /></label>
          <label className={field}>Words on the booking button<Input value={a.button} maxLength={40} onChange={(e) => set({ button: e.target.value })} /></label>
        </div>
        <label className={field}>Menu to show (optional)
          <select className={`${select} block w-full`} value={a.menu ?? ""} onChange={(e) => set({ menu: e.target.value || undefined })}><option value="">None</option>{Object.entries(site.content.menus).map(([k, m]) => <option key={k} value={k}>{m.name}</option>)}</select>
        </label>
        <div className="flex items-center gap-3 flex-wrap">
          <img src={photoSrc(a.photo.src)} alt={a.photo.alt} className="w-40 aspect-[4/3] object-cover rounded-md" />
          <Button size="sm" variant="outline" onClick={() => setPhoto(true)}><ImagePlus className="w-4 h-4 mr-2" />Change photo</Button>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button disabled={busy || !a.title.trim()} onClick={() => { const x = adding ? slug() : id; save({ type: "activity", id: x, activity: { ...a, facts: a.facts.map((l) => l.trim()).filter(Boolean) } }, () => setId(x)); }} data-testid="button-save-activity">Save to the draft</Button>
        </div>
        {adding && <p className="text-sm text-muted-foreground">After saving, open Hours and closings to say which days it runs.</p>}
      </Card>
      <PhotoDialog open={photo} busy={busy} onClose={() => setPhoto(false)} onPick={(p) => { set({ photo: p }); setPhoto(false); }} />
    </div>
  );
}

// ==================== Menus and the Ask box ====================

function SettingsTab({ site, busy, save }: Shared) {
  const [menus, setMenus] = useState(site.content.menus);
  const [facts, setFacts] = useState(site.content.facts);
  useEffect(() => { setMenus(site.content.menus); setFacts(site.content.facts); }, [site.draftVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Accepts the whole embed code from Toast Menu Printer, or just the address inside it. */
  const address = (raw: string) => (/(\/api\/toast\/public\/menu\/[\w-]+\/embed[^"'\s<>]*)/.exec(raw)?.[1] ?? raw.trim()).replace(/&amp;/g, "&");
  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4">
        <h3 className="font-semibold">Menus from Toast</h3>
        <p className="text-sm text-muted-foreground">Dishes and prices update by themselves. Paste a new embed code from Toast Menu Printer only when a new season uses a different menu.</p>
        {Object.entries(menus).map(([k, m]) => (
          <div key={k} className="grid gap-2 md:grid-cols-[200px_minmax(0,1fr)]">
            <Input aria-label="Menu name" value={m.name} maxLength={60} onChange={(e) => setMenus({ ...menus, [k]: { ...m, name: e.target.value } })} />
            <Input aria-label={`Embed address for ${m.name}`} value={m.url} onChange={(e) => setMenus({ ...menus, [k]: { ...m, url: address(e.target.value) } })} />
          </div>
        ))}
        <Button disabled={busy || menus === site.content.menus} onClick={() => save({ type: "menus", menus })} data-testid="button-save-menus">Save menus to the draft</Button>
      </Card>
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">What the Ask box knows</h3>
        <p className="text-sm text-muted-foreground">It already knows the hours, closings, menus, bottles, music and activities. Add anything else guests ask about here. Don’t put private information in this box.</p>
        <Textarea rows={12} maxLength={8000} value={facts} onChange={(e) => setFacts(e.target.value)} aria-label="Facts for the Ask box" data-testid="input-website-facts" />
        <Button disabled={busy || facts === site.content.facts} onClick={() => save({ type: "facts", facts })} data-testid="button-save-facts">Save to the draft</Button>
      </Card>
    </div>
  );
}

// ==================== The Website section ====================

export default function WebsiteManager() {
  const { toast } = useToast();
  const [tab, setTab] = useState("pages");
  const [pagesOnEvents, setPagesOnEvents] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const { data: site, isLoading, error } = useQuery<WebsiteState>({ queryKey: [API] });
  const { data: history } = useQuery<WebsiteHistoryItem[]>({ queryKey: [HISTORY], enabled: showHistory });

  const setSite = (s: WebsiteState) => {
    queryClient.setQueryData([API], s);
    queryClient.invalidateQueries({ queryKey: [HISTORY] });
  };
  const onError = (e: Error) => {
    if (e.message.startsWith("409")) queryClient.invalidateQueries({ queryKey: [API] });
    toast({ title: cleanError(e), variant: "destructive" });
  };
  const change = useMutation({
    mutationFn: async (v: { change: Change; done?: () => void }) => (await apiRequest("POST", `${API}/change`, { draftVersion: queryClient.getQueryData<WebsiteState>([API])!.draftVersion, change: v.change })).json() as Promise<{ message: string; state: WebsiteState }>,
    scope: { id: "website-change" },
    onSuccess: (r, v) => { setSite(r.state); v.done?.(); toast({ title: r.message }); },
    onError,
  });
  const restore = useMutation({
    mutationFn: async (target: "previous" | "live" | number) => (await apiRequest("POST", `${API}/restore`, { draftVersion: site!.draftVersion, target })).json() as Promise<{ message: string; state: WebsiteState }>,
    onSuccess: (r) => { setSite(r.state); toast({ title: r.message }); },
    onError,
  });
  const publish = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/publish`, { draftVersion: site!.draftVersion })).json() as Promise<{ state: WebsiteState }>,
    onSuccess: (r) => { setSite(r.state); toast({ title: "The Nashoba and J’s websites are live" }); },
    onError,
  });

  const busy = change.isPending || restore.isPending || publish.isPending;
  const shared = site && { site, busy, setSite, onError, save: (c: Change, done?: () => void) => change.mutate({ change: c, done }) };
  const tabs = [["pages", "Pages"], ["templates", "Templates"], ["hours", "Hours and closings"], ["activities", "Activities"], ["settings", "Menus and Ask box"], ["events", "Weddings and events"]];

  return (
    <Tabs value={tab} onValueChange={(v) => { setTab(v); if (v !== "pages") setPagesOnEvents(false); }} className="space-y-6">
      <TabsList className="flex-wrap h-auto justify-start">
        {tabs.map(([v, n]) => <TabsTrigger key={v} value={v} data-testid={`tab-website-${v}`}>{n}</TabsTrigger>)}
      </TabsList>

      {tab !== "events" && isLoading && <Skeleton className="h-96 w-full" />}
      {tab !== "events" && !isLoading && !site && (
        <Card className="p-6" data-testid="text-website-error">
          <p>{error ? cleanError(error as Error) : "The website didn’t load."}</p>
          <Button variant="outline" className="mt-4" onClick={() => queryClient.invalidateQueries({ queryKey: [API] })}>Try again</Button>
        </Card>
      )}
      {tab !== "events" && site && !(tab === "pages" && pagesOnEvents) && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="space-y-1">
              <div className="flex items-center gap-3 flex-wrap text-sm font-medium">
                {(["winery", "js"] as const).map((p) => <a key={p} href={SITE_PATHS[p]} target="_blank" rel="noreferrer" className="underline underline-offset-4">{window.location.host + SITE_PATHS[p]}</a>)}
                <Badge variant={site.hasUnpublishedChanges ? "secondary" : "default"} data-testid="badge-website-status">{!site.publishedAt ? "Not published yet" : site.hasUnpublishedChanges ? "Draft has changes" : "Live"}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">{site.publishedAt ? `Published ${when(site.publishedAt)} by ${site.publishedBy}` : "Changes go to the draft. Guests see them only after you publish."}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button variant="outline" disabled={busy || site.draftVersion < 2} onClick={() => restore.mutate("previous")} data-testid="button-undo-website"><Undo2 className="w-4 h-4 mr-2" />Undo</Button>
              <Button variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)} data-testid="button-website-history"><History className="w-4 h-4 mr-2" />History</Button>
              <Button variant="outline" onClick={() => window.open(draftUrl(SITE_PATHS.winery), "_blank")} data-testid="button-open-website-draft"><ExternalLink className="w-4 h-4 mr-2" />Open draft</Button>
              <Button disabled={busy || !site.hasUnpublishedChanges} onClick={() => publish.mutate()} data-testid="button-publish-website">{publish.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}Publish</Button>
            </div>
          </div>
          {showHistory && (
            <Card className="p-4 max-h-80 overflow-y-auto" data-testid="card-website-history">
              {site.publishedAt && site.hasUnpublishedChanges && <Button size="sm" variant="outline" className="mb-3" disabled={busy} onClick={() => restore.mutate("live")}>Back to the live version</Button>}
              <ul className="space-y-3">
                {history?.map((h, i) => (
                  <li key={h.id} className="flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0"><p className="break-words">{h.summary}</p><p className="text-muted-foreground">{when(h.createdAt)}{h.createdBy ? `, ${h.createdBy}` : ""}</p></div>
                    {i > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => restore.mutate(h.id)}>Restore</Button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      {shared && (
        <>
          <TabsContent value="pages"><PagesTab {...shared} onEventsPage={setPagesOnEvents} /></TabsContent>
          <TabsContent value="templates"><TemplatesTab {...shared} /></TabsContent>
          <TabsContent value="hours"><HoursTab {...shared} /></TabsContent>
          <TabsContent value="activities"><ActivitiesTab {...shared} /></TabsContent>
          <TabsContent value="settings"><SettingsTab {...shared} /></TabsContent>
        </>
      )}
      <TabsContent value="events"><EventBookManager /></TabsContent>
    </Tabs>
  );
}
