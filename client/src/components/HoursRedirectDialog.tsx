import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export function HoursRedirectDialog({ open, onOpenChange, onSaveAndGo, busy }: { open: boolean; onOpenChange: (open: boolean) => void; onSaveAndGo: () => void; busy?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-hours-redirect">
        <DialogHeader>
          <DialogTitle>Hours of operation</DialogTitle>
          <DialogDescription>
            Hours of operation are controlled by Media Center &gt; Hours. Save your changes on this page and go there to adjust the time?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-hours-stay">Stay on this page</Button>
          <Button disabled={busy} onClick={onSaveAndGo} data-testid="button-hours-go">Save and go to Hours</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
