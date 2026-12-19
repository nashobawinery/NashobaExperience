import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";

type ReviewNote = { at: string; comment: string };

type ReviewPayload = {
  id: number;
  module: string | null;
  description: string;
  pagePath: string | null;
  pageTitle: string | null;
  submittedBy: string;
  recommendation: string | null;
  notes: ReviewNote[];
  round: number;
  approvedAt: string | null;
  emailWarning?: string | null;
};

export default function EnhancementReview() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const { data, isLoading, error, refetch } = useQuery<ReviewPayload>({
    queryKey: ["/api/enhancement-reviews", token],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/enhancement-reviews/${token}`);
      return res.json();
    },
    enabled: Boolean(token),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data || !token) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <h1 className="text-2xl font-bold mb-2">Enhancement recommendation</h1>
        <p className="text-sm">This review link is not valid.</p>
      </div>
    );
  }

  return <ReviewForm token={token} initial={data} onUpdated={() => refetch()} />;
}

function ReviewForm({
  token,
  initial,
  onUpdated,
}: {
  token: string;
  initial: ReviewPayload;
  onUpdated: () => void;
}) {
  const [comment, setComment] = useState("");
  const [notice, setNotice] = useState("");
  const [current, setCurrent] = useState(initial);

  const apply = (payload: ReviewPayload, fallback: string) => {
    setCurrent(payload);
    setNotice(payload.emailWarning || fallback);
    setComment("");
    onUpdated();
  };

  const approve = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/enhancement-reviews/${token}/approve`);
      return res.json() as Promise<ReviewPayload>;
    },
    onSuccess: (payload) => apply(payload, "Approval recorded. Nothing will be implemented, committed, or pushed yet."),
    onError: (error: Error) => setNotice(error.message.replace(/^\d+:\s*/, "")),
  });

  const sendComment = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/enhancement-reviews/${token}/comment`, { comment });
      return res.json() as Promise<ReviewPayload>;
    },
    onSuccess: (payload) => apply(payload, "A revised recommendation was emailed."),
    onError: (error: Error) => setNotice(error.message.replace(/^\d+:\s*/, "")),
  });

  const retry = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/enhancement-reviews/${token}/recommend`);
      return res.json() as Promise<ReviewPayload>;
    },
    onSuccess: (payload) => apply(payload, "A recommendation was emailed."),
    onError: (error: Error) => setNotice(error.message.replace(/^\d+:\s*/, "")),
  });

  const busy = approve.isPending || sendComment.isPending || retry.isPending;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-4">
        <h1 className="text-2xl font-bold">Enhancement recommendation</h1>
        <Card className="p-4 space-y-2">
          <p className="text-sm font-medium">Request from {current.submittedBy}</p>
          <p className="text-xs text-muted-foreground">
            {current.module || "Other"}
            {current.pagePath ? ` · ${current.pageTitle ? `${current.pageTitle} · ` : ""}${current.pagePath}` : ""}
          </p>
          <p className="text-sm whitespace-pre-wrap">{current.description}</p>
        </Card>

        <Card className="p-4 space-y-3">
          <h2 className="text-lg font-semibold">
            Recommendation{current.round > 1 ? ` · round ${current.round}` : ""}
          </h2>
          {current.recommendation ? (
            <p className="text-sm whitespace-pre-wrap">{current.recommendation}</p>
          ) : (
            <p className="text-sm text-muted-foreground">A recommendation has not been written yet.</p>
          )}
          {current.approvedAt ? (
            <p className="text-sm text-amber-800">
              Approval recorded {new Date(current.approvedAt).toLocaleString()}. This does not implement the change, and it does not commit or push.
            </p>
          ) : null}
          {current.notes.length > 0 ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">Comments already sent</p>
              {current.notes.map((note) => (
                <p key={`${note.at}-${note.comment.slice(0, 24)}`} className="text-sm whitespace-pre-wrap text-muted-foreground">
                  {note.comment}
                </p>
              ))}
            </div>
          ) : null}
          {notice ? <p className="text-sm text-amber-800">{notice}</p> : null}
          {current.recommendation ? (
            <Button type="button" disabled={busy || Boolean(current.approvedAt)} onClick={() => approve.mutate()}>
              {approve.isPending ? "Saving…" : "Go forward with this recommendation"}
            </Button>
          ) : (
            <Button type="button" disabled={busy} onClick={() => retry.mutate()}>
              {retry.isPending ? "Writing…" : "Write a recommendation"}
            </Button>
          )}
        </Card>

        <Card className="p-4 space-y-3">
          <div className="space-y-1">
            <Label htmlFor="recommendation-comment">What would you change</Label>
            <p className="text-xs text-muted-foreground">
              A revised recommendation is emailed back so you can approve it or comment again.
            </p>
            <Textarea
              id="recommendation-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              rows={5}
              placeholder="Say what you would change in the recommendation."
            />
          </div>
          <Button type="button" variant="outline" disabled={busy || comment.trim().length < 10} onClick={() => sendComment.mutate()}>
            {sendComment.isPending ? "Revising…" : "Send comments"}
          </Button>
        </Card>
      </div>
    </div>
  );
}
