import { useEffect, useState } from "react";
import { MessageCircle, Play } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type MediaHelpPage =
  | "nashobatv"
  | "menu-printer"
  | "activities"
  | "live-music"
  | "food-trucks"
  | "special-events"
  | "hours"
  | "shelf-talkers"
  | "flight-cards";

const PAGES: Record<MediaHelpPage, { title: string; blurb: string; video?: string }> = {
  nashobatv: {
    title: "NashobaTV",
    blurb: "How to set up a screen, add slides, and open the display.",
    video: "/help/nashobatv.mp4",
  },
  "menu-printer": {
    title: "Toast Menu Printer",
    blurb: "How to sync a Toast menu, save it, and print it.",
    video: "/help/menu-printer.mp4",
  },
  activities: {
    title: "Activities",
    blurb: "How the shared calendar shows music, food trucks, and events.",
    video: "/help/activities.mp4",
  },
  "live-music": {
    title: "Live Music",
    blurb: "Planning, invitations, the PRO agreement, emails, and the schedule.",
    video: "/help/live-music.mp4",
  },
  "food-trucks": {
    title: "Food Trucks",
    blurb: "Planning, invitations, emails, permits, and the schedule.",
    video: "/help/food-trucks.mp4",
  },
  "special-events": {
    title: "Special Events",
    blurb: "How to add an event and block music or food trucks for that day.",
    video: "/help/special-events.mp4",
  },
  hours: {
    title: "Hours",
    blurb: "How to set location hours, food hours, holidays, and closures. Website pages show these hours.",
  },
  "shelf-talkers": {
    title: "Shelf Talkers",
    blurb: "How to choose products and print shelf cards.",
    video: "/help/shelf-talkers.mp4",
  },
  "flight-cards": {
    title: "Flight Cards",
    blurb: "How to build, save, and print a flight card.",
    video: "/help/flight-cards.mp4",
  },
};

type ChatMessage = { role: "user" | "assistant"; content: string };

export function MediaPageHelp({ page }: { page: MediaHelpPage }) {
  const guide = PAGES[page];
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setVideoOpen(false);
    setVideoFailed(false);
    setChatOpen(false);
    setQuestion("");
    setMessages([]);
    setError("");
  }, [page]);

  const ask = async () => {
    const text = question.trim();
    if (!text || pending) return;
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setQuestion("");
    setPending(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/media/page-help", { page, messages: next });
      const data = await res.json() as { answer?: string; message?: string };
      if (!data.answer) throw new Error(data.message || "The page helper did not return an answer.");
      setMessages([...next, { role: "assistant", content: data.answer }]);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^\d+:\s*/, "") : "The page helper could not answer just now.");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="rounded-md border bg-muted/40 px-4 py-3 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-semibold">{guide.title} help</p>
          <p className="text-sm text-muted-foreground">{guide.blurb}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {guide.video && <Button
            type="button"
            variant={videoOpen ? "outline" : "default"}
            onClick={() => {
              setVideoFailed(false);
              setVideoOpen((value) => !value);
            }}
            data-testid="button-page-walkthrough"
          >
            <Play className="w-4 h-4 mr-2" />
            {videoOpen ? "Hide the video" : "Watch the video"}
          </Button>}
          <Button
            type="button"
            variant="outline"
            onClick={() => setChatOpen((value) => !value)}
            data-testid="button-page-help-chat"
          >
            <MessageCircle className="w-4 h-4 mr-2" />
            {chatOpen ? "Hide questions" : "Ask about this page"}
          </Button>
        </div>
      </div>
      {videoOpen && guide.video && (
        <div className="grid gap-2">
          <video
            key={guide.video}
            className="w-full max-w-3xl rounded-md bg-black"
            controls
            playsInline
            preload="metadata"
            src={guide.video}
            onError={() => setVideoFailed(true)}
            data-testid="video-page-walkthrough"
          >
            Your browser cannot play this video.
          </video>
          {videoFailed && (
            <p className="text-sm text-destructive">This video did not load. The file is missing from the site.</p>
          )}
        </div>
      )}
      {chatOpen && (
        <div className="space-y-2">
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {messages.length === 0 && (
              <p className="text-sm text-muted-foreground">Ask a question about {guide.title}. The answer stays on this page.</p>
            )}
            {messages.map((message, index) => (
              <p key={`${message.role}-${index}`} className={message.role === "user" ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
                {message.content}
              </p>
            ))}
            {pending && <p className="text-sm text-muted-foreground">Looking that up…</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void ask();
            }}
          >
            <Input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={`Ask about ${guide.title}`}
              data-testid="input-page-help-question"
            />
            <Button type="submit" disabled={pending || !question.trim()} data-testid="button-page-help-send">
              Ask
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
