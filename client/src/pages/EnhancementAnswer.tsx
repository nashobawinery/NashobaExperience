import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import type { EnhancementRequest } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  ENHANCEMENT_STATUSES,
  cursorPromptDeeplink,
  cursorPromptForRequest,
  cursorWebPromptLink,
  enhancementStatusLabel,
} from "@shared/enhancementRequestStatus";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowLeft, Loader2 } from "lucide-react";

type AnswerResponse = { request: EnhancementRequest; canManage: boolean };

export default function EnhancementAnswer() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { data, isLoading, error } = useQuery<AnswerResponse>({
    queryKey: ["/api/enhancement-requests", id],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/enhancement-requests/${id}`);
      return res.json();
    },
    enabled: Boolean(id),
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <p className="text-sm">This request is not available.</p>
        <Link href="/enhancement-requests" className="text-sm text-primary hover:underline">Back to the log</Link>
      </div>
    );
  }

  return <AnswerForm id={id!} initial={data.request} canManage={data.canManage} />;
}

function AnswerForm({
  id,
  initial,
  canManage,
}: {
  id: string;
  initial: EnhancementRequest;
  canManage: boolean;
}) {
  const [status, setStatus] = useState(initial.status);
  const [approach, setApproach] = useState(initial.adminNotes || "");
  const [done, setDone] = useState(initial.changesDescription || "");
  const [notice, setNotice] = useState("");
  const [cursorLink, setCursorLink] = useState("");

  const save = useMutation({
    mutationFn: async (body: { emailRequester?: boolean; approveForCursor?: boolean }) => {
      const res = await apiRequest("PATCH", `/api/enhancement-requests/${id}`, {
        status,
        adminNotes: approach,
        changesDescription: done,
        emailRequester: body.emailRequester === true,
        approveForCursor: body.approveForCursor === true,
      });
      return res.json();
    },
    onSuccess: (payload, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/enhancement-requests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/enhancement-requests", id] });
      setNotice(payload.emailWarning || (payload.emailed ? "The requester was emailed." : "Saved."));
      if (variables.approveForCursor && payload.request) {
        const prompt = cursorPromptForRequest(payload.request);
        setCursorLink(cursorWebPromptLink(prompt));
        window.location.href = cursorPromptDeeplink(prompt);
      }
    },
    onError: (error: Error) => {
      setNotice(error.message.replace(/^\d+:\s*/, ""));
    },
  });

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <Link href="/enhancement-requests">
            <Button variant="ghost" size="icon" aria-label="Back to the log">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <h1 className="text-2xl font-bold">Answer</h1>
        </div>

        <Card className="p-4 space-y-2">
          <p className="text-sm">
            <span className="font-medium">Request from {initial.submittedBy}</span>
            {initial.submitterEmail ? ` · ${initial.submitterEmail}` : ""}
          </p>
          <p className="text-xs text-muted-foreground">
            {initial.module || "Other"} · {enhancementStatusLabel(initial.status)} · {new Date(initial.createdAt).toLocaleString()}
          </p>
          {initial.pagePath ? (
            <p className="text-xs break-all">
              <Link href={initial.pagePath} className="text-primary hover:underline">
                {initial.pageTitle ? `${initial.pageTitle} · ` : ""}{initial.pagePath}
              </Link>
            </p>
          ) : (
            <p className="text-xs text-amber-800">The page this was submitted from was not recorded.</p>
          )}
          <p className="text-sm whitespace-pre-wrap">{initial.description}</p>
          {initial.recommendation ? (
            <div className="border-t pt-2 space-y-1">
              <p className="text-sm font-medium">
                Recommendation{initial.recommendationRound > 1 ? ` · round ${initial.recommendationRound}` : ""}
              </p>
              <p className="text-sm whitespace-pre-wrap">{initial.recommendation}</p>
              {initial.recommendationApprovedAt ? (
                <p className="text-xs text-amber-800">
                  Approved from the review email {new Date(initial.recommendationApprovedAt).toLocaleString()}. Implementation, commit, and push are still waiting.
                </p>
              ) : null}
            </div>
          ) : null}
          {initial.cursorApprovedAt ? (
            <p className="text-xs text-muted-foreground">
              Approved for Cursor {new Date(initial.cursorApprovedAt).toLocaleString()}
              {initial.cursorApprovedBy ? ` by ${initial.cursorApprovedBy}` : ""}.
            </p>
          ) : null}
        </Card>

        {canManage ? (
          <Card className="p-4 space-y-3">
            <div className="space-y-1">
              <Label>Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ENHANCEMENT_STATUSES.map((item) => (
                    <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Approach</Label>
              <p className="text-xs text-muted-foreground">Emailed when the status changes.</p>
              <Textarea value={approach} onChange={(event) => setApproach(event.target.value)} rows={3} placeholder="What is being done, or why it is waiting." />
            </div>
            <div className="space-y-1">
              <Label>What was done</Label>
              <p className="text-xs text-muted-foreground">Required to mark Completed. Emailed with that status.</p>
              <Textarea value={done} onChange={(event) => setDone(event.target.value)} rows={3} placeholder="Describe the finished change." />
            </div>
            {notice ? <p className="text-sm text-amber-800">{notice}</p> : null}
            {cursorLink ? (
              <p className="text-sm">
                <a href={cursorLink} className="text-primary underline" target="_blank" rel="noreferrer">
                  If Cursor did not open, use this link.
                </a>
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ emailRequester: true })}>
                Email the requester
              </Button>
              <Button type="button" disabled={save.isPending} onClick={() => save.mutate({})}>
                {save.isPending ? "Saving…" : "Save"}
              </Button>
              <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => save.mutate({ approveForCursor: true })}>
                Approve and open in Cursor
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Save stores the request. A status change also emails the requester. Email the requester sends the current notes and leaves the status as selected. Approve and open in Cursor records your approval and opens Cursor with the request filled in. You still review and send it there.
            </p>
          </Card>
        ) : (
          <Card className="p-4 space-y-2">
            <p className="text-sm"><span className="font-medium">Approach. </span>{initial.adminNotes || "No approach notes yet."}</p>
            {initial.changesDescription ? (
              <p className="text-sm"><span className="font-medium">What was done. </span>{initial.changesDescription}</p>
            ) : null}
          </Card>
        )}
      </div>
    </div>
  );
}
