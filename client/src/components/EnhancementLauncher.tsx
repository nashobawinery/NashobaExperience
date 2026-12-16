import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { EnhancementRequestForm } from "@/components/EnhancementRequestForm";
import { moduleFromPath } from "@shared/enhancementRequestStatus";

function ChangeRequestPanel({
  formKey,
  onClose,
  onDone,
  className = "w-[min(100vw-2rem,22rem)] bg-background rounded-xl border shadow-lg p-4",
  closeLabel = false,
}: {
  formKey: string;
  onClose: () => void;
  onDone: (message: string) => void;
  className?: string;
  closeLabel?: boolean;
}) {
  const closeButton = (
    <button type="button" className="text-muted-foreground" aria-label="Close" onClick={onClose}>
      ×
    </button>
  );
  return (
    <section className={className} aria-label="Request a change">
      <div className={closeLabel
        ? "sticky top-0 z-10 mb-2 flex items-start justify-between gap-3 bg-background"
        : "flex items-start justify-between gap-3 mb-2"}
      >
        <h2 className="text-sm font-semibold">Request a change</h2>
        {closeLabel ? (
          <div className="flex items-center gap-3">
            <button type="button" className="text-sm font-medium" onClick={onClose}>Close</button>
            {closeButton}
          </div>
        ) : closeButton}
      </div>
      <p className="text-xs text-muted-foreground mb-3">
        This page is saved with the request. Admins review the log and answer it there.
      </p>
      <EnhancementRequestForm key={formKey} onDone={onDone} />
    </section>
  );
}

export function EnhancementLauncher() {
  const { isAuthenticated, isLoading } = useAuth();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [formKey, setFormKey] = useState(location);

  if (isLoading || !isAuthenticated) return null;
  if (location.startsWith("/farming")) return null;

  return (
    <div className="fixed bottom-4 left-4 z-[80] flex flex-col items-start gap-2 print:hidden">
      {notice && !open ? (
        <p className="w-[min(100vw-2rem,22rem)] text-sm bg-background border rounded-lg px-3 py-2 shadow-lg">
          {notice}
        </p>
      ) : null}
      {open ? (
        <ChangeRequestPanel
          formKey={formKey}
          onClose={() => setOpen(false)}
          onDone={(message) => {
            setNotice(message);
            setOpen(false);
          }}
        />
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

export function FarmingChangeRequest() {
  const { isAuthenticated, isLoading } = useAuth();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [formKey, setFormKey] = useState(location);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (isLoading || !isAuthenticated) return null;

  return (
    <>
      {notice && !open ? (
        <p className="w-[min(100vw-2rem,22rem)] text-sm bg-background border rounded-lg px-3 py-2 shadow-lg">
          {notice}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          setFormKey(`${location}-${moduleFromPath(location)}`);
          setNotice("");
          setOpen((value) => !value);
        }}
      >
        Request a change
      </Button>
      {open ? (
        <div className="farming-change-open fixed inset-0 z-[2000] overflow-y-auto p-4 print:hidden">
          <style>{`
            body:has(.farming-change-open) [data-radix-popper-content-wrapper] {
              z-index: 2100 !important;
            }
          `}</style>
          <ChangeRequestPanel
            formKey={formKey}
            closeLabel
            className="mx-auto w-[min(100vw-2rem,22rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-background rounded-xl border shadow-lg p-4"
            onClose={() => setOpen(false)}
            onDone={(message) => {
              setNotice(message);
              setOpen(false);
            }}
          />
        </div>
      ) : null}
    </>
  );
}
