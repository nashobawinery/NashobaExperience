import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  FAR_OUTLINE_MILES,
  FARM_OUTLINE_ACRES,
  inspectLine,
  inspectPolygon,
  isBlockCrop,
  lineFromGeoJson,
  outlineMilesFrom,
  outsideLocationOutline,
  overlapsPolygon,
  polygonFromGeoJson,
  squareOutline,
  type BlockCrop,
  type LineGeometry,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import BlockForm, { emptyBlockDraft, type BlockDraft, type ShapeMode } from "./BlockForm";
import BlockMap, { BOLTON_MASSACHUSETTS, type BlockMapHandle, type MapFocus } from "./BlockMap";
import { DrawBlockCard, DrawHint, drawnSummary, latestSavedCode, nextBlockCode, type DrawBlockFields } from "./DrawBlocks";
import OutlineImport from "./OutlineImport";
import type { FarmLocation, LocationList } from "./FarmLocations";

type BlockRecord = {
  id: string;
  code: string;
  name: string;
  crop: string;
  locationId: string | null;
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

type OutlineJob = "location" | "replace" | "new-location";

type PlaceDraft = {
  name: string;
  address: string;
  town: string;
  state: string;
  zip: string;
  postingLocation: string;
  notes: string;
  mode: "keep" | "fresh";
  confirmPractice: boolean;
};

function cropOf(value: string): BlockCrop {
  return isBlockCrop(value) ? value : "other";
}

function message(error: Error): string {
  return error.message.replace(/^\d+:\s*/, "");
}

function toDraft(block: BlockRecord): BlockDraft {
  const mapped = block.mappedAcres == null ? null : Number(block.mappedAcres);
  const stated = Number(block.acres);
  return {
    id: block.id,
    locationId: block.locationId ?? "",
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
    locationId: draft.locationId,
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

function emptyPlace(): PlaceDraft {
  return {
    name: "",
    address: "",
    town: "",
    state: "",
    zip: "",
    postingLocation: "",
    notes: "",
    mode: "keep",
    confirmPractice: false,
  };
}

function ringPoints(boundary: PolygonGeometry | null | undefined): [number, number][] {
  const points: [number, number][] = [];
  for (const ring of boundary?.coordinates ?? []) {
    for (const pair of ring) points.push([pair[1], pair[0]]);
  }
  return points;
}

function locationMapPoints(location: FarmLocation, blocks: BlockRecord[]): [number, number][] {
  return [
    ...ringPoints(location.boundary),
    ...blocks.filter((block) => block.locationId === location.id).flatMap((block) => ringPoints(block.boundary)),
  ];
}

function boltonFocus(): MapFocus {
  return { lat: BOLTON_MASSACHUSETTS[0], lng: BOLTON_MASSACHUSETTS[1], zoom: 16 };
}

function focusFor(location: FarmLocation | undefined, blocks: BlockRecord[], locations: FarmLocation[], place: string): MapFocus {
  if (place === "all") {
    const points: [number, number][] = [];
    for (const item of locations) {
      if (item.centerLat && item.centerLng) points.push([Number(item.centerLat), Number(item.centerLng)]);
      points.push(...ringPoints(item.boundary));
    }
    for (const block of blocks) points.push(...ringPoints(block.boundary));
    return { points };
  }
  if (!location) return boltonFocus();
  if (!isStarterMap(location)) {
    const outline = ringPoints(location.boundary);
    if (outline.length > 0) return { points: outline };
  }
  if (location.centerLat && location.centerLng) {
    return { lat: Number(location.centerLat), lng: Number(location.centerLng), zoom: location.mapZoom ?? 16 };
  }
  const points = locationMapPoints(location, blocks);
  if (points.length > 0) return { points };
  return boltonFocus();
}

function isStarterMap(location: FarmLocation): boolean {
  if (!location.centerLat || !location.centerLng || !location.boundary) return false;
  const lat = Number(location.centerLat);
  const lng = Number(location.centerLng);
  if (Math.abs(lat - BOLTON_MASSACHUSETTS[0]) > 0.000001 || Math.abs(lng - BOLTON_MASSACHUSETTS[1]) > 0.000001) return false;
  const starter = squareOutline(BOLTON_MASSACHUSETTS[0], BOLTON_MASSACHUSETTS[1], 40).coordinates[0] ?? [];
  const ring = location.boundary.coordinates[0] ?? [];
  if (ring.length !== starter.length) return false;
  return ring.every((pair, index) => Math.abs(pair[0] - starter[index][0]) < 0.00001 && Math.abs(pair[1] - starter[index][1]) < 0.00001);
}

function mapIsUnset(location: FarmLocation | undefined, blocks: BlockRecord[], place: string): location is FarmLocation {
  if (!location || place === "all" || place === "none") return false;
  if (isStarterMap(location)) return true;
  if (location.centerLat && location.centerLng) return false;
  return locationMapPoints(location, blocks).length === 0;
}

export default function FarmBlocks() {
  const { toast } = useToast();
  const { user, rbac, canEdit } = useAuth();
  const canWrite = (feature: string) =>
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", feature);

  const locationsQuery = useQuery<LocationList>({ queryKey: ["/api/farming/locations"] });
  const blocksQuery = useQuery<BlockRecord[]>({ queryKey: ["/api/farming/blocks"] });
  const todayQuery = useQuery<{ locations: { blocks: { id: string; lines?: { tone: string; text: string }[] }[] }[] }>({
    queryKey: ["/api/farming/today"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/today")).json(),
    refetchInterval: 60_000,
  });
  const todayLines = new Map((todayQuery.data?.locations ?? []).flatMap((location) => location.blocks).map((block) => [block.id, block.lines ?? []]));
  const [view, setView] = useState<"map" | "list">("map");
  const [showRetired, setShowRetired] = useState(false);
  const [place, setPlace] = useState("");
  const [farmPicked, setFarmPicked] = useState(false);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [addressNote, setAddressNote] = useState("");
  const [fromAddress, setFromAddress] = useState(false);
  const [openingAddress, setOpeningAddress] = useState(false);
  const focusToken = useRef(0);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [shapeMode, setShapeMode] = useState<ShapeMode>("none");
  const [outlineJob, setOutlineJob] = useState<OutlineJob | null>(null);
  const [locationBoundary, setLocationBoundary] = useState<PolygonGeometry | null>(null);
  const [placeDraft, setPlaceDraft] = useState<PlaceDraft | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [preview, setPreview] = useState<PolygonGeometry[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [drawingBlocks, setDrawingBlocks] = useState(false);
  const [drawNonce, setDrawNonce] = useState(0);
  const [pendingDraw, setPendingDraw] = useState<DrawBlockFields | null>(null);
  const [drawSaving, setDrawSaving] = useState(false);
  const [drawnCount, setDrawnCount] = useState(0);
  const [drawnAcres, setDrawnAcres] = useState(0);
  const [rememberedCrop, setRememberedCrop] = useState<BlockCrop | null>(null);
  const savedDraft = useRef("");
  const lineTarget = useRef("");
  const farConfirmed = useRef("");
  const mapRef = useRef<BlockMapHandle>(null);
  const drawSavingRef = useRef(false);
  const drawingBlocksRef = useRef(false);
  const pendingDrawRef = useRef<DrawBlockFields | null>(null);
  const drawCodeRef = useRef("A1");
  const drawNameRef = useRef("");
  const drawCropRef = useRef<BlockCrop>("apple");
  pendingDrawRef.current = pendingDraw;
  drawingBlocksRef.current = drawingBlocks;
  const openedAt = useRef<[number, number] | null>(null);

  const locations = locationsQuery.data?.locations ?? [];
  const blocks = blocksQuery.data ?? [];
  const selectedLocation = locations.find((location) => location.id === place);
  const sample = locations.find((location) => location.isBase && location.isSample && location.active);

  useEffect(() => {
    if (!drawingBlocks && !pendingDraw) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      const unsaved = pendingDrawRef.current || (drawingBlocksRef.current && mapRef.current?.hasUnfinishedCorners());
      if (!unsaved) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tab = target.closest("[role='tab']");
      if (!tab || tab.getAttribute("data-state") === "active") return;
      const unsaved = pendingDrawRef.current || (drawingBlocksRef.current && mapRef.current?.hasUnfinishedCorners());
      if (!unsaved) return;
      if (window.confirm("Leave this shape without saving?")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("beforeunload", onLeave);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      document.removeEventListener("click", onClick, true);
    };
  }, [drawingBlocks, pendingDraw]);

  const outline = useMemo(() => (draft?.boundary ? inspectPolygon(draft.boundary) : null), [draft?.boundary]);
  const outlineWarning = useMemo(() => {
    if (!draft?.boundary) return null;
    const location = locations.find((item) => item.id === draft.locationId);
    const notes: string[] = [];
    if (location?.boundary && !isStarterMap(location) && outsideLocationOutline(draft.boundary, location.boundary)) {
      notes.push("This block is partly or fully outside the location outline.");
    }
    const overlaps = blocks.filter((block) => block.active && block.id !== draft.id && block.boundary && overlapsPolygon(draft.boundary!, block.boundary));
    if (overlaps.length > 0) notes.push(`This outline overlaps ${overlaps.map((block) => block.code).join(", ")}.`);
    return notes.length > 0 ? notes.join(" ") : null;
  }, [blocks, draft, locations]);
  const drawWarning = useMemo(() => {
    if (!pendingDraw) return null;
    const location = locations.find((item) => item.id === place);
    const notes: string[] = [];
    if (location?.boundary && !isStarterMap(location) && outsideLocationOutline(pendingDraw.boundary, location.boundary)) {
      notes.push("This block is partly or fully outside the location outline.");
    }
    const overlaps = blocks.filter((block) => block.active && block.boundary && overlapsPolygon(pendingDraw.boundary, block.boundary));
    if (overlaps.length > 0) notes.push(`This outline overlaps ${overlaps.map((block) => block.code).join(", ")}.`);
    if (
      location?.centerLat && location.centerLng
      && outlineMilesFrom(pendingDraw.boundary, Number(location.centerLat), Number(location.centerLng)) > FAR_OUTLINE_MILES
    ) {
      notes.push(`This outline is more than 5 miles from ${location.name}'s saved center.`);
    }
    return notes.length > 0 ? notes.join(" ") : null;
  }, [blocks, locations, pendingDraw, place]);

  function remember(next: BlockDraft | null) {
    savedDraft.current = next ? JSON.stringify(next) : "";
    setDraft(next);
  }

  function rememberLocations(list: LocationList) {
    queryClient.setQueryData(["/api/farming/locations"], { locations: list.locations, practiceSprayCount: list.practiceSprayCount });
  }

  function outlined(base: BlockDraft): BlockDraft | false {
    if (shapeMode !== "edit" || outlineJob) return base;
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
    if (current && shapeMode === "edit" && !outlineJob) {
      setDraft(current);
      setShapeMode("none");
    }
  }

  function defaultLocationId(): string {
    if (place !== "all" && place !== "none") return place;
    return locations.find((location) => location.isBase && location.active)?.id
      ?? locations.find((location) => location.active)?.id
      ?? "";
  }

  function hasUnsavedShape(): boolean {
    if (pendingDrawRef.current) return true;
    return drawingBlocks && (mapRef.current?.hasUnfinishedCorners() ?? false);
  }

  function confirmLeaveShape(): boolean {
    if (!hasUnsavedShape()) return true;
    return window.confirm("Leave this shape without saving?");
  }

  function stopBlockDrawing() {
    setPendingDraw(null);
    setDrawingBlocks(false);
    setShapeMode("none");
  }

  function selectBlock(id: string) {
    if (drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    const block = blocks.find((item) => item.id === id);
    if (!block) return;
    setShapeMode("none");
    setOutlineJob(null);
    remember(toDraft(block));
  }

  function startNew() {
    if (openingAddress || drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    setShapeMode("none");
    setOutlineJob(null);
    remember(emptyBlockDraft(defaultLocationId()));
  }

  function showView(next: "map" | "list") {
    if (drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    const current = currentDraft();
    if (current === false) return;
    if (current) setDraft(current);
    setShapeMode("none");
    setView(next);
  }

  function applyFocus(nextFocus: MapFocus, next: string) {
    if ("lat" in nextFocus) openedAt.current = [nextFocus.lat, nextFocus.lng];
    else if (nextFocus.points[0]) openedAt.current = nextFocus.points[0];
    else openedAt.current = BOLTON_MASSACHUSETTS;
    setFocus(nextFocus);
    setPlace(next);
    setFarmPicked(next !== "all" && next !== "none");
    setFromAddress(false);
  }

  function showPlace(next: string, locationList = locations, blockList = blocks) {
    const location = locationList.find((item) => item.id === next);
    const token = focusToken.current + 1;
    focusToken.current = token;
    if (!mapIsUnset(location, blockList, next)) {
      setOpeningAddress(false);
      setAddressNote("");
      applyFocus(focusFor(location, blockList, locationList, next), next);
      return;
    }
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    setOutlineOpen(false);
    setShapeMode("none");
    setOpeningAddress(true);
    setPlace(next);
    setFarmPicked(true);
    setAddressNote(`Opening ${location.name} from its address.`);
    void openFromAddress(location, token);
  }

  async function openFromAddress(location: FarmLocation, token: number) {
    try {
      const response = await apiRequest("GET", `/api/farming/locations/${location.id}/address-point`);
      const point = await response.json() as { lat: number; lng: number };
      if (focusToken.current !== token) return;
      setOpeningAddress(false);
      applyFocus({ lat: point.lat, lng: point.lng, zoom: 16 }, location.id);
      setFromAddress(true);
      setAddressNote("Shown from the address. The map center is not saved.");
    } catch (error) {
      if (focusToken.current !== token) return;
      setOpeningAddress(false);
      applyFocus(boltonFocus(), location.id);
      setAddressNote(message(error as Error) || "This address could not be placed, so the map opens near Bolton.");
    }
  }

  function choosePlace(next: string) {
    if (next === place || drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    setDrawnCount(0);
    setDrawnAcres(0);
    setDraft(null);
    savedDraft.current = "";
    setShapeMode("none");
    showPlace(next);
  }

  function selectFarm(id?: string) {
    if (id && place === "all" && id !== place) {
      choosePlace(id);
      return;
    }
    if (!selectedLocation || drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    setShapeMode("none");
    setOutlineJob(null);
    setDraft(null);
    savedDraft.current = "";
    setFarmPicked(true);
  }

  function applyPolygon(value: unknown) {
    const forLocation = outlineJob !== null;
    const forBlocks = drawingBlocks;
    const checked = inspectPolygon(polygonFromGeoJson(value), forLocation ? FARM_OUTLINE_ACRES : 100);
    if (!checked.ok) {
      toast({ title: "Outline not saved", description: checked.message, variant: "destructive" });
      if (forBlocks) setDrawNonce((nonce) => nonce + 1);
      else setShapeMode("none");
      return;
    }
    setShapeMode("none");
    if (forLocation) {
      setLocationBoundary(checked.polygon);
      return;
    }
    if (forBlocks) {
      setDrawingBlocks(false);
      setPendingDraw({
        code: drawCodeRef.current,
        name: drawNameRef.current,
        crop: drawCropRef.current,
        acres: checked.mappedAcres,
        boundary: checked.polygon,
        error: "",
      });
      drawNameRef.current = "";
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
    if (outlineJob) {
      setLocationBoundary(checked.polygon);
      return;
    }
    setDraft((current) => (current ? withBoundary(current, checked.polygon, checked.mappedAcres) : current));
  }

  function currentLocationBoundary(): PolygonGeometry | null | false {
    if (shapeMode === "edit" && outlineJob) {
      const checked = mapRef.current?.readEditedOutline();
      if (checked && !checked.ok) {
        toast({ title: "Outline needs another look", description: checked.message, variant: "destructive" });
        return false;
      }
      if (checked?.ok) {
        setLocationBoundary(checked.polygon);
        setShapeMode("none");
        return checked.polygon;
      }
    }
    return locationBoundary;
  }

  function startSquare() {
    const viewCenter = mapRef.current?.getView();
    const polygon = squareOutline(viewCenter?.lat ?? BOLTON_MASSACHUSETTS[0], viewCenter?.lng ?? BOLTON_MASSACHUSETTS[1], 40);
    setLocationBoundary(polygon);
    setShapeMode("edit");
  }

  function confirmFar(boundary: PolygonGeometry, location: FarmLocation | undefined): boolean {
    if (!location?.centerLat || !location.centerLng) return true;
    if (outlineMilesFrom(boundary, Number(location.centerLat), Number(location.centerLng)) <= FAR_OUTLINE_MILES) return true;
    const key = `${location.id}:${JSON.stringify(boundary)}`;
    if (farConfirmed.current === key) return true;
    const accepted = window.confirm(`This outline is more than 5 miles from ${location.name}'s saved center. Save it on this location anyway?`);
    if (accepted) farConfirmed.current = key;
    return accepted;
  }

  function codesForSuggestion(extra: string | null): string[] {
    const codes = blocks.map((block) => block.code);
    if (extra && !codes.some((code) => code.toLowerCase() === extra.toLowerCase())) codes.push(extra);
    return codes;
  }

  function cropForDraw(): BlockCrop {
    if (rememberedCrop) return rememberedCrop;
    const ordered = [...blocks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return ordered[0] ? cropOf(ordered[0].crop) : "apple";
  }

  function beginBlockDrawing(after: string | null, crop: BlockCrop, name = "") {
    drawCodeRef.current = nextBlockCode(codesForSuggestion(after), after ?? latestSavedCode(blocks));
    drawCropRef.current = crop;
    drawNameRef.current = name;
    setOutlineJob(null);
    setPlaceDraft(null);
    setLocationBoundary(null);
    setOutlineOpen(false);
    setShapeMode("polygon");
    setDrawingBlocks(true);
    setDrawNonce((nonce) => nonce + 1);
  }

  function checkedLocationOutline(location: FarmLocation | undefined) {
    if (!location?.boundary || isStarterMap(location)) return null;
    return inspectPolygon(location.boundary);
  }

  function tellOutlineProblem(checked: ReturnType<typeof checkedLocationOutline>) {
    if (!checked) {
      toast({ title: "This location has no saved outline.", variant: "destructive" });
      return;
    }
    if (!checked.ok) {
      toast({ title: "This location cannot be one block.", description: checked.message, variant: "destructive" });
    }
  }

  function applyWholeLocationToDraft() {
    if (!draft) return;
    const checked = checkedLocationOutline(locations.find((item) => item.id === draft.locationId));
    if (!checked?.ok) {
      tellOutlineProblem(checked);
      return;
    }
    setShapeMode("none");
    setDraft(withBoundary(draft, checked.polygon, checked.mappedAcres));
  }

  function fillWholeLocationDraw() {
    const checked = checkedLocationOutline(locations.find((item) => item.id === place));
    if (!checked?.ok) {
      tellOutlineProblem(checked);
      return;
    }
    setDrawingBlocks(false);
    setShapeMode("none");
    setPendingDraw({
      code: drawCodeRef.current,
      name: drawNameRef.current,
      crop: drawCropRef.current,
      acres: checked.mappedAcres,
      boundary: checked.polygon,
      error: "",
    });
  }

  function openWholeLocationBlock() {
    if (openingAddress || !selectedLocation?.active || !canWrite("blocks")) return;
    if (drawingBlocks || pendingDraw || drawSavingRef.current) return;
    const checked = checkedLocationOutline(selectedLocation);
    if (!checked?.ok) {
      tellOutlineProblem(checked);
      return;
    }
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    if (outlineJob && !window.confirm("Leave this outline without saving?")) return;
    setDraft(null);
    savedDraft.current = "";
    setShowImport(false);
    setOutlineJob(null);
    setPlaceDraft(null);
    setLocationBoundary(null);
    setOutlineOpen(false);
    drawCodeRef.current = nextBlockCode(codesForSuggestion(null), latestSavedCode(blocks));
    drawCropRef.current = cropForDraw();
    drawNameRef.current = "";
    fillWholeLocationDraw();
  }

  function startDrawBlocks() {
    if (openingAddress || !selectedLocation?.active || !canWrite("blocks")) return;
    if (drawingBlocks || pendingDraw || drawSavingRef.current) return;
    const current = currentDraft();
    if (current === false) return;
    if (!confirmLeave(current)) {
      keepEditedDraft(current);
      return;
    }
    if (outlineJob && !window.confirm("Leave this outline without saving?")) return;
    setDraft(null);
    savedDraft.current = "";
    setShowImport(false);
    beginBlockDrawing(null, cropForDraw());
  }

  function stopDrawingCorners() {
    if (drawSavingRef.current) return;
    setDrawingBlocks(false);
    setShapeMode("none");
  }

  function redrawPending() {
    if (!pendingDraw || drawSavingRef.current) return;
    const { code, name, crop } = pendingDraw;
    setPendingDraw(null);
    beginBlockDrawing(null, crop, name);
    drawCodeRef.current = code;
    drawNameRef.current = name;
    drawCropRef.current = crop;
  }

  async function saveDrawn(andContinue: boolean) {
    if (drawSavingRef.current || !pendingDraw) return;
    const code = pendingDraw.code.trim();
    if (!code) {
      setPendingDraw({ ...pendingDraw, error: "Enter a code." });
      return;
    }
    const location = locations.find((item) => item.id === place);
    if (pendingDraw.boundary && !confirmFar(pendingDraw.boundary, location)) return;
    const name = pendingDraw.name.trim() || code;
    const next = {
      ...emptyBlockDraft(place),
      code,
      name,
      crop: pendingDraw.crop,
      acres: pendingDraw.acres.toFixed(3),
      acresFollowsMap: true,
      boundary: pendingDraw.boundary,
    };
    drawSavingRef.current = true;
    setDrawSaving(true);
    try {
      const response = await apiRequest("POST", "/api/farming/blocks", blockPayload(next));
      const block = await response.json() as BlockRecord;
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      queryClient.invalidateQueries({ queryKey: ["/api/farming/locations"] });
      const acres = Number(block.acres);
      const savedAcres = Number.isFinite(acres) ? acres : pendingDraw.acres;
      const savedCrop = cropOf(block.crop);
      setDrawnCount((count) => count + 1);
      setDrawnAcres((total) => total + savedAcres);
      setRememberedCrop(savedCrop);
      setPendingDraw(null);
      toast({ title: "Block saved" });
      if (andContinue) beginBlockDrawing(block.code, savedCrop);
      else {
        setDrawingBlocks(false);
        setShapeMode("none");
      }
    } catch (error) {
      setPendingDraw((current) => (current ? { ...current, error: message(error as Error) } : current));
    } finally {
      drawSavingRef.current = false;
      setDrawSaving(false);
    }
  }

  function toggleOutline() {
    if (openingAddress) return;
    if (outlineOpen) {
      if (outlineJob === "location") {
        const boundary = currentLocationBoundary();
        if (boundary === false) return;
        if (shapeMode === "polygon") setShapeMode("none");
      }
      setOutlineOpen(false);
      return;
    }
    if (drawSavingRef.current) return;
    if (!confirmLeaveShape()) return;
    if (drawingBlocks || pendingDraw) stopBlockDrawing();
    setOutlineOpen(true);
  }

  const saveBlock = useMutation({
    mutationFn: async (next: BlockDraft) => {
      const path = next.id ? `/api/farming/blocks/${next.id}` : "/api/farming/blocks";
      const response = await apiRequest(next.id ? "PUT" : "POST", path, blockPayload(next));
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      queryClient.invalidateQueries({ queryKey: ["/api/farming/locations"] });
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block saved" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save the block", description: message(error), variant: "destructive" });
    },
  });

  const retire = useMutation({
    mutationFn: async (stamp: { id: string; updatedAt: string | null }) => {
      const response = await apiRequest("POST", `/api/farming/blocks/${stamp.id}/retire`, { updatedAt: stamp.updatedAt });
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      queryClient.invalidateQueries({ queryKey: ["/api/farming/locations"] });
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block retired" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not retire the block", description: message(error), variant: "destructive" });
    },
  });

  const restore = useMutation({
    mutationFn: async (stamp: { id: string; updatedAt: string | null }) => {
      const response = await apiRequest("POST", `/api/farming/blocks/${stamp.id}/restore`, { updatedAt: stamp.updatedAt });
      return response.json() as Promise<BlockRecord>;
    },
    onSuccess: (block) => {
      queryClient.setQueryData<BlockRecord[]>(["/api/farming/blocks"], (current) => putBlockInList(current, block));
      queryClient.invalidateQueries({ queryKey: ["/api/farming/locations"] });
      const next = toDraft(block);
      savedDraft.current = JSON.stringify(next);
      setDraft(next);
      toast({ title: "Block restored" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not restore the block", description: message(error), variant: "destructive" });
    },
  });

  const saveCenter = useMutation({
    mutationFn: async () => {
      if (!selectedLocation) throw new Error("Choose a location first.");
      const center = mapRef.current?.getView();
      if (!center) throw new Error("The map is not ready.");
      const response = await apiRequest("PUT", `/api/farming/locations/${selectedLocation.id}`, {
        updatedAt: selectedLocation.updatedAt,
        centerLat: center.lat,
        centerLng: center.lng,
        mapZoom: center.zoom,
      });
      return response.json() as Promise<LocationList>;
    },
    onSuccess: (saved) => {
      rememberLocations(saved);
      toast({ title: `Saved the view for ${selectedLocation?.name ?? "this location"}` });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save the view", description: message(error), variant: "destructive" });
    },
  });

  const saveOutline = useMutation({
    mutationFn: async (boundary: PolygonGeometry) => {
      if (!selectedLocation) throw new Error("Choose a location first.");
      const response = await apiRequest("PUT", `/api/farming/locations/${selectedLocation.id}`, {
        updatedAt: selectedLocation.updatedAt,
        boundary,
      });
      return response.json() as Promise<LocationList>;
    },
    onSuccess: (saved) => {
      rememberLocations(saved);
      setOutlineJob(null);
      setShapeMode("none");
      setLocationBoundary(null);
      const location = saved.locations.find((item) => item.id === selectedLocation?.id);
      if (location) applyFocus(focusFor(location, blocks, saved.locations, location.id), location.id);
      toast({ title: "Location outline saved" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not save the outline", description: message(error), variant: "destructive" });
    },
  });

  const addLocation = useMutation({
    mutationFn: async (boundary: PolygonGeometry) => {
      if (!placeDraft) throw new Error("Enter the location first.");
      const viewCenter = mapRef.current?.getView();
      const response = await apiRequest("POST", "/api/farming/locations", {
        name: placeDraft.name.trim(),
        address: placeDraft.address.trim() || null,
        town: placeDraft.town.trim() || null,
        state: placeDraft.state.trim() || null,
        zip: placeDraft.zip.trim() || null,
        postingLocation: placeDraft.postingLocation.trim() || null,
        notes: placeDraft.notes.trim() || null,
        boundary,
        centerLat: viewCenter?.lat ?? null,
        centerLng: viewCenter?.lng ?? null,
        mapZoom: viewCenter?.zoom ?? 16,
      });
      return response.json() as Promise<LocationList & { location: FarmLocation }>;
    },
    onSuccess: (saved) => {
      rememberLocations(saved);
      setPlaceDraft(null);
      setOutlineJob(null);
      setLocationBoundary(null);
      showPlace(saved.location.id, saved.locations);
      toast({ title: "Location added" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not add the location", description: message(error), variant: "destructive" });
    },
  });

  const replaceSample = useMutation({
    mutationFn: async (boundary: PolygonGeometry) => {
      if (!sample || !placeDraft) throw new Error("The sample farm is not open.");
      const viewCenter = mapRef.current?.getView();
      const response = await apiRequest("POST", `/api/farming/locations/${sample.id}/replace`, {
        updatedAt: sample.updatedAt,
        name: placeDraft.name.trim(),
        address: placeDraft.address.trim() || null,
        town: placeDraft.town.trim() || null,
        state: placeDraft.state.trim() || null,
        zip: placeDraft.zip.trim() || null,
        postingLocation: placeDraft.postingLocation.trim() || null,
        notes: placeDraft.notes.trim() || null,
        boundary,
        centerLat: viewCenter?.lat ?? null,
        centerLng: viewCenter?.lng ?? null,
        mapZoom: viewCenter?.zoom ?? 16,
        mode: placeDraft.mode,
        confirmPractice: placeDraft.confirmPractice,
      });
      return response.json() as Promise<LocationList & { location: FarmLocation }>;
    },
    onSuccess: (saved) => {
      rememberLocations(saved);
      queryClient.invalidateQueries({ queryKey: ["/api/farming/blocks"] });
      setPlaceDraft(null);
      setOutlineJob(null);
      setLocationBoundary(null);
      setDraft(null);
      showPlace(saved.location.id, saved.locations);
      toast({ title: "Sample farm replaced" });
    },
    onError: (error: Error) => {
      toast({ title: "The sample farm was not changed", description: message(error), variant: "destructive" });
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
      const location = locations.find((item) => item.id === next.locationId);
      if (!confirmFar(next.boundary, location)) return;
    }
    setShapeMode("none");
    setDraft(next);
    saveBlock.mutate(next);
  }

  const visible = blocks.filter((block) => {
    if (!showRetired && !block.active && block.id !== draft?.id) return false;
    if (place === "all") return true;
    if (place === "none") return !block.locationId;
    return block.locationId === place;
  });
  const activeBlocks = blocks.filter((block) => block.active);
  const farmAcres = activeBlocks.reduce((sum, block) => sum + Number(block.acres || 0), 0);
  const unplaced = blocks.filter((block) => !block.locationId);
  const shownBoundary = outlineJob ? locationBoundary : pendingDraw?.boundary ?? (drawingBlocks ? null : draft?.boundary ?? null);
  const canDrawBlocks = canWrite("blocks") && Boolean(selectedLocation?.active);
  const mapLocations = place === "all" ? locations : selectedLocation ? [selectedLocation] : [];
  const locationBlocks = selectedLocation ? blocks.filter((block) => block.locationId === selectedLocation.id && (showRetired || block.active)) : [];
  const practiceSprays = locationsQuery.data?.practiceSprayCount ?? 0;

  function placeFields(next: PlaceDraft, onChange: (value: PlaceDraft) => void) {
    return (
      <div className="grid gap-2">
        <Input placeholder="Name" value={next.name} onChange={(event) => onChange({ ...next, name: event.target.value })} />
        <Input placeholder="Address" value={next.address} onChange={(event) => onChange({ ...next, address: event.target.value })} />
        <div className="grid grid-cols-3 gap-2">
          <Input placeholder="Town" value={next.town} onChange={(event) => onChange({ ...next, town: event.target.value })} />
          <Input placeholder="State" maxLength={2} value={next.state} onChange={(event) => onChange({ ...next, state: event.target.value })} />
          <Input placeholder="ZIP" value={next.zip} onChange={(event) => onChange({ ...next, zip: event.target.value })} />
        </div>
        <Input placeholder="Posting location" value={next.postingLocation} onChange={(event) => onChange({ ...next, postingLocation: event.target.value })} />
        <Input placeholder="Notes" value={next.notes} onChange={(event) => onChange({ ...next, notes: event.target.value })} />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <Label>Location</Label>
        <Select value={place || undefined} onValueChange={choosePlace}>
          <SelectTrigger className="h-11 w-full max-w-md"><SelectValue placeholder="Choose a location" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All locations</SelectItem>
            <SelectItem value="none">Needs a location ({unplaced.length})</SelectItem>
            {locations.map((location) => (
              <SelectItem key={location.id} value={location.id}>
                {location.name}{location.active ? "" : " (retired)"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {selectedLocation
            ? `${selectedLocation.name}: ${selectedLocation.activeBlockCount} active blocks, ${selectedLocation.mappedAcres ?? "no"} mapped acres. Whole farm: ${activeBlocks.length} active blocks, ${farmAcres.toFixed(3)} acres.`
            : place === "all"
              ? `Whole farm: ${activeBlocks.length} active blocks, ${farmAcres.toFixed(3)} acres.`
              : "Choose a location to load its map. Then select that farm and its blocks."}
        </p>
      </div>

      {blocksQuery.isLoading || locationsQuery.isLoading ? (
        <Skeleton className="h-[560px] w-full" />
      ) : blocksQuery.error || locationsQuery.error ? (
        <p className="text-sm text-destructive">{message((blocksQuery.error || locationsQuery.error) as Error)}</p>
      ) : !place ? null : (
        <>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="min-h-11" variant={view === "map" ? "default" : "outline"} onClick={() => showView("map")}>Map</Button>
        <Button type="button" className="min-h-11" variant={view === "list" ? "default" : "outline"} onClick={() => showView("list")}>List</Button>
        <Button type="button" className="min-h-11" variant="outline" onClick={startNew} disabled={!canWrite("blocks") || openingAddress}>New block</Button>
        <div className="flex items-center gap-2">
          <Checkbox id="show-retired" checked={showRetired} onCheckedChange={(checked) => setShowRetired(checked === true)} />
          <Label htmlFor="show-retired">Show retired</Label>
        </div>
      </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="grid gap-3">
            {view === "map" && addressNote && !openingAddress && <p className="text-sm">{addressNote}</p>}
            {view === "map" && openedAt.current && (
              <>
                {(canWrite("blocks") || drawnCount > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {canDrawBlocks ? (
                    <Button
                      type="button"
                      className="h-12 min-h-11 bg-green-700 px-6 text-base font-semibold text-white hover:bg-green-800"
                      disabled={openingAddress || drawSaving || drawingBlocks || pendingDraw !== null}
                      onClick={startDrawBlocks}
                    >
                      Draw blocks
                    </Button>
                  ) : canWrite("blocks") ? (
                    <p className="text-sm font-medium">Choose a location to draw blocks</p>
                  ) : null}
                  {canDrawBlocks && selectedLocation?.boundary && !isStarterMap(selectedLocation) && (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={openingAddress || drawSaving || drawingBlocks || pendingDraw !== null}
                      onClick={openWholeLocationBlock}
                    >
                      Use the whole location
                    </Button>
                  )}
                  {drawnCount > 0 && (
                    <p className="text-sm font-medium">{drawnSummary(drawnCount, drawnAcres)}</p>
                  )}
                </div>
                )}
                <div className="relative">
                <BlockMap
                  ref={mapRef}
                  blocks={visible}
                  selectedId={outlineJob || drawingBlocks || pendingDraw ? null : draft?.id ?? null}
                  draftBoundary={shownBoundary}
                  draftLines={outlineJob || drawingBlocks || pendingDraw ? [] : draft?.rows ?? []}
                  center={openedAt.current}
                  locations={mapLocations}
                  selectedLocationId={farmPicked && selectedLocation ? selectedLocation.id : null}
                  onSelectLocation={(id) => { if (!openingAddress) selectFarm(id); }}
                  hiddenLocationId={outlineJob === "location" || fromAddress ? place : null}
                  preview={preview}
                  focus={focus}
                  outlineAcres={outlineJob ? FARM_OUTLINE_ACRES : 100}
                  shapeMode={openingAddress ? "none" : shapeMode}
                  blockDrawing={drawingBlocks && !openingAddress}
                  drawNonce={drawNonce}
                  draftLabel={pendingDraw?.code || draft?.code || null}
                  overlay={
                    drawingBlocks && !pendingDraw ? (
                      <DrawHint
                        onUndo={() => mapRef.current?.undoLastCorner()}
                        onStop={stopDrawingCorners}
                        onUseLocation={selectedLocation?.boundary && !isStarterMap(selectedLocation) ? fillWholeLocationDraw : undefined}
                      />
                    ) : pendingDraw ? (
                      <DrawBlockCard
                        draft={pendingDraw}
                        warning={drawWarning}
                        saving={drawSaving}
                        onChange={setPendingDraw}
                        onSaveNext={() => void saveDrawn(true)}
                        onSaveStop={() => void saveDrawn(false)}
                        onRedraw={redrawPending}
                        onDiscard={stopBlockDrawing}
                      />
                    ) : null
                  }
                  onSelect={(id) => { if (!openingAddress) selectBlock(id); }}
                  onPolygon={(value) => { if (!openingAddress) applyPolygon(value); }}
                  onLine={(value) => { if (!openingAddress) applyLine(value); }}
                />
                {openingAddress && (
                  <div className="absolute inset-0 z-[1200] grid place-items-center bg-background/75 px-6 text-center">
                    <p className="text-sm font-medium">Opening {selectedLocation?.name ?? "this location"} from its address.</p>
                  </div>
                )}
                </div>
                {canWrite("settings") && selectedLocation && (
                  <div className="grid gap-2">
                    <Button type="button" variant="outline" className="min-h-11 w-fit" onClick={toggleOutline} disabled={openingAddress}>Farm outline</Button>
                    {outlineOpen && (
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" className="min-h-11" disabled={saveCenter.isPending} onClick={() => saveCenter.mutate()}>
                          {saveCenter.isPending ? "Saving..." : "Use this view"}
                        </Button>
                        <Button type="button" variant="outline" className="min-h-11" onClick={() => { setOutlineJob("location"); setLocationBoundary(null); setShapeMode("polygon"); }}>Draw outline</Button>
                        <Button type="button" variant="outline" className="min-h-11" onClick={() => { setOutlineJob("location"); startSquare(); }}>Start with a square</Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          disabled={!locationBoundary && !selectedLocation.boundary}
                          onClick={() => {
                            const next = locationBoundary ?? selectedLocation.boundary;
                            if (!next) return;
                            setOutlineJob("location");
                            setLocationBoundary(next);
                            setShapeMode("edit");
                          }}
                        >
                          Drag corners
                        </Button>
                        <Button
                          type="button"
                          className="min-h-11"
                          disabled={!locationBoundary || outlineJob !== "location" || saveOutline.isPending}
                          onClick={() => {
                            const boundary = currentLocationBoundary();
                            if (boundary === false || !boundary || !confirmFar(boundary, selectedLocation)) return;
                            saveOutline.mutate(boundary);
                          }}
                        >
                          Save outline
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {canWrite("settings") && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => { setShowImport((current) => !current); setPreview([]); }}>Import outlines</Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => { setOutlineJob("new-location"); setPlaceDraft(emptyPlace()); setLocationBoundary(null); }}>Add another location</Button>
                    {sample && (
                      <Button type="button" variant="outline" className="min-h-11" onClick={() => { setOutlineJob("replace"); setPlaceDraft(emptyPlace()); setLocationBoundary(null); setShapeMode("none"); }}>Replace sample farm</Button>
                    )}
                  </div>
                )}
                {showImport && (
                  <OutlineImport
                    locations={locations}
                    canWriteBlocks={canWrite("blocks")}
                    canWriteSettings={canWrite("settings")}
                    onPreview={setPreview}
                    onPick={outlineJob ? (shape) => { setLocationBoundary(shape.boundary); setShowImport(false); setPreview([]); } : undefined}
                    onImported={() => setShowImport(false)}
                  />
                )}
                {outlineJob && placeDraft && (
                  <div className="grid gap-3 rounded-md border p-3">
                    <p className="text-sm font-medium">{outlineJob === "replace" ? "Replace sample farm" : "Add another location"}</p>
                    {placeFields(placeDraft, setPlaceDraft)}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" className="min-h-11" onClick={() => setShapeMode("polygon")}>Draw outline</Button>
                      <Button type="button" variant="outline" className="min-h-11" onClick={startSquare}>Start with a square</Button>
                      <Button type="button" variant="outline" className="min-h-11" disabled={!locationBoundary} onClick={() => setShapeMode("edit")}>Drag corners</Button>
                      {shapeMode === "edit" && <Button type="button" className="min-h-11" onClick={finishOutline}>Finish outline</Button>}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {locationBoundary ? "Outline ready." : "Draw the outline, import one, or start with a square and drag the corners."}
                      {outlineJob === "replace" && sample ? ` This sample farm has ${sample.blockCount} blocks.` : ""}
                    </p>
                    {outlineJob === "replace" && (
                      <div className="grid gap-2 text-sm">
                        <label className="flex items-center gap-2">
                          <input type="radio" checked={placeDraft.mode === "keep"} onChange={() => setPlaceDraft({ ...placeDraft, mode: "keep" })} />
                          Keep my blocks. This same location becomes the real farm.
                        </label>
                        <label className="flex items-center gap-2">
                          <input type="radio" checked={placeDraft.mode === "fresh"} onChange={() => setPlaceDraft({ ...placeDraft, mode: "fresh" })} />
                          Start fresh. Retire the sample farm and its blocks.
                        </label>
                        {practiceSprays > 0 && (
                          <label className="flex items-start gap-2">
                            <Checkbox checked={placeDraft.confirmPractice} onCheckedChange={(checked) => setPlaceDraft({ ...placeDraft, confirmPractice: checked === true })} />
                            <span>{practiceSprays} practice {practiceSprays === 1 ? "spray stays" : "sprays stay"} practice forever and never count. None of them was a real spray.</span>
                          </label>
                        )}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        disabled={addLocation.isPending || replaceSample.isPending || !locationBoundary}
                        onClick={() => {
                          const boundary = currentLocationBoundary();
                          if (boundary === false || !boundary) {
                            if (boundary !== false) toast({ title: "Draw an outline first", variant: "destructive" });
                            return;
                          }
                          const location = outlineJob === "replace" ? sample : undefined;
                          if (location && !confirmFar(boundary, location)) return;
                          if (outlineJob === "replace") replaceSample.mutate(boundary);
                          else addLocation.mutate(boundary);
                        }}
                      >
                        {outlineJob === "replace" ? "Replace sample farm" : "Save location"}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => { setOutlineJob(null); setPlaceDraft(null); setLocationBoundary(null); setShapeMode("none"); }}>Cancel</Button>
                    </div>
                  </div>
                )}
              </>
            )}
            {view === "list" && (
              <div className="grid gap-4">
                {[{ id: "none", name: "Needs a location" }, ...locations].map((location) => {
                  const rows = visible.filter((block) => location.id === "none" ? !block.locationId : block.locationId === location.id);
                  if (rows.length === 0 && location.id === "none") return null;
                  if (place !== "all" && place !== location.id) return null;
                  return (
                    <div key={location.id} className="grid gap-2">
                      <h3 className="text-sm font-medium">{location.name}</h3>
                      {rows.length === 0 && <p className="text-sm text-muted-foreground">No blocks.</p>}
                      {rows.map((block) => (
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
                          {(todayLines.get(block.id) ?? []).slice(0, 3).map((line, index) => (
                            <span key={`${block.id}-${index}`} className={`block text-sm ${line.tone === "red" ? "text-red-700" : line.tone === "orange" ? "text-orange-700" : line.tone === "blue" ? "text-sky-800" : line.tone === "green" ? "text-green-800" : "text-muted-foreground"}`}>{line.text}</span>
                          ))}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="rounded-md border p-4">
            {draft ? (
              <BlockForm
                draft={draft}
                canWrite={canWrite("blocks")}
                allowDrawing={view === "map" && !outlineJob}
                shapeMode={outlineJob ? "none" : shapeMode}
                mappedAcres={outline?.ok ? outline.mappedAcres.toFixed(3) : null}
                outlineError={outline && !outline.ok ? outline.message : null}
                outlineWarning={outlineWarning}
                locations={locations}
                saving={saveBlock.isPending || retire.isPending || restore.isPending}
                onChange={setDraft}
                onShapeMode={setShapeMode}
                onDrawLine={(rowLabel) => {
                  lineTarget.current = rowLabel;
                  setShapeMode("line");
                }}
                onFinishOutline={finishOutline}
                onUseLocation={draft && !draft.id && locations.some((item) => item.id === draft.locationId && item.boundary && !isStarterMap(item)) ? applyWholeLocationToDraft : undefined}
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
                  ? selectedLocation && farmPicked
                    ? `${selectedLocation.name} is selected. ${locationBlocks.length} ${locationBlocks.length === 1 ? "block" : "blocks"}. Click a block to open it.`
                    : place === "none"
                      ? "These blocks need a location. Click a block to open it."
                      : addressNote || "Click a farm outline or a block. A location with no saved map opens from its address."
                  : "Choose a block, or start a new one. The list can enter everything except the drawing."}
              </p>
            )}
          </div>
        </div>
        </>
      )}
    </div>
  );
}
