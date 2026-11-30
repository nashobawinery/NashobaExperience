import { useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { EnhancementRequestForm } from "@/components/EnhancementRequestForm";
import { moduleFromPath } from "@shared/enhancementRequestStatus";

export function EnhancementLauncher() {
  const { isAuthenticated, isLoading } = useAuth();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [formKey, setFormKey] = useState(location);

  if (isLoading || !isAuthenticated) return null;

  return (
    <div className="fixed bottom-4 left-4 z-[80] flex flex-col items-start gap-2 print:hidden">
      {notice && !open ? (
        <p className="w-[min(100vw-2rem,22rem)] text-sm bg-background border rounded-lg px-3 py-2 shadow-lg">
          {notice}
        </p>
      ) : null}
      {open ? (
        <section
          className="w-[min(100vw-2rem,22rem)] bg-background rounded-xl border shadow-lg p-4"
          aria-label="Request a change"
        >
          <div className="flex items-start justify-between gap-3 mb-2">
            <h2 className="text-sm font-semibold">Request a change</h2>
            <button type="button" className="text-muted-foreground" aria-label="Close" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            This page is saved with the request. Admins review the log and answer it there.
          </p>
          <EnhancementRequestForm
            key={formKey}
            onDone={(message) => {
              setNotice(message);
              setOpen(false);
            }}
          />
        </section>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setFormKey(`${location}-${moduleFromPath(location)}`);
          setNotice("");
          setOpen((value) => !value);
        }}
        className="rounded-full px-4 py-2.5 text-sm font-semibold text-primary-foreground bg-primary shadow-lg"
        aria-expanded={open}
      >
        {open ? "Close" : "Request a change"}
      </button>
    </div>
  );
}
