import { useEffect, useState } from "react";
import { useParams, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CheckCircle, Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";

type ReviewReplyDetails = {
  id: string;
  authorName: string | null;
  rating: number | null;
  content: string | null;
  reviewCreatedAt: string | null;
  locationName: string;
  draft: string;
  status: string;
};

export default function ReviewEmailReply() {
  const params = useParams<{ id: string }>();
  const search = new URLSearchParams(useSearch());
  const token = search.get("token") || "";
  const [draft, setDraft] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [posting, setPosting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reviewQuery = useQuery<ReviewReplyDetails>({
    queryKey: [`/api/public/google-reviews/${params.id}`, { token }],
    enabled: Boolean(params.id && token),
  });

  useEffect(() => {
    if (reviewQuery.data && !draftReady) {
      setDraft(reviewQuery.data.draft || "");
      setDraftReady(true);
    }
  }, [reviewQuery.data, draftReady]);

  const post = async () => {
    if (!draft.trim() || !params.id) return;
    setPosting(true);
    setError(null);
    try {
      const response = await apiRequest("POST", `/api/public/google-reviews/${params.id}/reply`, {
        token,
        content: draft,
      });
      const data = await response.json() as { posted?: boolean; message?: string };
      if (data.posted) {
        setResult(data.message || "Posted on Google and saved in the app.");
      } else {
        setError(data.message || "The reply was saved, but Google did not accept it.");
      }
    } catch (postError) {
      setError(postError instanceof Error ? postError.message : "Could not post the reply.");
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Reply on Google</h1>
          <p className="text-sm text-muted-foreground">Edit the suggestion, then post it. The reply is saved in the app.</p>
        </div>

        {!token && (
          <Card>
            <CardContent className="py-6 text-sm">Use the link from the review email.</CardContent>
          </Card>
        )}

        {token && reviewQuery.isLoading && (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}

        {reviewQuery.error && (
          <Card>
            <CardContent className="py-6 text-sm text-red-600">
              {reviewQuery.error instanceof Error ? reviewQuery.error.message : "This review link is not valid."}
            </CardContent>
          </Card>
        )}

        {reviewQuery.data && result && (
          <Card>
            <CardContent className="flex items-start gap-3 py-6">
              <CheckCircle className="h-5 w-5 text-green-600 mt-0.5" />
              <div>
                <p className="font-medium">{result}</p>
                <p className="text-sm text-muted-foreground mt-1">You can close this page.</p>
              </div>
            </CardContent>
          </Card>
        )}

        {reviewQuery.data && !result && (
          <>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-lg">{reviewQuery.data.authorName || "A guest"}</CardTitle>
                <p className="text-sm text-muted-foreground">
                  {reviewQuery.data.locationName}
                  {reviewQuery.data.reviewCreatedAt ? ` · ${format(new Date(reviewQuery.data.reviewCreatedAt), "MMMM d, yyyy")}` : ""}
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Star
                      key={star}
                      className={`h-4 w-4 ${reviewQuery.data.rating && star <= reviewQuery.data.rating ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`}
                    />
                  ))}
                </div>
                <p className="whitespace-pre-wrap">{reviewQuery.data.content || "No written review."}</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-lg">Response</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  rows={8}
                  data-testid="textarea-email-review-reply"
                />
                {error && <p className="text-sm text-red-600">{error}</p>}
                <Button onClick={post} disabled={posting || !draft.trim()} data-testid="button-email-review-post">
                  {posting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                  Post to Google
                </Button>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
