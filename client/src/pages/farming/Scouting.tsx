import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Kind = "farm" | "general";

type Scout = {
  id: string;
  name: string;
  company: string | null;
  emails: string[];
  phone: string | null;
  active: boolean;
  notes: string | null;
  updatedAt: string;
};

type ReportSummary = {
  id: string;
  title: string;
  reportDate: string;
  status: string;
  scoutName: string | null;
  locationName: string | null;
  updatedAt: string;
  findingCount: number;
  draftFindingCount: number;
  generalNote: string | null;
};

type ReportList = {
  needsReview: number;
  years: number[];
  reports: ReportSummary[];
};

type Finding = {
  id: string;
  blockId: string | null;
  blockAsWritten: string | null;
  crop: string | null;
  problemKey: string | null;
  problemText: string | null;
  amountSeen: string | null;
  growthStage: string | null;
  advice: string | null;
  quote: string;
  status: string;
  updatedAt: string;
};

type ReportDetail = {
  report: {
    id: string;
    kind: Kind;
    title: string;
    reportDate: string;
    status: string;
    bodyText: string | null;
    aiText: string | null;
    importNote: string | null;
    scoutName: string | null;
    locationName: string | null;
    changeReason: string | null;
    updatedAt: string;
    generalNote: string | null;
    source: string;
  };
  pages: { id: string; pageNumber: number; documentId: string; mimeType: string; filename: string }[];
  findings: Finding[];
  blocks: { id: string; code: string; name: string }[];
};

type Problem = { key: string; problem: string };
type LocationRow = { id: string; name: string; active: boolean };
type BlockRow = { id: string; code: string; name: string; locationId: string | null; active: boolean; crop: string };

const fieldClass = "flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

function message(error: Error): string {
  return error.message.replace(/^\d+:\s*/, "");
}

async function sendForm(url: string, form: FormData): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method: "POST", body: form, credentials: "include" });
  const text = await response.text();
  let body: { message?: string } = {};
  try {
    body = text ? JSON.parse(text) as { message?: string } : {};
  } catch {
    body = {};
  }
  if (!response.ok) throw new Error(`${response.status}: ${body.message || text || response.statusText}`);
  return body;
}

function refreshScouting() {
  queryClient.invalidateQueries({ queryKey: ["/api/farming/scouting/reports"] });
  queryClient.invalidateQueries({ queryKey: ["/api/farming/scouting/report"] });
  queryClient.invalidateQueries({ queryKey: ["/api/farming/scouting/scouts"] });
}

export default function Scouting({ canWrite }: { canWrite: boolean }) {
  const { toast } = useToast();
  const [kind, setKind] = useState<Kind>("farm");
  const [year, setYear] = useState("");
  const [crop, setCrop] = useState("");
  const [problem, setProblem] = useState("");
  const [locationId, setLocationId] = useState("");
  const [blockId, setBlockId] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Record<string, number>>({});
  const [zoom, setZoom] = useState(1);

  const scoutsQuery = useQuery<Scout[]>({ queryKey: ["/api/farming/scouting/scouts"] });
  const problemsQuery = useQuery<Problem[]>({ queryKey: ["/api/farming/scouting/problems"] });
  const locationsQuery = useQuery<{ locations: LocationRow[] }>({ queryKey: ["/api/farming/locations"] });
  const blocksQuery = useQuery<BlockRow[]>({ queryKey: ["/api/farming/blocks"] });
  const listQuery = useQuery<ReportList>({
    queryKey: ["/api/farming/scouting/reports", { kind, year, crop, problem, locationId, blockId, q: search }],
    queryFn: async () => {
      const params = new URLSearchParams({ kind });
      if (year) params.set("year", year);
      if (crop) params.set("crop", crop);
      if (problem) params.set("problem", problem);
      if (locationId) params.set("locationId", locationId);
      if (blockId) params.set("blockId", blockId);
      if (search.trim()) params.set("q", search.trim());
      const response = await apiRequest("GET", `/api/farming/scouting/reports?${params.toString()}`);
      return response.json() as Promise<ReportList>;
    },
  });
  const detailQuery = useQuery<ReportDetail>({
    queryKey: ["/api/farming/scouting/report", openId],
    enabled: Boolean(openId),
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/farming/scouting/reports/${openId}`);
      return response.json() as Promise<ReportDetail>;
    },
  });

  const crops = useMemo(() => {
    const values = new Set<string>();
    for (const block of blocksQuery.data ?? []) if (block.crop) values.add(block.crop);
    return Array.from(values).sort();
  }, [blocksQuery.data]);
  const blocksHere = (blocksQuery.data ?? []).filter((block) => block.active && (!locationId || block.locationId === locationId));
  const groups = new Map<string, ReportSummary[]>();
  for (const report of listQuery.data?.reports ?? []) {
    const season = report.reportDate.slice(0, 4);
    const list = groups.get(season) ?? [];
    list.push(report);
    groups.set(season, list);
  }

  function toastError(error: Error, title: string) {
    toast({ title, description: message(error), variant: "destructive" });
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" variant={kind === "farm" ? "default" : "outline"} onClick={() => { setKind("farm"); setOpenId(null); }}>Our orchard</Button>
        <Button type="button" className="min-h-11" variant={kind === "general" ? "default" : "outline"} onClick={() => { setKind("general"); setOpenId(null); }}>General season emails</Button>
      </div>
      <p className="text-sm font-medium">Needs review: {listQuery.data?.needsReview ?? 0}</p>
      {kind === "general" && <p className="text-sm">General advice, not seen on our farm</p>}

      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1 text-sm">Year
          <select className={fieldClass} value={year} onChange={(event) => setYear(event.target.value)}>
            <option value="">All years</option>
            {(listQuery.data?.years ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Crop
          <select className={fieldClass} value={crop} onChange={(event) => setCrop(event.target.value)}>
            <option value="">Any crop</option>
            {crops.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Problem
          <select className={fieldClass} value={problem} onChange={(event) => setProblem(event.target.value)}>
            <option value="">Any problem</option>
            {(problemsQuery.data ?? []).map((item) => <option key={item.key} value={item.key}>{item.problem}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Location
          <select className={fieldClass} value={locationId} onChange={(event) => { setLocationId(event.target.value); setBlockId(""); }}>
            <option value="">Any location</option>
            {(locationsQuery.data?.locations ?? []).filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Block
          <select className={fieldClass} value={blockId} onChange={(event) => setBlockId(event.target.value)}>
            <option value="">Any block</option>
            {blocksHere.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Search
          <Input className="h-11" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search the text" />
        </label>
      </div>

      {canWrite && kind === "farm" && (
        <AddReport
          scouts={(scoutsQuery.data ?? []).filter((scout) => scout.active)}
          locations={(locationsQuery.data?.locations ?? []).filter((item) => item.active)}
          onSaved={(id) => { setOpenId(id); refreshScouting(); }}
          onError={(error) => toastError(error, "Could not add the report")}
        />
      )}
      {canWrite && kind === "general" && (
        <ImportEmails
          onSaved={() => { refreshScouting(); toast({ title: "Emails imported" }); }}
          onError={(error) => toastError(error, "Could not import the emails")}
        />
      )}
      {canWrite && <ScoutEditor scouts={scoutsQuery.data ?? []} onSaved={() => queryClient.invalidateQueries({ queryKey: ["/api/farming/scouting/scouts"] })} onError={(error) => toastError(error, "Could not save the scout")} />}

      {listQuery.isLoading && <p className="text-sm text-muted-foreground">Loading reports...</p>}
      {listQuery.isError && <p className="text-sm text-destructive">{message(listQuery.error as Error)}</p>}
      {Array.from(groups.entries()).map(([season, reports]) => (
        <section key={season} className="grid gap-2">
          <h2 className="text-base font-semibold">{season}</h2>
          {reports.map((report: ReportSummary) => (
            <button
              key={report.id}
              type="button"
              className="grid gap-1 rounded-md border p-3 text-left"
              onClick={() => setOpenId(report.id)}
            >
              <span className="font-medium">{report.title}</span>
              <span className="text-sm text-muted-foreground">{report.reportDate} · {report.scoutName || "No scout"} · {report.status} · {report.findingCount} findings</span>
              {report.locationName && <span className="text-sm">{report.locationName}</span>}
              {report.generalNote && <span className="text-sm">{report.generalNote}</span>}
            </button>
          ))}
        </section>
      ))}

      {kind === "general" && canWrite && (
        <Button
          type="button"
          className="min-h-11 w-fit"
          variant="outline"
          disabled={!listQuery.data}
          onClick={async () => {
            const drafts = (listQuery.data?.reports ?? []).filter((report) => report.status === "draft");
            try {
              await apiRequest("POST", "/api/farming/scouting/confirm-all", {
                reports: drafts.map((report) => ({ id: report.id, updatedAt: report.updatedAt })),
              });
              refreshScouting();
              toast({ title: "General emails confirmed" });
            } catch (error) {
              toastError(error as Error, "Could not confirm the emails");
            }
          }}
        >
          Confirm all
        </Button>
      )}

      {detailQuery.data && (
        <ReportView
          detail={detailQuery.data}
          canWrite={canWrite}
          turns={turns}
          zoom={zoom}
          onZoom={setZoom}
          onTurn={(pageId) => setTurns((current) => ({ ...current, [pageId]: ((current[pageId] ?? 0) + 1) % 4 }))}
          onChanged={refreshScouting}
          onOpen={setOpenId}
          onError={toastError}
        />
      )}
    </div>
  );
}

function AddReport({
  scouts,
  locations,
  onSaved,
  onError,
}: {
  scouts: Scout[];
  locations: LocationRow[];
  onSaved: (id: string) => void;
  onError: (error: Error) => void;
}) {
  const [scoutId, setScoutId] = useState("");
  const [reportDate, setReportDate] = useState("");
  const [place, setPlace] = useState("");
  const [title, setTitle] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const heic = files.some((file) => /heic|heif/i.test(file.type) || /\.heic$|\.heif$/i.test(file.name));
      if (heic) throw new Error("Choose a JPEG photo. This phone saved a HEIC photo.");
      if (files.length > 20) throw new Error("A report can have at most 20 pages.");
      if (files.some((file) => file.size > 15 * 1024 * 1024)) throw new Error("Each page must be 15 MB or smaller.");
      const form = new FormData();
      form.set("scoutId", scoutId);
      form.set("reportDate", reportDate);
      form.set("locationId", place);
      if (title.trim()) form.set("title", title.trim());
      if (bodyText.trim()) form.set("bodyText", bodyText.trim());
      for (const file of files) form.append("pages", file);
      const saved = await sendForm("/api/farming/scouting/reports", form);
      return { id: String(saved.id) };
    },
    onSuccess: (saved) => {
      setNotice("");
      setFiles([]);
      onSaved(saved.id);
    },
    onError: (error: Error) => {
      setNotice(message(error));
      onError(error);
    },
  });

  return (
    <form className="grid gap-3 rounded-md border p-3" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      <h2 className="font-semibold">Add report</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1 text-sm">Scout
          <select className={fieldClass} value={scoutId} onChange={(event) => setScoutId(event.target.value)} required>
            <option value="">Choose a scout</option>
            {scouts.map((scout) => <option key={scout.id} value={scout.id}>{scout.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Scouting date
          <Input className="h-11" type="date" value={reportDate} onChange={(event) => setReportDate(event.target.value)} required />
        </label>
        <label className="grid gap-1 text-sm">Location
          <select className={fieldClass} value={place} onChange={(event) => setPlace(event.target.value)} required>
            <option value="">Choose a location</option>
            {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Title
          <Input className="h-11" value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
      </div>
      <label className="grid gap-1 text-sm">Type the report
        <Textarea value={bodyText} onChange={(event) => setBodyText(event.target.value)} rows={4} />
      </label>
      <label className="grid gap-1 text-sm">Photos or PDF
        <input
          className="text-sm"
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          capture="environment"
          multiple
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
        />
      </label>
      {notice && <p className="text-sm text-destructive">{notice}</p>}
      <Button type="submit" className="min-h-11 w-fit" disabled={save.isPending}>Save report</Button>
    </form>
  );
}

function ImportEmails({ onSaved, onError }: { onSaved: () => void; onError: (error: Error) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ scoutName: string; skipped: number; reports: { title: string; reportDate: string; findingCount: number; skipped: boolean }[] } | null>(null);
  const [notice, setNotice] = useState("");

  async function look() {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setNotice("The file must be 5 MB or smaller.");
      return;
    }
    const form = new FormData();
    form.set("file", file);
    try {
      const body = await sendForm("/api/farming/scouting/import/preview", form);
      setPreview(body as NonNullable<typeof preview>);
      setNotice("");
    } catch (error) {
      setPreview(null);
      setNotice(message(error as Error));
      onError(error as Error);
    }
  }

  async function save() {
    if (!file || !preview) return;
    const form = new FormData();
    form.set("file", file);
    try {
      const body = await sendForm("/api/farming/scouting/import", form) as { added: number; skipped: number; findings: number };
      setNotice(`Added ${body.added}. Skipped ${body.skipped}. Findings ${body.findings}.`);
      setPreview(null);
      onSaved();
    } catch (error) {
      setNotice(message(error as Error));
      onError(error as Error);
    }
  }

  return (
    <div className="grid gap-3 rounded-md border p-3">
      <h2 className="font-semibold">Import emails</h2>
      <input className="text-sm" type="file" accept="application/json,.json" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" variant="outline" onClick={() => void look()} disabled={!file}>Preview</Button>
        <Button type="button" className="min-h-11" onClick={() => void save()} disabled={!preview}>Save import</Button>
      </div>
      {preview && (
        <div className="grid gap-1 text-sm">
          <p>{preview.scoutName}. {preview.skipped} already saved.</p>
          {preview.reports.map((report) => (
            <p key={`${report.reportDate}-${report.title}`}>{report.reportDate} {report.title} · {report.findingCount} findings{report.skipped ? " · already saved" : ""}</p>
          ))}
        </div>
      )}
      {notice && <p className="text-sm">{notice}</p>}
    </div>
  );
}

function ScoutEditor({ scouts, onSaved, onError }: { scouts: Scout[]; onSaved: () => void; onError: (error: Error) => void }) {
  const [scoutId, setScoutId] = useState("");
  const current = scouts.find((scout) => scout.id === scoutId);
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [emails, setEmails] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [active, setActive] = useState(true);

  function load(id: string) {
    setScoutId(id);
    const scout = scouts.find((item) => item.id === id);
    setName(scout?.name ?? "");
    setCompany(scout?.company ?? "");
    setEmails((scout?.emails ?? []).join(", "));
    setPhone(scout?.phone ?? "");
    setNotes(scout?.notes ?? "");
    setActive(scout?.active ?? true);
  }

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        company: company.trim() || null,
        emails: emails.split(",").map((email) => email.trim()).filter(Boolean),
        phone: phone.trim() || null,
        notes: notes.trim() || null,
        active,
        updatedAt: current?.updatedAt,
      };
      const response = await apiRequest(current ? "PUT" : "POST", current ? `/api/farming/scouting/scouts/${current.id}` : "/api/farming/scouting/scouts", body);
      return response.json();
    },
    onSuccess: () => onSaved(),
    onError: (error: Error) => onError(error),
  });

  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">Scouts</summary>
      <form className="mt-3 grid gap-3" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <label className="grid gap-1 text-sm">Existing scout
          <select className={fieldClass} value={scoutId} onChange={(event) => load(event.target.value)}>
            <option value="">New scout</option>
            {scouts.map((scout) => <option key={scout.id} value={scout.id}>{scout.name}{scout.active ? "" : " (inactive)"}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Name
          <Input className="h-11" value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="grid gap-1 text-sm">Company
          <Input className="h-11" value={company} onChange={(event) => setCompany(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">Email addresses
          <Input className="h-11" value={emails} onChange={(event) => setEmails(event.target.value)} placeholder="Separated by commas" />
        </label>
        <label className="grid gap-1 text-sm">Phone
          <Input className="h-11" value={phone} onChange={(event) => setPhone(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">Notes
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
          Active
        </label>
        <Button type="submit" className="min-h-11 w-fit" disabled={save.isPending}>Save scout</Button>
      </form>
    </details>
  );
}

function ReportView({
  detail,
  canWrite,
  turns,
  zoom,
  onZoom,
  onTurn,
  onChanged,
  onOpen,
  onError,
}: {
  detail: ReportDetail;
  canWrite: boolean;
  turns: Record<string, number>;
  zoom: number;
  onZoom: (zoom: number) => void;
  onTurn: (pageId: string) => void;
  onChanged: () => void;
  onOpen: (id: string) => void;
  onError: (error: Error, title: string) => void;
}) {
  const report = detail.report;
  const [text, setText] = useState(report.bodyText ?? "");
  useEffect(() => {
    setText(report.bodyText ?? "");
  }, [report.id, report.updatedAt, report.bodyText]);
  const [reason, setReason] = useState("");
  const draft = report.status === "draft";
  const pages = detail.pages;

  async function saveText() {
    try {
      await apiRequest("PUT", `/api/farming/scouting/reports/${report.id}`, { bodyText: text, updatedAt: report.updatedAt });
      onChanged();
    } catch (error) {
      onError(error as Error, "Could not save the text");
    }
  }

  async function move(pageId: string, direction: -1 | 1) {
    const ids = pages.map((page) => page.id);
    const index = ids.indexOf(pageId);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= ids.length) return;
    const swapped = [...ids];
    [swapped[index], swapped[next]] = [swapped[next], swapped[index]];
    try {
      await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/pages`, { pageIds: swapped, updatedAt: report.updatedAt });
      onChanged();
    } catch (error) {
      onError(error as Error, "Could not reorder the pages");
    }
  }

  return (
    <section className="grid gap-4 rounded-md border p-3">
      <div>
        <h2 className="text-lg font-semibold">{report.title}</h2>
        <p className="text-sm text-muted-foreground">{report.reportDate} · {report.scoutName || "No scout"} · {report.status}{report.locationName ? ` · ${report.locationName}` : ""}</p>
        {report.generalNote && <p className="text-sm">{report.generalNote}</p>}
        {report.importNote && <p className="whitespace-pre-wrap text-sm">{report.importNote}</p>}
        {report.changeReason && <p className="text-sm">Correction: {report.changeReason}</p>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid gap-3">
          {pages.length === 0 && <p className="whitespace-pre-wrap text-sm">{report.bodyText}</p>}
          {pages.map((page) => (
            <figure key={page.id} className="grid gap-2">
              {page.mimeType === "application/pdf" ? (
                <iframe title={page.filename} className="h-96 w-full rounded-md border" src={`/api/farming/scouting/documents/${page.documentId}`} />
              ) : (
                <img
                  alt={page.filename}
                  className="max-w-full rounded-md border"
                  style={{ transform: `rotate(${(turns[page.id] ?? 0) * 90}deg) scale(${zoom})`, transformOrigin: "center" }}
                  src={`/api/farming/scouting/documents/${page.documentId}`}
                />
              )}
              {canWrite && draft && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" variant="outline" onClick={() => onTurn(page.id)}>Rotate</Button>
                  <Button type="button" className="min-h-11" variant="outline" onClick={() => move(page.id, -1)}>Move up</Button>
                  <Button type="button" className="min-h-11" variant="outline" onClick={() => move(page.id, 1)}>Move down</Button>
                </div>
              )}
            </figure>
          ))}
          {pages.length > 0 && (
            <label className="grid gap-1 text-sm">Zoom
              <input type="range" min="1" max="3" step="0.1" value={zoom} onChange={(event) => onZoom(Number(event.target.value))} />
            </label>
          )}
          {canWrite && draft && (
            <div className="grid gap-2">
              <Label htmlFor="scout-body">Report text</Label>
              <Textarea id="scout-body" value={text} onChange={(event) => setText(event.target.value)} rows={12} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" variant="outline" onClick={() => void saveText()}>Save text</Button>
                <Button type="button" className="min-h-11" variant="outline" onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/read`, { updatedAt: report.updatedAt });
                    onChanged();
                  } catch (error) {
                    onError(error as Error, "Could not read the pages");
                  }
                }}>Read handwriting</Button>
                <Button type="button" className="min-h-11" variant="outline" onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/findings`, { updatedAt: report.updatedAt });
                    onChanged();
                  } catch (error) {
                    onError(error as Error, "Could not draft findings");
                  }
                }}>Draft findings</Button>
                <Button type="button" className="min-h-11" onClick={async () => {
                  try {
                    await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/confirm`, { updatedAt: report.updatedAt });
                    onChanged();
                  } catch (error) {
                    onError(error as Error, "Could not confirm the report");
                  }
                }}>Confirm text</Button>
              </div>
              {report.aiText && report.aiText !== text && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">Reading: {report.aiText}</p>
              )}
            </div>
          )}
          {!draft && <p className="whitespace-pre-wrap text-sm">{report.bodyText}</p>}
          {canWrite && report.status === "confirmed" && (
            <div className="grid gap-2">
              <Label htmlFor="scout-reason">Reason for the correction</Label>
              <Input id="scout-reason" className="h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
              <Button type="button" className="min-h-11 w-fit" variant="outline" onClick={async () => {
                try {
                  const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/replace`, { reason, updatedAt: report.updatedAt });
                  const saved = await response.json() as { id: string };
                  onOpen(saved.id);
                  onChanged();
                } catch (error) {
                  onError(error as Error, "Could not correct the report");
                }
              }}>Correct this report</Button>
            </div>
          )}
        </div>
        <div className="grid gap-3">
          <h3 className="font-semibold">Findings</h3>
          {detail.findings.length === 0 && <p className="text-sm text-muted-foreground">No findings yet.</p>}
          {detail.findings.map((finding) => (
            <article key={finding.id} className="grid gap-2 rounded-md border p-3 text-sm">
              <p className="font-medium">{finding.problemText || finding.problemKey} · {finding.status}</p>
              {finding.crop && <p>Crop: {finding.crop}</p>}
              {finding.amountSeen && <p>Amount seen: {finding.amountSeen}</p>}
              {finding.growthStage && <p>Growth stage: {finding.growthStage}</p>}
              {finding.advice && <p className="whitespace-pre-wrap">{finding.advice}</p>}
              <p className="whitespace-pre-wrap">Quote: {finding.quote}</p>
              {finding.blockAsWritten && !finding.blockId && <p>Written as {finding.blockAsWritten}</p>}
              {canWrite && draft && report.kind === "farm" && finding.status === "draft" && (
                <label className="grid gap-1">Block
                  <select
                    className={fieldClass}
                    value={finding.blockId ?? ""}
                    onChange={async (event) => {
                      try {
                        await apiRequest("PUT", `/api/farming/scouting/findings/${finding.id}`, {
                          blockId: event.target.value || null,
                          updatedAt: finding.updatedAt,
                        });
                        onChanged();
                      } catch (error) {
                        onError(error as Error, "Could not match the block");
                      }
                    }}
                  >
                    <option value="">Not matched</option>
                    {detail.blocks.map((block) => <option key={block.id} value={block.id}>{block.code} {block.name}</option>)}
                  </select>
                </label>
              )}
              {canWrite && finding.status === "draft" && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" onClick={async () => {
                    try {
                      await apiRequest("POST", `/api/farming/scouting/findings/${finding.id}/confirm`, { updatedAt: finding.updatedAt });
                      onChanged();
                    } catch (error) {
                      onError(error as Error, "Could not confirm the finding");
                    }
                  }}>Confirm</Button>
                  <Button type="button" className="min-h-11" variant="outline" onClick={async () => {
                    try {
                      await apiRequest("POST", `/api/farming/scouting/findings/${finding.id}/dismiss`, { updatedAt: finding.updatedAt });
                      onChanged();
                    } catch (error) {
                      onError(error as Error, "Could not dismiss the finding");
                    }
                  }}>Dismiss</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
