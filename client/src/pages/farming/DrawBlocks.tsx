import { BLOCK_CROPS, type BlockCrop, type PolygonGeometry } from "@shared/farm-block-geometry";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { blockCropLabel } from "./BlockForm";

const CODE_PATTERN = /^([A-Za-z]+)(\d+)$/;

export type DrawBlockFields = {
  code: string;
  name: string;
  crop: BlockCrop;
  acres: number;
  boundary: PolygonGeometry;
  error: string;
};

export function nextBlockCode(codes: string[], after: string | null): string {
  const used = new Set(codes.map((code) => code.trim().toLowerCase()).filter((code) => code.length > 0));
  const match = after ? CODE_PATTERN.exec(after.trim()) : null;
  const prefix = match?.[1] ?? "A";
  let number = match ? Number(match[2]) : 0;
  let candidate = `${prefix}1`;
  do {
    number += 1;
    candidate = `${prefix}${number}`;
  } while (used.has(candidate.toLowerCase()) && number < 100000);
  return candidate;
}

export function latestSavedCode(blocks: { code: string; updatedAt: string }[]): string | null {
  let latest: { code: string; updatedAt: string } | null = null;
  for (const block of blocks) {
    if (!latest || block.updatedAt > latest.updatedAt) latest = block;
  }
  return latest?.code ?? null;
}

export function drawnSummary(count: number, acres: number): string {
  const label = count === 1 ? "block" : "blocks";
  return `${count} ${label} drawn, ${acres.toFixed(1)} acres`;
}

export function DrawHint({ onUndo, onStop, onUseLocation }: { onUndo: () => void; onStop: () => void; onUseLocation?: () => void }) {
  return (
    <div className="pointer-events-auto absolute inset-x-2 bottom-8 grid gap-2 rounded-md border bg-background p-3 shadow-md">
      <p className="text-sm font-medium">Click each corner. Click the first corner again to finish.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={onUndo}>Undo last corner</Button>
        {onUseLocation && <Button type="button" variant="outline" className="min-h-11" onClick={onUseLocation}>Use the whole location</Button>}
        <Button type="button" variant="outline" className="min-h-11" onClick={onStop}>Stop drawing</Button>
      </div>
    </div>
  );
}

export function DrawBlockCard({
  draft,
  warning,
  saving,
  onChange,
  onSaveNext,
  onSaveStop,
  onRedraw,
  onDiscard,
}: {
  draft: DrawBlockFields;
  warning: string | null;
  saving: boolean;
  onChange: (draft: DrawBlockFields) => void;
  onSaveNext: () => void;
  onSaveStop: () => void;
  onRedraw: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      data-draw-save-card=""
      className="pointer-events-auto absolute bottom-2 left-2 right-2 top-auto grid max-h-[50%] w-auto gap-2 overflow-y-auto rounded-md border bg-background p-3 shadow-md md:bottom-auto md:left-auto md:right-3 md:top-3 md:w-[340px] md:max-h-[calc(100%-1.5rem)]"
    >
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1">
          <Label htmlFor="draw-block-code">Code</Label>
          <Input
            id="draw-block-code"
            className="h-11"
            value={draft.code}
            disabled={saving}
            autoComplete="off"
            onChange={(event) => onChange({ ...draft, code: event.target.value, error: "" })}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="draw-block-name">Name</Label>
          <Input
            id="draw-block-name"
            className="h-11"
            value={draft.name}
            disabled={saving}
            autoComplete="off"
            onChange={(event) => onChange({ ...draft, name: event.target.value, error: "" })}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 items-end gap-2">
        <div className="grid gap-1">
          <Label>Crop</Label>
          <Select
            value={draft.crop}
            disabled={saving}
            onValueChange={(crop: BlockCrop) => onChange({ ...draft, crop, error: "" })}
          >
            <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {BLOCK_CROPS.map((crop) => (
                <SelectItem key={crop} value={crop}>{blockCropLabel(crop)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="pb-2 text-sm">Acres: {draft.acres.toFixed(3)}</p>
      </div>
      {warning ? <p className="text-sm text-amber-800">{warning}</p> : null}
      {draft.error ? <p className="text-sm text-destructive">{draft.error}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" className="min-h-11 whitespace-normal" disabled={saving} onClick={onSaveNext}>Save and draw next</Button>
        <Button type="button" variant="outline" className="min-h-11 whitespace-normal" disabled={saving} onClick={onSaveStop}>Save and stop</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={saving} onClick={onRedraw}>Redraw</Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={saving} onClick={onDiscard}>Discard</Button>
      </div>
    </div>
  );
}
