import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PlanningWalkthrough() {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-md border bg-muted/40 px-4 py-3 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-semibold">How planning works</p>
          <p className="text-sm text-muted-foreground">
            Watch this before sending invitations. It covers live music, food trucks, and special events together.
          </p>
        </div>
        <Button
          type="button"
          variant={open ? "outline" : "default"}
          onClick={() => setOpen((value) => !value)}
          data-testid="button-planning-walkthrough"
        >
          <Play className="w-4 h-4 mr-2" />
          {open ? "Hide the video" : "Watch the video"}
        </Button>
      </div>
      {open && (
        <video
          className="w-full max-w-3xl rounded-md bg-black"
          controls
          preload="metadata"
          src="/help/activities-planning.mp4?v=2"
          data-testid="video-planning-walkthrough"
        >
          Your browser cannot play this video. Open /help/activities-planning.mp4.
        </video>
      )}
    </div>
  );
}
