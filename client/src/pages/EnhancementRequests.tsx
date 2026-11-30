import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import type { EnhancementRequest } from "@shared/schema";
import { enhancementStatusLabel } from "@shared/enhancementRequestStatus";
import { EnhancementRequestForm } from "@/components/EnhancementRequestForm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Loader2 } from "lucide-react";

type LogResponse = { requests: EnhancementRequest[]; canManage: boolean };

function statusTone(status: string) {
  if (status === "completed") return "secondary" as const;
  if (status === "declined") return "outline" as const;
  if (status === "new") return "destructive" as const;
  return "default" as const;
}

export default function EnhancementRequests() {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useQuery<LogResponse>({
    queryKey: ["/api/enhancement-requests"],
  });
  const requests = data?.requests || [];
  const canManage = data?.canManage === true;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-4xl mx-auto p-4 sm:p-6">
        <div className="flex items-center gap-3 mb-4">
          <Link href="/">
            <Button variant="ghost" size="icon" aria-label="Back">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div className="flex-1">
            <h1 className="text-2xl font-bold">Enhancement log</h1>
            <p className="text-sm text-muted-foreground max-w-xl">
              Every signed-in page has Request a change. The page you were on is saved with the request and emailed to the enhancement inbox. Admins answer each request on its own page. You get an email when the status changes, and again when it is finished, with what was done.
            </p>
          </div>
          <Button onClick={() => setOpen((value) => !value)}>{open ? "Close" : "New request"}</Button>
        </div>

        {open ? (
          <Card className="p-4 mb-4">
            <EnhancementRequestForm onDone={() => setOpen(false)} />
          </Card>
        ) : null}

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        ) : (
          <ul className="divide-y border rounded-lg">
            {requests.map((row) => (
              <li key={row.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={statusTone(row.status)}>{enhancementStatusLabel(row.status)}</Badge>
                    {row.module ? <span className="text-xs text-muted-foreground">{row.module}</span> : null}
                    {canManage ? <span className="text-xs text-muted-foreground">{row.submittedBy}</span> : null}
                  </div>
                  {row.pagePath ? (
                    <p className="text-xs mt-1 break-all">
                      <Link href={row.pagePath} className="text-primary hover:underline">
                        {row.pageTitle ? `${row.pageTitle} · ` : ""}{row.pagePath}
                      </Link>
                    </p>
                  ) : (
                    <p className="text-xs text-amber-800 mt-1">The page this was submitted from was not recorded.</p>
                  )}
                  <p className="text-sm mt-1 whitespace-pre-wrap">{row.description}</p>
                  {row.adminNotes ? <p className="text-xs text-muted-foreground mt-1">Approach: {row.adminNotes}</p> : null}
                  {row.status === "completed" && row.changesDescription ? (
                    <p className="text-xs mt-1">Done: {row.changesDescription}</p>
                  ) : null}
                  <p className="text-xs text-muted-foreground mt-2">
                    {new Date(row.createdAt).toLocaleString()}
                  </p>
                </div>
                <Link href={`/enhancement-requests/${row.id}`}>
                  <Button variant="outline" size="sm">{canManage ? "Answer" : "View"}</Button>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
