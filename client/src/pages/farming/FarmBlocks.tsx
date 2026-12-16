import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  inspectLine,
  inspectPolygon,
  isBlockCrop,
  lineFromGeoJson,
  polygonFromGeoJson,
  type BlockCrop,
  type LineGeometry,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import BlockForm, { emptyBlockDraft, type BlockDraft, type ShapeMode } from "./BlockForm";
import BlockMap, { BOLTON_MASSACHUSETTS, type BlockMapHandle } from "./BlockMap";

type Settings = {
  establishmentName: string;
  postingLocation: string | null;
  insurerName: string | null;
  insuranceAmount: string | null;
  mapCenterLat: string | null;
  mapCenterLng: string | null;
};

type BlockRecord = {
  id: string;
  code: string;
  name: string;
  crop: string;
  boundary: PolygonGeometry | null;
  mappedAcres: string | null;
  acres: string;
  rowSpacingFt: string | null;
  plantSpacingFt: string | null;
  plantedYear: number | null;
  openToPyo: boolean;
  active: boolean;
  notes: string | null;
  updatedAt: string;
  rows: { id: string; rowLabel: string; line: LineGeometry | null }[];
  plantings: { id: string; variety: string; plantCount: number | null; rowLabel: string | null; removedOn: string | null }[];
};

function cropOf(value: string): BlockCrop {
  return isBlockCrop(value) ? value : "other";
}

function toDraft(block: BlockRecord): BlockDraft {
  const mapped = block.mappedAcres == null ? null : Number(block.mappedAcres);
  const stated = Number(block.acres);
  return {
    id: block.id,
    code: block.code,
    name: block.name,
    crop: cropOf(block.crop),
    rowSpacingFt: block.rowSpacingFt ?? "",
    plantSpacingFt: block.plantSpacingFt ?? "",
    plantedYear: block.plantedYear == null ? "" : String(block.plantedYear),
    openToPyo: block.openToPyo,
    notes: block.notes ?? "",
    acres: block.acres,
    acresFollowsMap: mapped != null && mapped === stated,
    boundary: block.boundary,
    active: block.active,
    updatedAt: block.updatedAt,
    rows: block.rows.map((row) => ({ id: row.id, rowLabel: row.rowLabel, line: row.line })),
    plantings: block.plantings.filter((planting) => !planting.removedOn).map((planting) => ({
      id: planting.id,
      variety: planting.variety,
      plantCount: planting.plantCount == null ? "" : String(planting.plantCount),
      rowLabel: planting.rowLabel ?? "",
    })),
  };
}

function withBoundary(draft: BlockDraft, polygon: PolygonGeometry, mappedAcres: number): BlockDraft {
  const follow = draft.acresFollowsMap || draft.acres.trim() === "";
  return {
    ...draft,
    boundary: polygon,
    acres: follow ? mappedAcres.toFixed(3) : draft.acres,
    acresFollowsMap: follow,
  };
}

function blockPayload(draft: BlockDraft) {
  return {
    code: draft.code,
    name: draft.name,
    crop: draft.crop,
    rowSpacingFt: draft.rowSpacingFt.trim() || null,
    plantSpacingFt: draft.plantSpacingFt.trim() || null,
    plantedYear: draft.plantedYear.trim() || null,
    openToPyo: draft.openToPyo,
    notes: draft.notes.trim() || null,
    acres: draft.acres.trim() || null,
    boundary: draft.boundary,
    updatedAt: draft.updatedAt,
    rows: draft.rows.map((row) => ({ id: row.id, rowLabel: row.rowLabel, line: row.line })),
    plantings: draft.plantings.filter((planting) => planting.variety.trim()).map((planting) => ({
      id: planting.id,
      variety: planting.variety.trim(),
      plantCount: planting.plantCount.trim() || null,
      rowLabel: planting.rowLabel || null,
    })),
  };
}

function putBlockInList(current: BlockRecord[] | undefined, block: BlockRecord): BlockRecord[] {
  const list = current ? current.filter((item) => item.id !== block.id) : [];
  list.push(block);
  return list.sort((a, b) => a.code.localeCompare(b.code));
}

export default function FarmBlocks() {
  const { toast } = useToast();
  const { user, rbac, canEdit } = useAuth();
  const canWrite = (feature: string) =>
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", feature);

  const settingsQuery = useQuery<Settings>({ queryKey: ["/api/farming/settings"] });
  const blocksQuery = useQuery<BlockRecord[]>({ queryKey: ["/api/farming/blocks"] });
  const [view, setView] = useState<"map" | "list">("map");
  const [showRetired, setShowRetired] = useState(false);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [shapeMode, setShapeMode] = useState<ShapeMode>("none");
  const savedDraft = useRef("");
  const lineTarget = useRef("");
  const mapRef = useRef<BlockMapHandle>(null);
  const openedAt = useRef<[number, number] | null>(null);

  const outline = useMemo(() => (draft?.boundary ? inspectPolygon(draft.boundary) : null), [draft?.boundary]);

  function remember(next: BlockDraft | null) {
    savedDraft.current = next ? JSON.stringify(next) : "";
    setDraft(next);
  }

  function outlined(base: BlockDraft): BlockDraft | false {
    if (shapeMode !== "edit") return base;
    const checked = mapRef.current?.readEditedOutline();
    if (checked && !checked.ok) {
      toast({ title: "Outline needs another look", description: checked.message, variant: "destructive" });
      return false;
    }
    if (checked?.ok) return withBoundary(base, checked.polygon, checked.mappedAcres);
    return base;
  }

  function currentDraft(): BlockDraft | null | false {
    if (!draft) return null;
    return outlined(draft);
  }

  function confirmLeave(current: BlockDraft | null) {
    if (!current) return true;
    return JSON.stringify(current) === savedDraft.current || window.confirm("Leave this block without saving?");
  }

  function keepEditedDraft(current: BlockDraft | null) {
    if (current && shapeMode === "edit") {
      setDraft(current);
      setShapeMode("none");
    }
  }

  function selectBlock(id: string) {
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    const block = blocksQuery.data?.find((item) => item.id === id);
    if (!block) return;
    setShapeMode("none");
    remember(toDraft(block));
  }

  function startNew() {
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    setShapeMode("none");
    remember(emptyBlockDraft());
  }

  function showView(next: "map" | "list") {
    const current = currentDraft();
    if (current === false) return;
    if (current) setDraft(current);
    setShapeMode("none");
    setView(next);
  }

  function applyPolygon(value: unknown) {
    const checked = inspectPolygon(polygonFromGeoJson(value));
    setShapeMode("none");
    if (!checked.ok) {
      toast({ title: "Outline not saved", description: checked.message, variant: "destructive" });
      return;
    }
    setDraft((current) => (current ? withBoundary(current, checked.polygon, checked.mappedAcres) : current));
  }

  function applyLine(value: unknown) {
    const checked = inspectLine(lineFromGeoJson(value));
    setShapeMode("none");
    if (!checked.ok) {
      toast({ title: "Row line not saved", description: checked.message, variant: "destructive" });
      return;
    }
    const label = lineTarget.current;
    setDraft((current) => {
      if (!current || !current.rows.some((row) => row.rowLabel === label)) return current;
      return {
        ...current,
        rows: current.rows.map((row) => (row.rowLabel === label ? { ...row, line: checked.line } : row)),
      };
    });
  }

  function finishOutline() {
    const checked = mapRef.current?.readEditedOutline();
    if (!checked) {
      setShapeMode("none");
      return;
    }
    if (!checked.ok) {
      toast({ title: "Outline needs another look", description: checked.message, variant: "destructive" });
      return;
    }
    setShapeMode("none");
    setDraft((current) => (current ? withBoundary(current, checked.polygon, checked.mappedAcres) : current));
  }

  const saveBlock = useMutation({
    mutationFn: async (next: BlockDraft) => {
      const path = next.id ? `/api/farming/blocks/${next.id}` : "/api/farming/blocks";
      const response = await apiRequest(next.id ? "PUT" : "POST", path, blockPayload(next));
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block saved" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save the block", description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const retire = useMutation({
    mutationFn: async (stamp: { id: string; updatedAt: string | null }) => {
      const response = await apiRequest("POST", `/api/farming/blocks/${stamp.id}/retire`, { updatedAt: stamp.updatedAt });
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block retired" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not retire the block", description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const restore = useMutation({
    mutationFn: async (stamp: { id: string; updatedAt: string | null }) => {
      const response = await apiRequest("POST", `/api/farming/blocks/${stamp.id}/restore`, { updatedAt: stamp.updatedAt });
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block restored" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not restore the block", description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const saveCenter = useMutation({
    mutationFn: async () => {
      const settings = settingsQuery.data;
      const center = mapRef.current?.getCenter();
      if (!settings || !center) throw new Error("The map is not ready.");
      const response = await apiRequest("PUT", "/api/farming/settings", {
        establishmentName: settings.establishmentName,
        postingLocation: settings.postingLocation,
        insurerName: settings.insurerName,
        insuranceAmount: settings.insuranceAmount,
        mapCenterLat: center.lat,
        mapCenterLng: center.lng,
      });
      return response.json();
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(["/api/farming/settings"], settings);
      toast({ title: "Farm center saved" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save the farm center", description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  async function save(proposed?: BlockDraft) {
    const base = proposed ?? draft;
    if (!base) return;
    const next = outlined(base);
    if (next === false) return;
    if (next.boundary) {
      const checked = inspectPolygon(next.boundary);
      if (!checked.ok) {
        toast({ title: "Outline needs another look", description: checked.message, variant: "destructive" });
        return;
      }
    }
    setShapeMode("none");
    setDraft(next);
    saveBlock.mutate(next);
  }

  if (!openedAt.current && settingsQuery.data) {
    const lat = Number(settingsQuery.data.mapCenterLat);
    const lng = Number(settingsQuery.data.mapCenterLng);
    openedAt.current = settingsQuery.data.mapCenterLat && settingsQuery.data.mapCenterLng && Number.isFinite(lat) && Number.isFinite(lng)
      ? [lat, lng]
      : BOLTON_MASSACHUSETTS;
  }

  const visible = (blocksQuery.data ?? []).filter((block) => showRetired || block.active || block.id === draft?.id);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={view === "map" ? "default" : "outline"} onClick={() => showView("map")}>Map</Button>
        <Button type="button" variant={view === "list" ? "default" : "outline"} onClick={() => showView("list")}>List</Button>
        <Button type="button" variant="outline" onClick={startNew} disabled={!canWrite("blocks")}>New block</Button>
        <div className="flex items-center gap-2">
          <Checkbox id="show-retired" checked={showRetired} onCheckedChange={(checked) => setShowRetired(checked === true)} />
          <Label htmlFor="show-retired">Show retired</Label>
        </div>
      </div>

      {blocksQuery.isLoading || settingsQuery.isLoading ? (
        <Skeleton className="h-[560px] w-full" />
      ) : blocksQuery.error || settingsQuery.error ? (
        <p className="text-sm text-destructive">{((blocksQuery.error || settingsQuery.error) as Error).message}</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="grid gap-3">
            {view === "map" && openedAt.current && (
              <>
                <BlockMap
                  ref={mapRef}
                  blocks={visible}
                  selectedId={draft?.id ?? null}
                  draftBoundary={draft?.boundary ?? null}
                  draftLines={draft?.rows ?? []}
                  center={openedAt.current}
                  shapeMode={shapeMode}
                  onSelect={selectBlock}
                  onPolygon={applyPolygon}
                  onLine={applyLine}
                />
                {canWrite("settings") && (
                  <Button type="button" variant="outline" disabled={saveCenter.isPending} onClick={() => saveCenter.mutate()}>
                    {saveCenter.isPending ? "Saving..." : "Use this view as the farm center"}
                  </Button>
                )}
              </>
            )}
            {view === "list" && (
              <div className="grid gap-2">
                {visible.length === 0 && <p className="text-sm text-muted-foreground">No blocks yet.</p>}
                {visible.map((block) => (
                  <button
                    key={block.id}
                    type="button"
                    className={`rounded-md border px-3 py-2 text-left ${draft?.id === block.id ? "border-primary" : ""}`}
                    onClick={() => selectBlock(block.id)}
                  >
                    <span className="font-medium">{block.code}</span>
                    <span className="text-muted-foreground"> · {block.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {block.crop} · {block.acres} acres
                      {block.openToPyo ? " · pick-your-own" : ""}
                      {block.active ? "" : " · retired"}
                      {block.boundary ? "" : " · no outline"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="rounded-md border p-4">
            {draft ? (
              <BlockForm
                draft={draft}
                canWrite={canWrite("blocks")}
                allowDrawing={view === "map"}
                shapeMode={shapeMode}
                mappedAcres={outline?.ok ? outline.mappedAcres.toFixed(3) : null}
                outlineError={outline && !outline.ok ? outline.message : null}
                saving={saveBlock.isPending || retire.isPending || restore.isPending}
                onChange={setDraft}
                onShapeMode={setShapeMode}
                onDrawLine={(rowLabel) => {
                  lineTarget.current = rowLabel;
                  setShapeMode("line");
                }}
                onFinishOutline={finishOutline}
                onSave={(next) => void save(next)}
                onRetire={() => {
                  if (!draft.id) return;
                  if (!window.confirm(`Retire ${draft.code || "this block"}? The record stays, and the block is no longer active.`)) return;
                  retire.mutate({ id: draft.id, updatedAt: draft.updatedAt });
                }}
                onRestore={() => {
                  if (!draft.id) return;
                  if (!window.confirm(`Restore ${draft.code || "this block"}? The block becomes active again.`)) return;
                  restore.mutate({ id: draft.id, updatedAt: draft.updatedAt });
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {view === "map"
                  ? "Choose a block, or start a new one and draw its outline. If no farm center is saved, the photo opens near Bolton."
                  : "Choose a block, or start a new one. The list can enter everything except the drawing."}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
