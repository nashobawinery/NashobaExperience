import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { MediaPicker } from "@/components/MediaPicker";
import { AlertTriangle, Check, Copy, ExternalLink, History, ImagePlus, Loader2, Sparkles, Undo2, Upload } from "lucide-react";
import { EVENT_BOOK_SLUG, EVENT_PAGE_SLUG, EVENT_WHY_SLUG, pageName, type EventBookChange, type EventBookHistoryItem, type EventBookState } from "@shared/event-book";

const API = "/api/media/event-book";
const HISTORY = `${API}/history`;
const PREVIEW_SIZES = {
  phone: { width: 390, height: 844, label: "Phone" },
  tablet: { width: 834, height: 1112, label: "Tablet" },
  computer: { width: 1320, height: 860, label: "Computer" },
} as const;
type PreviewSize = keyof typeof PREVIEW_SIZES;

const EXAMPLES = [
  "On the Pavilion weekdays page, change the evening price for 81–120 guests to $2,400",
  "Add a Christmas party page after the Pavilion weekends page",
  "Change the wedding page heading to “Your winery wedding”",
];

type AiResult =
  | { status: "question"; message: string; suggestions: string[] }
  | { status: "changed"; message: string; changes: EventBookChange[]; checkNumbers: string[]; state: EventBookState };

const cleanError = (e: Error) => e.message.replace(/^\d{3}: /, "");
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type View = "page" | "book" | "why";
const SLUG: Record<View, string> = { page: EVENT_PAGE_SLUG, book: EVENT_BOOK_SLUG, why: EVENT_WHY_SLUG };
const VIEW_NAME: Record<View, string> = { page: "Web page", book: "Flip book", why: "Why Nashoba" };

function Preview({ view, page, version, size, onTooFull, onViewing }: { view: View; page: string; version: number; size: PreviewSize; onTooFull: (ids: string[]) => void; onViewing: (ids: string[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.5);
  const preview = PREVIEW_SIZES[size];

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / preview.width)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [preview.width]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === "event-book-preview") {
        if (e.data.tooFull) onTooFull(e.data.tooFull);
        if (e.data.viewing) onViewing(e.data.viewing);
      }
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === "event-book-saved") {
        queryClient.invalidateQueries({ queryKey: [API] });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onTooFull, onViewing]);

  return (
    <div ref={box} className="relative w-full overflow-clip rounded-md border" style={{ height: preview.height * scale }}>
      <iframe
        ref={frame}
        key={`${view}-${version}-${page}-${size}`}
        title={`Draft: ${VIEW_NAME[view]}`}
        src={`/${SLUG[view]}?preview=draft&v=${version}&page=${encodeURIComponent(page)}`}
        style={{ width: preview.width, height: preview.height, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0" }}
        data-testid="iframe-event-book-preview"
      />
    </div>
  );
}

export default function EventBookManager({ startView = "page", onView }: { startView?: View; onView?: (view: View) => void }) {
  const { toast } = useToast();
  const [instruction, setInstruction] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [showPhoto, setShowPhoto] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [view, setView] = useState<View>(startView);
  const [previewSize, setPreviewSize] = useState<PreviewSize>("computer");
  const [page, setPage] = useState("cover");
  const [tooFull, setTooFull] = useState<string[]>([]);
  const [viewing, setViewing] = useState<string[]>([]);
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]);
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState(false);

  const { data: book, isLoading, error } = useQuery<EventBookState>({ queryKey: [API] });
  const { data: history } = useQuery<EventBookHistoryItem[]>({ queryKey: [HISTORY], enabled: showHistory });
  useEffect(() => { setView(startView); setViewing([]); setTooFull([]); }, [startView]);
  useEffect(() => { onView?.(view); }, [view, onView]);

  const setBook = (state: EventBookState) => {
    queryClient.setQueryData([API], state);
    queryClient.invalidateQueries({ queryKey: [HISTORY] });
  };
  const onError = (e: Error) => {
    if (e.message.startsWith("409")) queryClient.invalidateQueries({ queryKey: [API] });
    toast({ title: cleanError(e), variant: "destructive" });
  };

  /** Opens the preview at a page, switching to Why Nashoba or back when the page belongs there. */
  const show = (id: string, state: EventBookState) => {
    const why = state.content.pages.find((p) => p.id === id)?.site === "why";
    if (why !== (view === "why")) {
      setTooFull([]);
      setView(why ? "why" : "page");
    }
    setPage(id);
  };

  const ai = useMutation({
    mutationFn: async (given: { question: string; answer: string }[]): Promise<AiResult> => {
      const res = await apiRequest("POST", `${API}/ai`, { instruction, answers: given, viewing, draftVersion: book!.draftVersion, ...(photoUrl ? { photoUrl } : {}) });
      return res.json();
    },
    onSuccess: (r, given) => {
      setResult(r);
      setAnswers(given);
      setAnswer("");
      if (r.status !== "changed") return;
      setBook(r.state);
      const first = r.changes.find((c) => c.type !== "removed");
      if (first) show(first.pageId, r.state);
      setInstruction("");
      setAnswers([]);
      setPhotoUrl("");
      setShowPhoto(false);
    },
    onError,
  });

  const restore = useMutation({
    mutationFn: async (target: "previous" | "live" | number) => {
      const res = await apiRequest("POST", `${API}/restore`, { draftVersion: book!.draftVersion, target });
      return res.json() as Promise<{ message: string; state: EventBookState }>;
    },
    onSuccess: (r) => {
      setBook(r.state);
      setResult(null);
      toast({ title: r.message });
    },
    onError,
  });

  const publish = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `${API}/publish`, { draftVersion: book!.draftVersion });
      return res.json() as Promise<{ state: EventBookState }>;
    },
    onSuccess: (r) => {
      setBook(r.state);
      setResult(null);
      toast({ title: "The web page, flip book and Why Nashoba page are live" });
    },
    onError,
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !book)
    return (
      <Card className="p-6" data-testid="text-event-book-error">
        <p>{error ? cleanError(error as Error) : "The event book didn't load."}</p>
        <Button variant="outline" className="mt-4" onClick={() => queryClient.invalidateQueries({ queryKey: [API] })}>
          Try again
        </Button>
      </Card>
    );

  const busy = ai.isPending || restore.isPending || publish.isPending;
  const publicUrl = `${window.location.origin}/${SLUG[view]}`;
  const names = new Map(book.content.pages.map((p) => [p.id, pageName(p)]));
  const fullPages = tooFull.filter((id) => names.has(id));
  const send = () => {
    if (instruction.trim().length >= 3 && !busy && book.aiReady) ai.mutate([]);
  };
  const reply = (text: string) => {
    if (text.trim() && !busy && result?.status === "question") ai.mutate([...answers, { question: result.message, answer: text.trim() }].slice(-4));
  };
  const onScreen = viewing.filter((id) => names.has(id));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <a href={publicUrl} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4" data-testid="link-event-book-public">
              {publicUrl.replace(/^https?:\/\//, "")}
            </a>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                navigator.clipboard.writeText(publicUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              data-testid="button-copy-event-book-link"
            >
              {copied ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
              {copied ? "Copied" : "Copy link"}
            </Button>
            <Badge variant={book.hasUnpublishedChanges ? "secondary" : "default"} data-testid="badge-event-book-status">
              {!book.publishedAt ? "Not published yet" : book.hasUnpublishedChanges ? "Draft has changes" : "Live"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {book.publishedAt ? `Published ${when(book.publishedAt)} by ${book.publishedBy}` : "Guests see a short “on its way” message until you publish."}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" onClick={() => window.open(`/${SLUG[view]}?preview=draft`, "_blank")} data-testid="button-open-event-book-draft">
            <ExternalLink className="w-4 h-4 mr-2" />
            Open draft
          </Button>
          <Button disabled={busy || !book.hasUnpublishedChanges} onClick={() => publish.mutate()} data-testid="button-publish-event-book">
            {publish.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
            Publish
          </Button>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="space-y-4 min-w-0">
          <Card className="p-4 space-y-3">
            <label htmlFor="event-book-instruction" className="font-semibold block">
              What should change?
            </label>
            {onScreen.length > 0 && (
              <p className="text-sm text-muted-foreground" data-testid="text-event-book-viewing">
                You’re looking at: {onScreen.map((id) => names.get(id)).join(" and ")}
              </p>
            )}
            <Textarea
              id="event-book-instruction"
              rows={4}
              maxLength={2000}
              value={instruction}
              disabled={ai.isPending}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
              }}
              placeholder="Go to the part you mean, then say what’s wrong or what you’d like"
              data-testid="input-event-book-instruction"
            />
            {!instruction && !result && (
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">For example:</p>
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" className="block text-left text-sm underline underline-offset-4 py-1" onClick={() => setInstruction(x)}>
                    {x}
                  </button>
                ))}
              </div>
            )}
            {showPhoto && (
              <MediaPicker label="Photo to use" value={photoUrl} onChange={setPhotoUrl} placeholder="Choose from the Media Library" disabled={ai.isPending} />
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <Button onClick={send} disabled={busy || !book.aiReady || instruction.trim().length < 3} data-testid="button-event-book-ai">
                {ai.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
                {ai.isPending ? "Making the change" : "Make the change"}
              </Button>
              {!showPhoto && (
                <Button variant="outline" onClick={() => setShowPhoto(true)} disabled={busy} data-testid="button-event-book-photo">
                  <ImagePlus className="w-4 h-4 mr-2" />
                  Add a photo
                </Button>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {book.aiReady ? "Changes go to the draft. Guests see them only after you publish." : "AI is not set up: OPENAI_API_KEY is missing on the server."}
            </p>
          </Card>

          {result?.status === "question" && (
            <Card className="p-4" role="status" data-testid="card-event-book-question">
              <p className="font-semibold">Nothing changed yet</p>
              <p className="mt-1">{result.message}</p>
              {result.suggestions.length > 0 && (
                <div className="flex flex-col items-start gap-2 mt-3">
                  {result.suggestions.map((s) => (
                    <Button key={s} variant="outline" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy} onClick={() => reply(s)} data-testid="button-event-book-suggestion">
                      {s}
                    </Button>
                  ))}
                </div>
              )}
              <label htmlFor="event-book-answer" className="text-sm font-medium block mt-3">
                {result.suggestions.length > 0 ? "Or answer in your own words" : "Your answer"}
              </label>
              <Textarea id="event-book-answer" rows={2} maxLength={1000} value={answer} disabled={busy} onChange={(e) => setAnswer(e.target.value)} className="mt-1" data-testid="input-event-book-answer" />
              <Button className="mt-2" disabled={busy || !answer.trim()} onClick={() => reply(answer)} data-testid="button-event-book-answer">
                {ai.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Send answer
              </Button>
            </Card>
          )}

          {result?.status === "changed" && (
            <Card className="p-4 space-y-3" role="status" data-testid="card-event-book-result">
              <p>{result.message}</p>
              {result.checkNumbers.length > 0 && (
                <p className="flex gap-2 text-sm font-medium" data-testid="text-event-book-check-numbers">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Please check these numbers, which weren’t in your request: {result.checkNumbers.join(", ")}</span>
                </p>
              )}
              <ul className="space-y-3">
                {result.changes.map((c) => (
                  <li key={`${c.type}-${c.pageId}`} className="text-sm border-t pt-3">
                    <button type="button" className="font-semibold underline underline-offset-4 text-left" disabled={c.type === "removed"} onClick={() => show(c.pageId, book)}>
                      {c.pageName}
                    </button>{" "}
                    <span className="text-muted-foreground">{c.type}</span>
                    {c.before.map((l, i) => (
                      <p key={`b${i}`} className="text-muted-foreground line-through break-words">{l}</p>
                    ))}
                    {c.after.map((l, i) => (
                      <p key={`a${i}`} className="break-words">{l}</p>
                    ))}
                    {c.type === "changed" && !c.before.length && !c.after.length && <p>Layout only. The wording is the same.</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <Button variant="outline" disabled={busy || book.draftVersion < 2} onClick={() => restore.mutate("previous")} data-testid="button-undo-event-book">
              <Undo2 className="w-4 h-4 mr-2" />
              Undo
            </Button>
            {book.publishedAt && book.hasUnpublishedChanges && (
              <Button variant="outline" disabled={busy} onClick={() => restore.mutate("live")} data-testid="button-restore-live-event-book">
                Back to the live version
              </Button>
            )}
            <Button variant="ghost" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} data-testid="button-event-book-history">
              <History className="w-4 h-4 mr-2" />
              History
            </Button>
          </div>

          {showHistory && (
            <Card className="p-4 max-h-96 overflow-y-auto" data-testid="card-event-book-history">
              <ul className="space-y-3">
                {history?.map((h, i) => (
                  <li key={h.id} className="flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="break-words">{h.summary}</p>
                      {h.instruction && <p className="text-muted-foreground break-words">“{h.instruction}”</p>}
                      <p className="text-muted-foreground">
                        {when(h.createdAt)}
                        {h.createdBy ? `, ${h.createdBy}` : ""}
                      </p>
                    </div>
                    {i > 0 && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => restore.mutate(h.id)} data-testid={`button-restore-event-book-${h.id}`}>
                        Restore
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-3 min-w-0 max-xl:order-first">
          <div className="flex items-center gap-2" role="group" aria-label="Show">
            {(["page", "book", "why"] as const).map((v) => (
              <Button
                key={v}
                size="sm"
                variant={view === v ? "default" : "outline"}
                aria-pressed={view === v}
                onClick={() => {
                  if (viewing[0]) setPage(viewing[0]);
                  setViewing([]);
                  setTooFull([]);
                  setView(v);
                }}
                data-testid={`button-event-view-${v}`}
              >
                {VIEW_NAME[v]}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Preview size">
            {(Object.keys(PREVIEW_SIZES) as PreviewSize[]).map((size) => (
              <Button
                key={size}
                size="sm"
                variant={previewSize === size ? "default" : "outline"}
                aria-pressed={previewSize === size}
                onClick={() => setPreviewSize(size)}
                data-testid={`button-event-preview-${size}`}
              >
                {PREVIEW_SIZES[size].label}
              </Button>
            ))}
          </div>
          <Preview view={view} page={page} version={book.draftVersion} size={previewSize} onTooFull={setTooFull} onViewing={setViewing} />
          {fullPages.length > 0 && (
            <p className="flex gap-2 text-sm" data-testid="text-event-book-too-full">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Too much text to fit without scrolling: {fullPages.map((id) => names.get(id)).join(", ")}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
