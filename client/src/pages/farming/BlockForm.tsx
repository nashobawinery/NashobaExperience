import { useEffect, useState } from "react";
import { BLOCK_CROPS, type BlockCrop, type LineGeometry, type PolygonGeometry } from "@shared/farm-block-geometry";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export type BlockDraft = {
  id: string | null;
  locationId: string;
  code: string;
  name: string;
  crop: BlockCrop;
  rowSpacingFt: string;
  plantSpacingFt: string;
  plantedYear: string;
  openToPyo: boolean;
  notes: string;
  acres: string;
  acresFollowsMap: boolean;
  boundary: PolygonGeometry | null;
  active: boolean;
  updatedAt: string | null;
  rows: { id: string | null; rowLabel: string; line: LineGeometry | null }[];
  plantings: { id: string | null; variety: string; plantCount: string; rowLabel: string }[];
};

export type ShapeMode = "none" | "polygon" | "edit" | "line";

const cropLabels: Record<BlockCrop, string> = {
  apple: "Apple",
  grape: "Grape",
  peach: "Peach",
  pear: "Pear",
  plum: "Plum",
  cherry: "Cherry",
  blueberry: "Blueberry",
  strawberry: "Strawberry",
  raspberry: "Raspberry",
  blackberry: "Blackberry",
  nectarine: "Nectarine",
  apricot: "Apricot",
  currant: "Currant",
  gooseberry: "Gooseberry",
  elderberry: "Elderberry",
  quince: "Quince",
  other: "Other",
};

export function blockCropLabel(crop: BlockCrop): string {
  return cropLabels[crop];
}

export function emptyBlockDraft(locationId = ""): BlockDraft {
  return {
    id: null,
    locationId,
    code: "",
    name: "",
    crop: "apple",
    rowSpacingFt: "",
    plantSpacingFt: "",
    plantedYear: "",
    openToPyo: false,
    notes: "",
    acres: "",
    acresFollowsMap: true,
    boundary: null,
    active: true,
    updatedAt: null,
    rows: [],
    plantings: [],
  };
}

export default function BlockForm({
  draft,
  canWrite,
  allowDrawing,
  shapeMode,
  mappedAcres,
  outlineError,
  outlineWarning,
  locations,
  saving,
  onChange,
  onShapeMode,
  onDrawLine,
  onFinishOutline,
  onUseLocation,
  onSave,
  onRetire,
  onRestore,
}: {
  draft: BlockDraft;
  canWrite: boolean;
  allowDrawing: boolean;
  shapeMode: ShapeMode;
  mappedAcres: string | null;
  outlineError: string | null;
  outlineWarning: string | null;
  locations: { id: string; name: string; active: boolean }[];
  saving: boolean;
  onChange: (draft: BlockDraft) => void;
  onShapeMode: (mode: ShapeMode) => void;
  onDrawLine: (rowLabel: string) => void;
  onFinishOutline: () => void;
  onUseLocation?: () => void;
  onSave: (draft: BlockDraft) => void;
  onRetire: () => void;
  onRestore: () => void;
}) {
  const locked = !canWrite || saving;
  const [rowFrom, setRowFrom] = useState("1");
  const [rowTo, setRowTo] = useState("24");
  const [lineRow, setLineRow] = useState("");
  const [variety, setVariety] = useState("");
  const [plantCount, setPlantCount] = useState("");
  const [plantingRow, setPlantingRow] = useState("block");
  const [rowError, setRowError] = useState("");

  useEffect(() => {
    const numbers = draft.rows.map((row) => Number(row.rowLabel)).filter((value) => Number.isInteger(value) && value > 0);
    if (numbers.length > 0) {
      setRowFrom(String(Math.min(...numbers)));
      setRowTo(String(Math.max(...numbers)));
    } else {
      setRowFrom("1");
      setRowTo("24");
    }
    setLineRow("");
    setVariety("");
    setPlantCount("");
    setPlantingRow("block");
  }, [draft.id]);

  function setRows() {
    const start = Number(rowFrom);
    const end = Number(rowTo);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 399) {
      setRowError("Enter a row range such as 1 to 24.");
      return;
    }
    const labels = new Set<string>();
    for (let number = start; number <= end; number += 1) labels.add(String(number));
    const dropped = draft.rows.filter((row) => !labels.has(row.rowLabel));
    const listed = dropped.filter((row) => row.line || draft.plantings.some((planting) => planting.rowLabel === row.rowLabel));
    if (listed.length > 0) {
      const details = listed.map((row) => {
        const varieties = draft.plantings.filter((planting) => planting.rowLabel === row.rowLabel).map((planting) => planting.variety);
        const parts = [row.line ? "line" : null, ...varieties].filter((part): part is string => Boolean(part));
        return `Row ${row.rowLabel}: ${parts.join(", ")}`;
      });
      const confirmed = window.confirm(`These rows have a line or a variety and will be dropped:\n\n${details.join("\n")}\n\nVarieties on those rows move to the whole block. Lines on those rows are removed.\n\nContinue?`);
      if (!confirmed) return;
    }
    setRowError("");
    const kept = new Map(draft.rows.map((row) => [row.rowLabel, row]));
    const rows: BlockDraft["rows"] = [];
    for (let number = start; number <= end; number += 1) {
      const rowLabel = String(number);
      const existing = kept.get(rowLabel);
      rows.push({ id: existing?.id ?? null, rowLabel, line: existing?.line ?? null });
    }
    onChange({
      ...draft,
      rows,
      plantings: draft.plantings.map((planting) => (
        planting.rowLabel && !labels.has(planting.rowLabel) ? { ...planting, rowLabel: "" } : planting
      )),
    });
  }

  function addPlanting() {
    const name = variety.trim();
    if (!name) return;
    onChange({
      ...draft,
      plantings: [...draft.plantings, { id: null, variety: name, plantCount, rowLabel: plantingRow === "block" ? "" : plantingRow }],
    });
    setVariety("");
    setPlantCount("");
  }

  const linesDrawn = draft.rows.filter((row) => row.line).map((row) => row.rowLabel);

  function draftForSave(): BlockDraft {
    const name = variety.trim();
    if (!name) return draft;
    return {
      ...draft,
      plantings: [...draft.plantings, {
        id: null,
        variety: name,
        plantCount,
        rowLabel: plantingRow === "block" ? "" : plantingRow,
      }],
    };
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canWrite) return;
        const next = draftForSave();
        if (next !== draft) {
          onChange(next);
          setVariety("");
          setPlantCount("");
        }
        onSave(next);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{draft.id ? draft.code || "Block" : "New block"}</h2>
        {!draft.active && <span className="text-sm text-muted-foreground">Retired</span>}
      </div>

      <div className="grid gap-2">
        <Label>Location</Label>
        <Select value={draft.locationId || undefined} disabled={locked} onValueChange={(locationId) => onChange({ ...draft, locationId })}>
          <SelectTrigger><SelectValue placeholder="Choose a location" /></SelectTrigger>
          <SelectContent>
            {locations.filter((location) => location.active || location.id === draft.locationId).map((location) => (
              <SelectItem key={location.id} value={location.id}>{location.name}{location.active ? "" : " (retired)"}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="block-code">Code</Label>
          <Input id="block-code" value={draft.code} disabled={locked} onChange={(event) => onChange({ ...draft, code: event.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="block-name">Name</Label>
          <Input id="block-name" value={draft.name} disabled={locked} onChange={(event) => onChange({ ...draft, name: event.target.value })} required />
        </div>
      </div>

      {allowDrawing && canWrite && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onShapeMode("polygon")}>Draw outline</Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={!draft.boundary} onClick={() => onShapeMode("edit")}>Edit outline</Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={!draft.boundary} onClick={() => onChange({ ...draft, boundary: null })}>Clear outline</Button>
            {shapeMode === "edit" && <Button type="button" className="min-h-11" onClick={onFinishOutline}>Finish outline</Button>}
            {shapeMode !== "none" && shapeMode !== "edit" && (
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => onShapeMode("none")}>Cancel drawing</Button>
            )}
          </div>
          {shapeMode === "polygon" && <p className="text-sm text-muted-foreground">Click the corners on the photo. Click the first corner again to close the block.</p>}
          {shapeMode === "edit" && <p className="text-sm text-muted-foreground">Drag the corners, then choose Finish outline.</p>}
        </div>
      )}

      {!draft.id && canWrite && onUseLocation && (
        <Button type="button" variant="outline" className="min-h-11 w-fit" disabled={locked} onClick={onUseLocation}>Use the whole location</Button>
      )}

      <div className="grid gap-2">
        <Label>Crop</Label>
        <Select value={draft.crop} disabled={locked} onValueChange={(crop: BlockCrop) => onChange({ ...draft, crop })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {BLOCK_CROPS.map((crop) => (
              <SelectItem key={crop} value={crop}>{blockCropLabel(crop)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="row-spacing">Row spacing (ft)</Label>
          <Input id="row-spacing" inputMode="decimal" value={draft.rowSpacingFt} disabled={locked} onChange={(event) => onChange({ ...draft, rowSpacingFt: event.target.value })} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="plant-spacing">Plant spacing (ft)</Label>
          <Input id="plant-spacing" inputMode="decimal" value={draft.plantSpacingFt} disabled={locked} onChange={(event) => onChange({ ...draft, plantSpacingFt: event.target.value })} />
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="planted-year">Year planted</Label>
        <Input id="planted-year" inputMode="numeric" value={draft.plantedYear} disabled={locked} onChange={(event) => onChange({ ...draft, plantedYear: event.target.value })} />
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id="open-pyo"
          checked={draft.openToPyo}
          disabled={locked}
          onCheckedChange={(checked) => onChange({ ...draft, openToPyo: checked === true })}
        />
        <Label htmlFor="open-pyo">Open to pick-your-own</Label>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="block-notes">Notes</Label>
        <Textarea id="block-notes" value={draft.notes} disabled={locked} onChange={(event) => onChange({ ...draft, notes: event.target.value })} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="block-acres">Acres</Label>
        <Input
          id="block-acres"
          inputMode="decimal"
          value={draft.acres}
          disabled={locked}
          onChange={(event) => onChange({ ...draft, acres: event.target.value, acresFollowsMap: event.target.value.trim() === "" })}
        />
        <p className="text-sm text-muted-foreground">
          {mappedAcres ? `Mapped from the outline: ${mappedAcres} acres. Type over this if the planted acres are different.` : "Draw an outline, or type the acres."}
        </p>
        {outlineError && <p className="text-sm text-destructive">{outlineError}</p>}
        {outlineWarning && <p className="text-sm text-amber-800">{outlineWarning}</p>}
      </div>

      <div className="grid gap-2">
        <Label>Rows</Label>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground">From</span>
            <Input className="w-20" inputMode="numeric" value={rowFrom} disabled={locked} onChange={(event) => setRowFrom(event.target.value)} />
          </div>
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground">To</span>
            <Input className="w-20" inputMode="numeric" value={rowTo} disabled={locked} onChange={(event) => setRowTo(event.target.value)} />
          </div>
          <Button type="button" variant="outline" className="min-h-11" disabled={locked} onClick={setRows}>Set rows</Button>
        </div>
        {rowError && <p className="text-sm text-destructive">{rowError}</p>}
        <p className="text-sm text-muted-foreground">
          {draft.rows.length === 0 ? "No rows yet." : `${draft.rows.length} rows (${draft.rows[0].rowLabel} to ${draft.rows[draft.rows.length - 1].rowLabel}).`}
          {linesDrawn.length > 0 ? ` Lines drawn: ${linesDrawn.join(", ")}.` : ""}
        </p>
        {allowDrawing && canWrite && draft.rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={lineRow || undefined} onValueChange={setLineRow}>
              <SelectTrigger className="w-36"><SelectValue placeholder="Row" /></SelectTrigger>
              <SelectContent>
                {draft.rows.map((row) => (
                  <SelectItem key={row.rowLabel} value={row.rowLabel}>Row {row.rowLabel}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" className="min-h-11" disabled={!lineRow} onClick={() => onDrawLine(lineRow)}>Draw line</Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={!lineRow}
              onClick={() => onChange({
                ...draft,
                rows: draft.rows.map((row) => row.rowLabel === lineRow ? { ...row, line: null } : row),
              })}
            >
              Clear line
            </Button>
          </div>
        )}
        {allowDrawing && shapeMode === "line" && <p className="text-sm text-muted-foreground">Click along row {lineRow || "the selected row"}. Use the hint on the map to finish the line.</p>}
      </div>

      <div className="grid gap-2">
        <Label>Plantings</Label>
        {draft.plantings.length === 0 ? (
          <p className="text-sm text-muted-foreground">No varieties yet. A block can hold several, including mixed trees in one row.</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {draft.plantings.map((planting, index) => (
              <li key={`${planting.variety}-${planting.rowLabel}-${index}`} className="flex items-center justify-between gap-2">
                <span>
                  {planting.variety}
                  {planting.plantCount ? ` · ${planting.plantCount}` : ""}
                  {planting.rowLabel ? ` · row ${planting.rowLabel}` : " · whole block"}
                </span>
                {canWrite && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 px-3"
                    onClick={() => onChange({ ...draft, plantings: draft.plantings.filter((_, item) => item !== index) })}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canWrite && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">Variety</span>
              <Input value={variety} onChange={(event) => setVariety(event.target.value)} />
            </div>
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">Count</span>
              <Input className="w-24" inputMode="numeric" value={plantCount} onChange={(event) => setPlantCount(event.target.value)} />
            </div>
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">Where</span>
              <Select value={plantingRow} onValueChange={setPlantingRow}>
                <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="block">Whole block</SelectItem>
                  {draft.rows.map((row) => (
                    <SelectItem key={row.rowLabel} value={row.rowLabel}>Row {row.rowLabel}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" variant="outline" className="min-h-11" onClick={addPlanting}>Add variety</Button>
          </div>
        )}
      </div>

      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={saving}>{saving ? "Saving..." : "Save block"}</Button>
          {draft.id && draft.active && (
            <Button type="button" variant="outline" className="min-h-11" disabled={saving} onClick={onRetire}>Retire block</Button>
          )}
          {draft.id && !draft.active && (
            <Button type="button" variant="outline" className="min-h-11" disabled={saving} onClick={onRestore}>Restore block</Button>
          )}
        </div>
      )}
    </form>
  );
}
