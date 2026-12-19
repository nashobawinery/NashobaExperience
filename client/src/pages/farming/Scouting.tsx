import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BLOCK_CROPS } from "@shared/farm-block-geometry";
import { correspondenceTabYears, defaultCorrespondenceYear } from "@shared/farming-scout-years";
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

type ReviewCount = { reports: number; findings: number };

type ReportList = {
  needsReview: { farm: ReviewCount; general: ReviewCount };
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
    scoutId: string | null;
    locationId: string | null;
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

function uncertainCount(text: string): number {
  return (text.match(/\[unreadable\]/gi) ?? []).length + (text.match(/\[unsure:[^\]]*\]/gi) ?? []).length;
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
  const [emailYear, setEmailYear] = useState(() => String(defaultCorrespondenceYear()));
  const [crop, setCrop] = useState("");
  const [problem, setProblem] = useState("");
  const [locationId, setLocationId] = useState("");
  const [blockId, setBlockId] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);

  const scoutsQuery = useQuery<Scout[]>({ queryKey: ["/api/farming/scouting/scouts"] });
  const problemsQuery = useQuery<Problem[]>({ queryKey: ["/api/farming/scouting/problems"] });
  const locationsQuery = useQuery<{ locations: LocationRow[] }>({ queryKey: ["/api/farming/locations"] });
  const blocksQuery = useQuery<BlockRow[]>({ queryKey: ["/api/farming/blocks"] });
  const listQuery = useQuery<ReportList>({
    queryKey: ["/api/farming/scouting/reports", { kind, year: kind === "general" ? emailYear : year, crop, problem, locationId, blockId, q: search }],
    queryFn: async () => {
      const params = new URLSearchParams({ kind });
      if (kind === "general") params.set("year", emailYear);
      else if (year) params.set("year", year);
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

  const blocksHere = (blocksQuery.data ?? []).filter((block) => block.active && (!locationId || block.locationId === locationId));
  const filtersOn = Boolean((kind === "farm" && year) || crop || problem || locationId || blockId || search.trim());
  const emailYears = correspondenceTabYears(new Date(), (listQuery.data?.years ?? []).map((item) => Number(item)));
  const review = listQuery.data?.needsReview;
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

  function showKind(next: Kind) {
    setKind(next);
    setOpenId(null);
    if (next === "general") {
      setLocationId("");
      setBlockId("");
    }
  }

  function clearFilters() {
    setYear("");
    setCrop("");
    setProblem("");
    setLocationId("");
    setBlockId("");
    setSearch("");
  }

  if (openId) {
    return (
      <div className="grid gap-4">
        {!detailQuery.data && (
          <Button type="button" className="min-h-11 w-fit" variant="outline" onClick={() => setOpenId(null)}>Back to list</Button>
        )}
        {detailQuery.isLoading && <p className="text-sm text-muted-foreground">Loading report...</p>}
        {detailQuery.isError && <p className="text-sm text-destructive">{message(detailQuery.error as Error)}</p>}
        {detailQuery.data && (
          <ReportView
            detail={detailQuery.data}
            canWrite={canWrite}
            scouts={(scoutsQuery.data ?? []).filter((scout) => scout.active)}
            locations={(locationsQuery.data?.locations ?? []).filter((item) => item.active)}
            problems={problemsQuery.data ?? []}
            onChanged={refreshScouting}
            onBack={() => setOpenId(null)}
            onOpen={setOpenId}
            onError={toastError}
          />
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" variant={kind === "farm" ? "default" : "outline"} onClick={() => showKind("farm")}>
          Our orchard ({review?.farm.reports ?? 0} reports, {review?.farm.findings ?? 0} findings)
        </Button>
        <Button type="button" className="min-h-11" variant={kind === "general" ? "default" : "outline"} onClick={() => showKind("general")}>
          General season emails ({review?.general.reports ?? 0} reports, {review?.general.findings ?? 0} findings)
        </Button>
      </div>
      {kind === "general" && <p className="text-sm">General advice, not seen on our farm. Kathleen Leahy of Polaris.</p>}
      {kind === "general" && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Correspondence year">
          {emailYears.map((item) => (
            <Button
              key={item}
              type="button"
              role="tab"
              aria-selected={emailYear === String(item)}
              className="min-h-11"
              variant={emailYear === String(item) ? "default" : "outline"}
              onClick={() => { setEmailYear(String(item)); setOpenId(null); }}
            >
              {item}
            </Button>
          ))}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        {kind === "farm" && (
        <label className="grid gap-1 text-sm">Year
          <select className={fieldClass} value={year} onChange={(event) => setYear(event.target.value)}>
            <option value="">All years</option>
            {(listQuery.data?.years ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        )}
        <label className="grid gap-1 text-sm">Crop
          <select className={fieldClass} value={crop} onChange={(event) => setCrop(event.target.value)}>
            <option value="">Any crop</option>
            {BLOCK_CROPS.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Problem
          <select className={fieldClass} value={problem} onChange={(event) => setProblem(event.target.value)}>
            <option value="">Any problem</option>
            {(problemsQuery.data ?? []).map((item) => <option key={item.key} value={item.key}>{item.problem}</option>)}
          </select>
        </label>
        {kind === "farm" && (
          <label className="grid gap-1 text-sm">Location
            <select className={fieldClass} value={locationId} onChange={(event) => { setLocationId(event.target.value); setBlockId(""); }}>
              <option value="">Any location</option>
              {(locationsQuery.data?.locations ?? []).filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
        {kind === "farm" && (
          <label className="grid gap-1 text-sm">Block
            <select className={fieldClass} value={blockId} onChange={(event) => setBlockId(event.target.value)}>
              <option value="">Any block</option>
              {blocksHere.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}
            </select>
          </label>
        )}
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
      {!listQuery.isLoading && !listQuery.isError && (listQuery.data?.reports.length ?? 0) === 0 && (
        <div className="grid gap-2">
          <p className="text-sm">{filtersOn ? "Nothing matches." : kind === "general" ? `No correspondences for ${emailYear} yet.` : "No reports yet."}</p>
          {filtersOn && <Button type="button" className="min-h-11 w-fit" variant="outline" onClick={clearFilters}>Clear filters</Button>}
        </div>
      )}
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
          disabled={!listQuery.data || confirmingAll}
          onClick={async () => {
            const drafts = (listQuery.data?.reports ?? []).filter((report) => report.status === "draft");
            setConfirmingAll(true);
            try {
              await apiRequest("POST", "/api/farming/scouting/confirm-all", {
                reports: drafts.map((report) => ({ id: report.id, updatedAt: report.updatedAt })),
              });
              refreshScouting();
              toast({ title: "General emails confirmed" });
            } catch (error) {
              toastError(error as Error, "Could not confirm the emails");
            } finally {
              setConfirmingAll(false);
            }
          }}
        >
          Confirm all
        </Button>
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
  const [pages, setPages] = useState<{ key: string; file: File; url: string }[]>([]);
  const [notice, setNotice] = useState("");
  const cameraRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);

  function addPages(list: FileList | null) {
    const next = Array.from(list ?? []);
    if (next.length === 0) return;
    setPages((current) => [
      ...current,
      ...next.map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}-${current.length}-${Math.random()}`, file, url: URL.createObjectURL(file) })),
    ]);
  }

  function movePage(index: number, direction: -1 | 1) {
    setPages((current) => {
      const next = index + direction;
      if (next < 0 || next >= current.length) return current;
      const copy = [...current];
      const [page] = copy.splice(index, 1);
      copy.splice(next, 0, page);
      return copy;
    });
  }

  function removePage(index: number) {
    setPages((current) => {
      const page = current[index];
      if (page) URL.revokeObjectURL(page.url);
      return current.filter((_, item) => item !== index);
    });
  }

  const save = useMutation({
    mutationFn: async () => {
      const files = pages.map((page) => page.file);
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
      setPages((current) => {
        for (const page of current) URL.revokeObjectURL(page.url);
        return [];
      });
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
      <div className="flex flex-wrap gap-2">
        <input ref={cameraRef} className="hidden" type="file" accept="image/jpeg,image/png" capture="environment" onChange={(event) => { addPages(event.target.files); event.target.value = ""; }} />
        <input ref={filesRef} className="hidden" type="file" accept="image/jpeg,image/png,application/pdf" multiple onChange={(event) => { addPages(event.target.files); event.target.value = ""; }} />
        <Button type="button" className="min-h-11" variant="outline" onClick={() => cameraRef.current?.click()}>Take photo</Button>
        <Button type="button" className="min-h-11" variant="outline" onClick={() => filesRef.current?.click()}>Choose files</Button>
      </div>
      {pages.map((page, index) => (
        <div key={page.key} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-8">{index + 1}.</span>
          <span className="min-w-0 flex-1 truncate">{page.file.name}</span>
          <Button type="button" className="min-h-11" variant="outline" onClick={() => movePage(index, -1)} disabled={index === 0}>Move up</Button>
          <Button type="button" className="min-h-11" variant="outline" onClick={() => movePage(index, 1)} disabled={index === pages.length - 1}>Move down</Button>
          <Button type="button" className="min-h-11" variant="outline" onClick={() => removePage(index)}>Remove</Button>
        </div>
      ))}
      {notice && <p className="text-sm text-destructive">{notice}</p>}
      <Button type="submit" className="min-h-11 w-fit" disabled={save.isPending}>Save report</Button>
    </form>
  );
}

function ImportEmails({ onSaved, onError }: { onSaved: () => void; onError: (error: Error) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ scoutName: string; reportCount: number; findingCount: number; skipped: number; reports: { title: string; reportDate: string; findingCount: number; skipped: boolean }[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"preview" | "save" | null>(null);

  async function look() {
    if (!file || busy) return;
    if (file.size > 5 * 1024 * 1024) {
      setNotice("The file must be 5 MB or smaller.");
      return;
    }
    const form = new FormData();
    form.set("file", file);
    setBusy("preview");
    try {
      const body = await sendForm("/api/farming/scouting/import/preview", form);
      setPreview(body as NonNullable<typeof preview>);
      setNotice("");
    } catch (error) {
      setPreview(null);
      setNotice(message(error as Error));
      onError(error as Error);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!file || !preview || busy) return;
    const form = new FormData();
    form.set("file", file);
    setBusy("save");
    try {
      const body = await sendForm("/api/farming/scouting/import", form) as { added: number; skipped: number; findings: number };
      setNotice(`Added ${body.added}. Skipped ${body.skipped}. Findings ${body.findings}.`);
      setPreview(null);
      onSaved();
    } catch (error) {
      setNotice(message(error as Error));
      onError(error as Error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-3 rounded-md border p-3">
      <h2 className="font-semibold">Import emails</h2>
      <input className="text-sm" type="file" accept="application/json,.json" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" variant="outline" onClick={() => void look()} disabled={!file || busy !== null}>Preview</Button>
        <Button type="button" className="min-h-11" onClick={() => void save()} disabled={!preview || busy !== null}>Save import</Button>
      </div>
      {preview && (
        <div className="grid gap-1 text-sm">
          <p>{preview.reportCount} emails, {preview.findingCount} findings. {preview.scoutName}. {preview.skipped} already saved.</p>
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
    onSuccess: () => {
      if (!current) {
        setScoutId("");
        setName("");
        setCompany("");
        setEmails("");
        setPhone("");
        setNotes("");
        setActive(true);
      }
      onSaved();
    },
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

function PhotoFrame({ src, alt }: { src: string; alt: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [turns, setTurns] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [boxWidth, setBoxWidth] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const quarter = turns % 2 === 1;
  const across = quarter ? size.h : size.w;
  const scale = across > 0 && boxWidth > 0 ? (boxWidth * zoom) / across : 1;
  const imageWidth = (size.w || 1) * scale;
  const imageHeight = (size.h || 1) * scale;
  const fittedWidth = quarter ? imageHeight : imageWidth;
  const fittedHeight = quarter ? imageWidth : imageHeight;

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => setBoxWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div className="grid gap-2">
      <div ref={frame} className="w-full overflow-auto rounded-md border bg-muted" style={{ height: "70vh" }}>
        <div className="grid place-items-center" style={{ width: Math.max(fittedWidth, boxWidth || 1), height: Math.max(fittedHeight, 1) }}>
          <img
            alt={alt}
            src={src}
            onLoad={(event) => setSize({ w: event.currentTarget.naturalWidth || 1, h: event.currentTarget.naturalHeight || 1 })}
            style={{ width: imageWidth, height: imageHeight, maxWidth: "none", transform: `rotate(${turns * 90}deg)` }}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="min-h-11" variant="outline" onClick={() => setTurns((value) => (value + 1) % 4)}>Rotate</Button>
        <label className="grid gap-1 text-sm">Zoom
          <input type="range" min="1" max="6" step="0.1" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
        </label>
      </div>
    </div>
  );
}

type FindingDraft = {
  blockId: string;
  blockAsWritten: string;
  crop: string;
  problemKey: string;
  problemText: string;
  amountSeen: string;
  growthStage: string;
  advice: string;
  quote: string;
};

function emptyFinding(): FindingDraft {
  return { blockId: "", blockAsWritten: "", crop: "", problemKey: "", problemText: "", amountSeen: "", growthStage: "", advice: "", quote: "" };
}

function FindingFields({
  value,
  onChange,
  blocks,
  problems,
  farm,
}: {
  value: FindingDraft;
  onChange: (value: FindingDraft) => void;
  blocks: { id: string; code: string; name: string }[];
  problems: Problem[];
  farm: boolean;
}) {
  function set<K extends keyof FindingDraft>(key: K, next: FindingDraft[K]) {
    onChange({ ...value, [key]: next });
  }
  return (
    <div className="grid gap-2">
      {farm && (
        <label className="grid gap-1">Block
          <select className={fieldClass} value={value.blockId} onChange={(event) => set("blockId", event.target.value)}>
            <option value="">Not matched</option>
            {blocks.map((block) => <option key={block.id} value={block.id}>{block.code} {block.name}</option>)}
          </select>
        </label>
      )}
      <label className="grid gap-1">Block as written
        <Input className="h-11" value={value.blockAsWritten} onChange={(event) => set("blockAsWritten", event.target.value)} />
      </label>
      <label className="grid gap-1">Crop
        <select className={fieldClass} value={value.crop} onChange={(event) => set("crop", event.target.value)}>
          <option value="">No crop</option>
          {BLOCK_CROPS.map((crop) => <option key={crop} value={crop}>{crop}</option>)}
        </select>
      </label>
      <label className="grid gap-1">Problem
        <select className={fieldClass} value={value.problemKey} onChange={(event) => set("problemKey", event.target.value)}>
          <option value="">Type a problem</option>
          {problems.map((problem) => <option key={problem.key} value={problem.key}>{problem.problem}</option>)}
        </select>
      </label>
      {!value.problemKey && (
        <label className="grid gap-1">Problem as written
          <Input className="h-11" value={value.problemText} onChange={(event) => set("problemText", event.target.value)} />
        </label>
      )}
      <label className="grid gap-1">Amount seen
        <Input className="h-11" value={value.amountSeen} onChange={(event) => set("amountSeen", event.target.value)} />
      </label>
      <label className="grid gap-1">Growth stage
        <Input className="h-11" value={value.growthStage} onChange={(event) => set("growthStage", event.target.value)} />
      </label>
      <label className="grid gap-1">Advice
        <Textarea value={value.advice} onChange={(event) => set("advice", event.target.value)} rows={3} />
      </label>
      <label className="grid gap-1">Quote
        <Textarea value={value.quote} onChange={(event) => set("quote", event.target.value)} rows={3} />
      </label>
    </div>
  );
}

function findingDraft(finding: Finding): FindingDraft {
  return {
    blockId: finding.blockId ?? "",
    blockAsWritten: finding.blockAsWritten ?? "",
    crop: finding.crop ?? "",
    problemKey: finding.problemKey ?? "",
    problemText: finding.problemText ?? "",
    amountSeen: finding.amountSeen ?? "",
    growthStage: finding.growthStage ?? "",
    advice: finding.advice ?? "",
    quote: finding.quote,
  };
}

function sameFinding(left: FindingDraft, right: FindingDraft): boolean {
  return (Object.keys(left) as (keyof FindingDraft)[]).every((key) => left[key] === right[key]);
}

function DraftFindingCard({
  finding,
  reportText,
  farm,
  blocks,
  problems,
  disabled,
  onDirty,
  onSave,
  onConfirm,
  onDismiss,
}: {
  finding: Finding;
  reportText: string;
  farm: boolean;
  blocks: { id: string; code: string; name: string }[];
  problems: Problem[];
  disabled: boolean;
  onDirty: (dirty: boolean) => void;
  onSave: (value: FindingDraft) => Promise<boolean>;
  onConfirm: () => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const saved = findingDraft(finding);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<FindingDraft>(saved);
  const changed = editing && !sameFinding(value, saved);
  const onDirtyRef = useRef(onDirty);
  onDirtyRef.current = onDirty;
  useEffect(() => {
    onDirtyRef.current(changed);
    return () => onDirtyRef.current(false);
  }, [changed]);
  const quoteMissing = Boolean(reportText) && !reportText.includes(finding.quote.trim());
  const blockName = blocks.find((block) => block.id === finding.blockId);
  return (
    <article className="grid gap-2 rounded-md border p-3 text-sm">
      <p className="font-medium">{finding.problemText || finding.problemKey} · {finding.status}</p>
      {quoteMissing && <p>Quote no longer in the text</p>}
      {editing ? (
        <>
          <FindingFields value={value} onChange={setValue} blocks={blocks} problems={problems} farm={farm} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" variant="outline" disabled={disabled} onClick={() => void onSave(value).then((savedFinding) => { if (savedFinding) setEditing(false); })}>Save finding</Button>
            <Button type="button" className="min-h-11" variant="outline" disabled={disabled} onClick={() => { setValue(saved); setEditing(false); }}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          {finding.crop && <p>Crop: {finding.crop}</p>}
          {blockName && <p>Block: {blockName.code} {blockName.name}</p>}
          {finding.blockAsWritten && !finding.blockId && <p>Written as {finding.blockAsWritten}</p>}
          {finding.amountSeen && <p>Amount seen: {finding.amountSeen}</p>}
          {finding.growthStage && <p>Growth stage: {finding.growthStage}</p>}
          {finding.advice && <p className="whitespace-pre-wrap">{finding.advice}</p>}
          <p className="whitespace-pre-wrap">Quote: {finding.quote}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" variant="outline" disabled={disabled} onClick={() => { setValue(saved); setEditing(true); }}>Edit</Button>
            <Button type="button" className="min-h-11" disabled={disabled} onClick={() => void onConfirm()}>Confirm</Button>
            <Button type="button" className="min-h-11" variant="outline" disabled={disabled} onClick={() => void onDismiss()}>Dismiss</Button>
          </div>
        </>
      )}
    </article>
  );
}

function ReportView({
  detail,
  canWrite,
  scouts,
  locations,
  problems,
  onChanged,
  onBack,
  onOpen,
  onError,
}: {
  detail: ReportDetail;
  canWrite: boolean;
  scouts: Scout[];
  locations: LocationRow[];
  problems: Problem[];
  onChanged: () => void;
  onBack: () => void;
  onOpen: (id: string) => void;
  onError: (error: Error, title: string) => void;
}) {
  const report = detail.report;
  const dirtyRef = useRef(false);
  const findingDirty = useRef(new Set<string>());
  const [text, setText] = useState(report.bodyText ?? "");
  const [title, setTitle] = useState(report.title);
  const [scoutId, setScoutId] = useState(report.scoutId ?? "");
  const [reportDate, setReportDate] = useState(report.reportDate);
  const [place, setPlace] = useState(report.locationId ?? "");
  const [stamp, setStamp] = useState(report.updatedAt);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const [added, setAdded] = useState<FindingDraft>(emptyFinding);
  const [adding, setAdding] = useState(false);
  const draft = report.status === "draft";
  const pages = detail.pages;

  useEffect(() => {
    dirtyRef.current = false;
    findingDirty.current.clear();
    setAdding(false);
    setAdded(emptyFinding());
    setText(report.bodyText ?? "");
    setTitle(report.title);
    setScoutId(report.scoutId ?? "");
    setReportDate(report.reportDate);
    setPlace(report.locationId ?? "");
    setStamp(report.updatedAt);
  }, [report.id]);

  useEffect(() => {
    if (dirtyRef.current) return;
    setText(report.bodyText ?? "");
    setTitle(report.title);
    setScoutId(report.scoutId ?? "");
    setReportDate(report.reportDate);
    setPlace(report.locationId ?? "");
    setStamp(report.updatedAt);
  }, [report.updatedAt, report.bodyText, report.title, report.scoutId, report.reportDate, report.locationId]);

  useEffect(() => {
    const dirty = adding && !sameFinding(added, emptyFinding());
    if (dirty) findingDirty.current.add("add");
    else findingDirty.current.delete("add");
  }, [adding, added]);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current && findingDirty.current.size === 0) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  function touch() {
    dirtyRef.current = true;
  }

  function reportBody() {
    return {
      bodyText: text,
      title,
      scoutId,
      reportDate,
      ...(report.kind === "farm" ? { locationId: place } : {}),
      updatedAt: stamp,
    };
  }

  function leave() {
    const unsaved = dirtyRef.current || findingDirty.current.size > 0;
    if (unsaved && !window.confirm("This report has unsaved changes. Leave without saving?")) return;
    onBack();
  }

  function markFinding(id: string, dirty: boolean) {
    if (dirty) findingDirty.current.add(id);
    else findingDirty.current.delete(id);
  }

  async function savedStamp(): Promise<string> {
    if (!dirtyRef.current) return stamp;
    const response = await apiRequest("PUT", `/api/farming/scouting/reports/${report.id}`, reportBody());
    const saved = await response.json() as { updatedAt: string };
    dirtyRef.current = false;
    setStamp(saved.updatedAt);
    return saved.updatedAt;
  }

  async function run(key: string, work: () => Promise<void>, title: string): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = key;
    setBusy(key);
    try {
      await work();
      onChanged();
      return true;
    } catch (error) {
      onError(error as Error, title);
      return false;
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  }

  async function move(pageId: string, direction: -1 | 1) {
    const ids = pages.map((page) => page.id);
    const index = ids.indexOf(pageId);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= ids.length || busy) return;
    const swapped = [...ids];
    [swapped[index], swapped[next]] = [swapped[next], swapped[index]];
    await run("pages", async () => {
      const updatedAt = await savedStamp();
      const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/pages`, { pageIds: swapped, updatedAt });
      const saved = await response.json() as { updatedAt: string };
      setStamp(saved.updatedAt);
    }, "Could not reorder the pages");
  }

  return (
    <section className="grid gap-4 rounded-md border p-3">
      <div className="grid gap-3">
        <Button type="button" className="min-h-11 w-fit" variant="outline" onClick={leave}>Back to list</Button>
        {canWrite && draft ? (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-sm">Title
              <Input className="h-11" value={title} onChange={(event) => { setTitle(event.target.value); touch(); }} />
            </label>
            <label className="grid gap-1 text-sm">Scout
              <select className={fieldClass} value={scoutId} onChange={(event) => { setScoutId(event.target.value); touch(); }}>
                <option value="">Choose a scout</option>
                {scouts.map((scout) => <option key={scout.id} value={scout.id}>{scout.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">Scouting date
              <Input className="h-11" type="date" value={reportDate} onChange={(event) => { setReportDate(event.target.value); touch(); }} />
            </label>
            {report.kind === "farm" && (
              <label className="grid gap-1 text-sm">Location
                <select className={fieldClass} value={place} onChange={(event) => { setPlace(event.target.value); touch(); }}>
                  <option value="">Choose a location</option>
                  {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </label>
            )}
          </div>
        ) : (
          <div>
            <h2 className="text-lg font-semibold">{report.title}</h2>
            <p className="text-sm text-muted-foreground">{report.reportDate} · {report.scoutName || "No scout"} · {report.status}{report.locationName ? ` · ${report.locationName}` : ""}</p>
          </div>
        )}
        <p className="text-sm text-muted-foreground">{report.status}</p>
        {report.generalNote && <p className="text-sm">{report.generalNote}</p>}
        {canWrite && report.kind === "general" && report.status !== "replaced" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm">This report is about our farm
              <select className={fieldClass} value={place} onChange={(event) => setPlace(event.target.value)}>
                <option value="">Choose a location</option>
                {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select>
            </label>
            <Button type="button" className="min-h-11" variant="outline" onClick={() => void run("move", async () => {
              const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/orchard`, { locationId: place, updatedAt: stamp });
              const saved = await response.json() as { updatedAt?: string };
              if (saved.updatedAt) setStamp(saved.updatedAt);
              onChanged();
            }, "Could not move the report")}>Move to our orchard</Button>
          </div>
        )}
        {report.importNote && <p className="whitespace-pre-wrap text-sm">{report.importNote}</p>}
        {report.changeReason && <p className="text-sm">Correction: {report.changeReason}</p>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid gap-3">
          {pages.map((page) => (
            <figure key={page.id} className="grid gap-2">
              {page.mimeType === "application/pdf" ? (
                <div className="grid gap-2">
                  <iframe title={page.filename} className="hidden h-96 w-full rounded-md border md:block" src={`/api/farming/scouting/documents/${page.documentId}`} />
                  <a className="min-h-11 text-sm underline" href={`/api/farming/scouting/documents/${page.documentId}`} target="_blank" rel="noreferrer">Open PDF</a>
                </div>
              ) : (
                <PhotoFrame alt={page.filename} src={`/api/farming/scouting/documents/${page.documentId}`} />
              )}
              {canWrite && draft && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => void move(page.id, -1)}>Move up</Button>
                  <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => void move(page.id, 1)}>Move down</Button>
                </div>
              )}
            </figure>
          ))}
          {canWrite && draft ? (
            <div className="grid gap-2">
              <Label htmlFor="scout-body">Report text</Label>
              <Textarea id="scout-body" value={text} onChange={(event) => { setText(event.target.value); touch(); }} rows={12} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => void run("save", async () => {
                  const response = await apiRequest("PUT", `/api/farming/scouting/reports/${report.id}`, reportBody());
                  const saved = await response.json() as { updatedAt: string };
                  dirtyRef.current = false;
                  setStamp(saved.updatedAt);
                }, "Could not save the text")}>Save text</Button>
                {pages.length > 0 && (
                  <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => void run("read", async () => {
                    const updatedAt = await savedStamp();
                    const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/read`, { updatedAt });
                    const saved = await response.json() as { updatedAt: string };
                    setStamp(saved.updatedAt);
                  }, "Could not read the pages")}>Read handwriting</Button>
                )}
                <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => void run("draft", async () => {
                  const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/findings`, reportBody());
                  const saved = await response.json() as { updatedAt: string };
                  dirtyRef.current = false;
                  setStamp(saved.updatedAt);
                }, "Could not draft findings")}>Draft findings</Button>
                <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => {
                  const marks = uncertainCount(text);
                  if (marks > 0 && !window.confirm(`${marks} unreadable or unsure ${marks === 1 ? "spot is" : "spots are"} still in the text. Confirm it anyway?`)) return;
                  void run("confirm", async () => {
                    const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/confirm`, reportBody());
                    const saved = await response.json() as { updatedAt: string };
                    dirtyRef.current = false;
                    setStamp(saved.updatedAt);
                  }, "Could not confirm the report");
                }}>Confirm text</Button>
              </div>
              {report.aiText && report.aiText !== text && (
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">Reading: {report.aiText}</p>
              )}
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-sm">{report.bodyText}</p>
          )}
          {canWrite && report.status === "confirmed" && (
            <div className="grid gap-2">
              <Label htmlFor="scout-reason">Reason for the correction</Label>
              <Input id="scout-reason" className="h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
              <Button type="button" className="min-h-11 w-fit" variant="outline" disabled={busy !== null} onClick={() => void run("replace", async () => {
                const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/replace`, { reason, updatedAt: stamp });
                const saved = await response.json() as { id: string };
                onOpen(saved.id);
              }, "Could not correct the report")}>Correct this report</Button>
            </div>
          )}
        </div>
        <div className="grid gap-3">
          <h3 className="font-semibold">Findings</h3>
          {detail.findings.length === 0 && <p className="text-sm text-muted-foreground">No findings yet.</p>}
          {detail.findings.map((finding) => (
            canWrite && finding.status === "draft" && report.status !== "replaced" ? (
              <DraftFindingCard
                key={finding.id}
                finding={finding}
                reportText={report.bodyText ?? ""}
                farm={report.kind === "farm"}
                blocks={detail.blocks}
                problems={problems}
                disabled={busy !== null}
                onDirty={(dirty) => markFinding(finding.id, dirty)}
                onSave={(value) => run(`finding-${finding.id}`, async () => {
                  const updatedAt = draft ? await savedStamp() : stamp;
                  const response = await apiRequest("PUT", `/api/farming/scouting/findings/${finding.id}`, { ...value, blockId: value.blockId || null, updatedAt });
                  const saved = await response.json() as { updatedAt: string };
                  setStamp(saved.updatedAt);
                }, "Could not save the finding")}
                onConfirm={async () => {
                  await run(`confirm-${finding.id}`, async () => {
                    const updatedAt = draft ? await savedStamp() : stamp;
                    const response = await apiRequest("POST", `/api/farming/scouting/findings/${finding.id}/confirm`, { updatedAt });
                    const saved = await response.json() as { updatedAt: string };
                    setStamp(saved.updatedAt);
                  }, "Could not confirm the finding");
                }}
                onDismiss={async () => {
                  await run(`dismiss-${finding.id}`, async () => {
                    const updatedAt = draft ? await savedStamp() : stamp;
                    const response = await apiRequest("POST", `/api/farming/scouting/findings/${finding.id}/dismiss`, { updatedAt });
                    const saved = await response.json() as { updatedAt: string };
                    setStamp(saved.updatedAt);
                  }, "Could not dismiss the finding");
                }}
              />
            ) : (
              <article key={finding.id} className="grid gap-2 rounded-md border p-3 text-sm">
                <p className="font-medium">{finding.problemText || finding.problemKey} · {finding.status}</p>
                {finding.crop && <p>Crop: {finding.crop}</p>}
                {finding.amountSeen && <p>Amount seen: {finding.amountSeen}</p>}
                {finding.growthStage && <p>Growth stage: {finding.growthStage}</p>}
                {finding.advice && <p className="whitespace-pre-wrap">{finding.advice}</p>}
                <p className="whitespace-pre-wrap">Quote: {finding.quote}</p>
                {finding.blockAsWritten && !finding.blockId && <p>Written as {finding.blockAsWritten}</p>}
              </article>
            )
          ))}
          {canWrite && report.status !== "replaced" && (
            adding ? (
              <div className="grid gap-2 rounded-md border p-3">
                <h4 className="font-medium">Add a finding</h4>
                <FindingFields value={added} onChange={setAdded} blocks={detail.blocks} problems={problems} farm={report.kind === "farm"} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => void run("add-finding", async () => {
                    const updatedAt = draft ? await savedStamp() : stamp;
                    const response = await apiRequest("POST", `/api/farming/scouting/reports/${report.id}/findings/add`, { ...added, blockId: added.blockId || null, updatedAt });
                    const saved = await response.json() as { updatedAt: string };
                    setStamp(saved.updatedAt);
                    setAdded(emptyFinding());
                    setAdding(false);
                  }, "Could not add the finding")}>Save finding</Button>
                  <Button type="button" className="min-h-11" variant="outline" disabled={busy !== null} onClick={() => { setAdded(emptyFinding()); setAdding(false); }}>Cancel</Button>
                </div>
              </div>
            ) : (
              <Button type="button" className="min-h-11 w-fit" variant="outline" disabled={busy !== null} onClick={() => setAdding(true)}>Add a finding</Button>
            )
          )}
        </div>
      </div>
    </section>
  );
}
