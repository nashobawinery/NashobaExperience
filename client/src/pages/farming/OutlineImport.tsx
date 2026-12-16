import { useState } from "react";
import { BLOCK_CROPS, FAR_OUTLINE_MILES, isBlockCrop, outlineMilesFrom, type BlockCrop, type PolygonGeometry } from "@shared/farm-block-geometry";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type OutlineShape = {
  name: string;
  boundary: PolygonGeometry;
  acres: string;
  blockAcresOk: boolean;
  suggestedLocationId: string | null;
  overlaps: string[];
};

type Preview = {
  shapes: OutlineShape[];
  skipped: { name: string; reason: string }[];
};

type LocationChoice = {
  id: string;
  name: string;
  active: boolean;
  centerLat: string | null;
  centerLng: string | null;
};

type Row = {
  include: boolean;
  kind: "block" | "location";
  name: string;
  locationId: string;
  code: string;
  crop: BlockCrop | "";
  shape: OutlineShape;
};

function message(error: Error): string {
  return error.message.replace(/^\d+:\s*/, "");
}

export default function OutlineImport({
  locations,
  canWriteBlocks,
  canWriteSettings,
  onPreview,
  onPick,
  onImported,
}: {
  locations: LocationChoice[];
  canWriteBlocks: boolean;
  canWriteSettings: boolean;
  onPreview: (shapes: PolygonGeometry[]) => void;
  onPick?: (shape: OutlineShape) => void;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [skipped, setSkipped] = useState<Preview["skipped"]>([]);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);

  function update(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  async function readFile(file: File) {
    setReading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/farming/outlines/preview", { method: "POST", body, credentials: "include" });
      if (!response.ok) {
        const text = await response.text();
        let detail = text;
        try {
          const parsed = JSON.parse(text) as { message?: string };
          if (parsed.message) detail = parsed.message;
        } catch {
          /* The server did not return JSON. */
        }
        throw new Error(`${response.status}: ${detail}`);
      }
      const preview = await response.json() as Preview;
      const active = locations.filter((location) => location.active);
      const next = preview.shapes.map((shape) => ({
        include: true,
        kind: shape.blockAcresOk ? "block" as const : "location" as const,
        name: shape.name,
        locationId: shape.suggestedLocationId && active.some((location) => location.id === shape.suggestedLocationId)
          ? shape.suggestedLocationId
          : (active[0]?.id ?? ""),
        code: "",
        crop: "" as const,
        shape,
      }));
      setRows(next);
      setSkipped(preview.skipped);
      onPreview(next.filter((row) => row.include).map((row) => row.shape.boundary));
    } catch (error) {
      toast({ title: "Could not read the file", description: message(error as Error), variant: "destructive" });
    } finally {
      setReading(false);
    }
  }

  async function save() {
    const chosen = rows.filter((row) => row.include);
    if (chosen.length === 0) {
      toast({ title: "Choose an outline", variant: "destructive" });
      return;
    }
    const far = chosen.filter((row) => {
      const location = locations.find((item) => item.id === row.locationId);
      if (!location?.centerLat || !location.centerLng) return false;
      return outlineMilesFrom(row.shape.boundary, Number(location.centerLat), Number(location.centerLng)) > FAR_OUTLINE_MILES;
    });
    if (far.length > 0) {
      const names = far.map((row) => row.name).join(", ");
      if (!window.confirm(`${names} ${far.length === 1 ? "is" : "are"} more than 5 miles from the location's saved center. Import anyway?`)) return;
    }
    for (const row of chosen) {
      if (row.kind === "block" && !row.shape.blockAcresOk) {
        toast({ title: `${row.name} is too big for a block`, description: "Mark it as a farm outline, or leave it out.", variant: "destructive" });
        return;
      }
      if (row.kind === "block" && (!row.code.trim() || !isBlockCrop(row.crop))) {
        toast({ title: `${row.name} needs a code and a crop`, variant: "destructive" });
        return;
      }
      if (!row.locationId) {
        toast({ title: `${row.name} needs a location`, variant: "destructive" });
        return;
      }
    }
    setSaving(true);
    try {
      const response = await apiRequest("POST", "/api/farming/outlines/import", {
        shapes: chosen.map((row) => ({
          kind: row.kind,
          name: row.name,
          boundary: row.shape.boundary,
          locationId: row.locationId,
          code: row.kind === "block" ? row.code.trim() : undefined,
          crop: row.kind === "block" ? row.crop : undefined,
        })),
      });
      const saved = await response.json() as { warnings: string[] };
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/blocks"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/locations"] });
      setRows([]);
      onPreview([]);
      onImported();
      toast({
        title: "Outlines imported",
        description: saved.warnings.length > 0 ? saved.warnings.join(" ") : undefined,
      });
    } catch (error) {
      toast({ title: "Nothing was imported", description: message(error as Error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  const activeLocations = locations.filter((location) => location.active);

  return (
    <div className="grid gap-3 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-medium">
          Import outlines
          <input
            className="mt-1 block text-sm"
            type="file"
            accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
            disabled={reading || saving}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readFile(file);
            }}
          />
        </label>
        {reading && <span className="text-sm text-muted-foreground">Reading...</span>}
      </div>
      <p className="text-sm text-muted-foreground">
        Export a polygon from Google Earth as KML or KMZ. Nothing is saved until Import. Images and links in the file are ignored.
      </p>
      {skipped.length > 0 && (
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {skipped.map((item, index) => (
            <li key={`${item.name}-${index}`}>{item.name}: {item.reason}</li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2 pr-2">Use</th>
                <th className="py-2 pr-2">Name</th>
                <th className="py-2 pr-2">Kind</th>
                <th className="py-2 pr-2">Location</th>
                <th className="py-2 pr-2">Code</th>
                <th className="py-2 pr-2">Crop</th>
                <th className="py-2 pr-2">Acres</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.shape.name}-${index}`} className="border-b align-top">
                  <td className="py-2 pr-2">
                    <Checkbox
                      checked={row.include}
                      onCheckedChange={(checked) => {
                        update(index, { include: checked === true });
                        const next = rows.map((item, itemIndex) => itemIndex === index ? { ...item, include: checked === true } : item);
                        onPreview(next.filter((item) => item.include).map((item) => item.shape.boundary));
                      }}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <Input value={row.name} onChange={(event) => update(index, { name: event.target.value })} />
                    {row.shape.overlaps.length > 0 && (
                      <p className="mt-1 text-amber-800">Overlaps {row.shape.overlaps.join(", ")}. This does not block the save.</p>
                    )}
                    {row.shape.suggestedLocationId && <p className="mt-1 text-muted-foreground">A saved center is clearly nearest.</p>}
                  </td>
                  <td className="py-2 pr-2">
                    <Select value={row.kind} onValueChange={(kind: "block" | "location") => update(index, { kind })}>
                      <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="block" disabled={!row.shape.blockAcresOk}>Block</SelectItem>
                        <SelectItem value="location">Farm outline</SelectItem>
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="py-2 pr-2">
                    <Select value={row.locationId || undefined} onValueChange={(locationId) => update(index, { locationId })}>
                      <SelectTrigger className="w-40"><SelectValue placeholder="Location" /></SelectTrigger>
                      <SelectContent>
                        {activeLocations.map((location) => (
                          <SelectItem key={location.id} value={location.id}>{location.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="py-2 pr-2">
                    {row.kind === "block" ? (
                      <Input className="w-24" value={row.code} onChange={(event) => update(index, { code: event.target.value })} />
                    ) : (
                      <span className="text-muted-foreground">Outline</span>
                    )}
                  </td>
                  <td className="py-2 pr-2">
                    {row.kind === "block" ? (
                      <Select value={row.crop || undefined} onValueChange={(crop: BlockCrop) => update(index, { crop })}>
                        <SelectTrigger className="w-32"><SelectValue placeholder="Crop" /></SelectTrigger>
                        <SelectContent>
                          {BLOCK_CROPS.map((crop) => (
                            <SelectItem key={crop} value={crop}>{crop}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-muted-foreground">One per location</span>
                    )}
                  </td>
                  <td className="py-2 pr-2">{row.shape.acres}</td>
                  {onPick && (
                    <td className="py-2">
                      <Button type="button" variant="outline" onClick={() => onPick(row.shape)}>Use this outline</Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex gap-2">
            <Button type="button" disabled={saving || (!canWriteBlocks && !canWriteSettings)} onClick={() => void save()}>
              {saving ? "Importing..." : "Import"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => { setRows([]); setSkipped([]); onPreview([]); }}>Clear</Button>
          </div>
        </div>
      )}
    </div>
  );
}
