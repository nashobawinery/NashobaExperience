import { Fragment, forwardRef, isValidElement, useEffect, useImperativeHandle, useMemo, useRef, type MutableRefObject, type ReactNode } from "react";
import { MapContainer, Polygon, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import {
  inspectPolygon,
  lineFromGeoJson,
  polygonFromGeoJson,
  type LineGeometry,
  type PolygonCheck,
  type PolygonGeometry,
} from "@shared/farm-block-geometry";
import type { ShapeMode } from "./BlockForm";
import { DrawBlockCard } from "./DrawBlocks";

/** Swap this URL when a newer MassGIS ortho is published. */
export const MASSGIS_ORTHO_TILES =
  "https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services/orthos2023/MapServer/tile/{z}/{y}/{x}";

export const BOLTON_MASSACHUSETTS: [number, number] = [42.433, -71.607];

type MapRow = { rowLabel: string; line: LineGeometry | null };

export type MapBlock = {
  id: string;
  code: string;
  active: boolean;
  boundary: PolygonGeometry | null;
  rows: MapRow[];
};

export type MapLocation = {
  id: string;
  name: string;
  boundary: PolygonGeometry | null;
};

export type MapFocus =
  | { lat: number; lng: number; zoom: number }
  | { points: [number, number][] };

export type BlockMapHandle = {
  getCenter: () => { lat: number; lng: number } | null;
  getView: () => { lat: number; lng: number; zoom: number } | null;
  readEditedOutline: () => PolygonCheck | null;
  undoLastCorner: () => void;
  hasUnfinishedCorners: () => boolean;
};

type CornerDraw = {
  _enabled?: boolean;
  _markers?: unknown[];
  _removeLastVertex?: () => void;
};

function polygonDrawer(map: L.Map): CornerDraw | null {
  const draw = map.pm?.Draw as { Polygon?: CornerDraw } | undefined;
  return draw?.Polygon ?? null;
}

function polygonDrawOptions(blockDrawing: boolean) {
  return {
    allowSelfIntersection: false,
    snappable: true,
    snapDistance: 25,
    tooltips: !blockDrawing,
    continueDrawing: false,
    pathOptions: { color: "#166534", fillColor: "#166534", fillOpacity: 0.35 },
  };
}

function positionsForPolygon(polygon: PolygonGeometry): [number, number][][] {
  return polygon.coordinates.map((ring) => {
    const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;
    return open.map(([lng, lat]) => [lat, lng]);
  });
}

function positionsForLine(line: LineGeometry): [number, number][] {
  return line.coordinates.map(([lng, lat]) => [lat, lng]);
}

function DrawSession({
  mode,
  blockDrawing,
  drawNonce,
  onPolygon,
  onLine,
}: {
  mode: ShapeMode;
  blockDrawing: boolean;
  drawNonce: number;
  onPolygon: (value: unknown) => void;
  onLine: (value: unknown) => void;
}) {
  const map = useMap();
  const handlers = useRef({ onPolygon, onLine });
  handlers.current = { onPolygon, onLine };

  useEffect(() => {
    const onCreate = (event: L.LeafletEvent & { shape?: string; layer: L.Layer }) => {
      const geoJson = event.layer.toGeoJSON();
      map.removeLayer(event.layer);
      if (event.shape === "Line") handlers.current.onLine(lineFromGeoJson(geoJson));
      else handlers.current.onPolygon(polygonFromGeoJson(geoJson));
    };
    map.on("pm:create", onCreate);
    return () => {
      map.off("pm:create", onCreate);
      map.pm.disableDraw();
    };
  }, [map]);

  useEffect(() => {
    map.pm.disableDraw();
    if (mode === "polygon") {
      map.pm.enableDraw("Polygon", polygonDrawOptions(blockDrawing));
    } else if (mode === "line") {
      map.pm.enableDraw("Line", {
        snappable: true,
        pathOptions: { color: "#1d4ed8", weight: 3 },
      });
    }
  }, [map, mode, blockDrawing, drawNonce]);

  return null;
}

function FitOpenShape({
  polygon,
  open,
  focusKey,
}: {
  polygon: PolygonGeometry | null;
  open: boolean;
  focusKey: string;
}) {
  const map = useMap();
  const key = polygon ? JSON.stringify(polygon.coordinates) : "";
  const openRef = useRef(open);
  const focusKeyRef = useRef(focusKey);
  const savedView = useRef<{ lat: number; lng: number; zoom: number } | null>(null);
  const fittedView = useRef<{ lat: number; lng: number; zoom: number } | null>(null);
  const focusWhenOpened = useRef(focusKey);
  const userMoved = useRef(false);
  const fitting = useRef(false);
  openRef.current = open;
  focusKeyRef.current = focusKey;

  useEffect(() => {
    if (!open || !polygon) return;
    const ring = positionsForPolygon(polygon)[0];
    if (!ring?.length) return;
    const fit = () => {
      if (userMoved.current) return;
      if (!savedView.current) {
        const center = map.getCenter();
        savedView.current = { lat: center.lat, lng: center.lng, zoom: map.getZoom() };
        focusWhenOpened.current = focusKeyRef.current;
      }
      const mapBox = map.getContainer().getBoundingClientRect();
      const card = map.getContainer().parentElement?.querySelector("[data-draw-save-card]");
      const cardBox = card?.getBoundingClientRect();
      let padRight = 20;
      let padBottom = 20;
      if (cardBox && mapBox.width > 0 && mapBox.height > 0) {
        const onRight = cardBox.left > mapBox.left + mapBox.width * 0.45;
        if (onRight) padRight = Math.max(20, Math.ceil(mapBox.right - cardBox.left) + 16);
        else padBottom = Math.max(20, Math.ceil(mapBox.bottom - cardBox.top) + 16);
      } else if (window.matchMedia("(min-width: 768px)").matches) {
        padRight = 364;
      } else {
        padBottom = Math.round(map.getSize().y / 2);
      }
      fitting.current = true;
      map.fitBounds(L.latLngBounds(ring), {
        paddingTopLeft: [20, 20],
        paddingBottomRight: [padRight, padBottom],
        maxZoom: 20,
        animate: false,
      });
      const center = map.getCenter();
      fittedView.current = { lat: center.lat, lng: center.lng, zoom: map.getZoom() };
      fitting.current = false;
    };
    const onMove = () => {
      const fitted = fittedView.current;
      if (fitting.current || !fitted) return;
      const center = map.getCenter();
      const moved = Math.abs(map.getZoom() - fitted.zoom) > 1e-6
        || Math.abs(center.lat - fitted.lat) > 1e-7
        || Math.abs(center.lng - fitted.lng) > 1e-7;
      if (moved) userMoved.current = true;
    };
    map.on("moveend", onMove);
    map.on("zoomend", onMove);
    const timer = window.setTimeout(fit, 0);
    window.addEventListener("resize", fit);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", fit);
      map.off("moveend", onMove);
      map.off("zoomend", onMove);
      const closing = !openRef.current;
      const view = savedView.current;
      if (closing && view && !userMoved.current && focusKeyRef.current === focusWhenOpened.current) {
        map.setView([view.lat, view.lng], view.zoom, { animate: false });
      }
      if (closing) {
        savedView.current = null;
        fittedView.current = null;
        userMoved.current = false;
      }
    };
  }, [map, key, open]);
  return null;
}

function FocusMap({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  const key = JSON.stringify(focus);
  useEffect(() => {
    if (!focus) return;
    const frame = () => {
      map.invalidateSize();
      if ("points" in focus) {
        if (focus.points.length === 0) return;
        if (focus.points.length === 1) {
          map.setView(focus.points[0], 18, { animate: false });
          return;
        }
        map.fitBounds(focus.points, { padding: [16, 16], maxZoom: 20, animate: false });
        return;
      }
      map.setView([focus.lat, focus.lng], focus.zoom, { animate: false });
    };
    const timer = window.setTimeout(frame, 60);
    return () => window.clearTimeout(timer);
  }, [map, key]);
  return null;
}

function RememberMap({ mapRef }: { mapRef: MutableRefObject<L.Map | null> }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    const timer = window.setTimeout(() => map.invalidateSize(), 50);
    return () => {
      window.clearTimeout(timer);
      mapRef.current = null;
    };
  }, [map, mapRef]);
  return null;
}

const BlockMap = forwardRef<BlockMapHandle, {
  blocks: MapBlock[];
  selectedId: string | null;
  draftBoundary: PolygonGeometry | null;
  draftLines: MapRow[];
  center: [number, number];
  locations: MapLocation[];
  selectedLocationId: string | null;
  onSelectLocation: (id: string) => void;
  hiddenLocationId: string | null;
  preview: PolygonGeometry[];
  focus: MapFocus | null;
  outlineAcres: number;
  shapeMode: ShapeMode;
  blockDrawing: boolean;
  drawNonce: number;
  draftLabel: string | null;
  overlay: ReactNode;
  onSelect: (id: string) => void;
  onPolygon: (value: unknown) => void;
  onLine: (value: unknown) => void;
}>(function BlockMap({
  blocks,
  selectedId,
  draftBoundary,
  draftLines,
  center,
  locations,
  selectedLocationId,
  onSelectLocation,
  hiddenLocationId,
  preview,
  focus,
  outlineAcres,
  shapeMode,
  blockDrawing,
  drawNonce,
  draftLabel,
  overlay,
  onSelect,
  onPolygon,
  onLine,
}, ref) {
  const mapRef = useRef<L.Map | null>(null);
  const editingLayer = useRef<L.Polygon | null>(null);

  useImperativeHandle(ref, () => ({
    getCenter() {
      const current = mapRef.current?.getCenter();
      return current ? { lat: current.lat, lng: current.lng } : null;
    },
    getView() {
      const map = mapRef.current;
      if (!map) return null;
      const current = map.getCenter();
      return { lat: current.lat, lng: current.lng, zoom: Math.round(map.getZoom()) };
    },
    readEditedOutline() {
      const layer = editingLayer.current;
      if (!layer || shapeMode !== "edit") return null;
      return inspectPolygon(polygonFromGeoJson(layer.toGeoJSON()), outlineAcres);
    },
    undoLastCorner() {
      const map = mapRef.current;
      if (!map) return;
      const draw = polygonDrawer(map);
      const count = draw?._markers?.length ?? 0;
      if (!draw?._removeLastVertex || count === 0) return;
      draw._removeLastVertex();
      if (count <= 1) map.pm.enableDraw("Polygon", polygonDrawOptions(true));
    },
    hasUnfinishedCorners() {
      const map = mapRef.current;
      if (!map) return false;
      const draw = polygonDrawer(map);
      return Boolean(draw?._enabled && (draw._markers?.length ?? 0) > 0);
    },
  }), [shapeMode, outlineAcres]);

  const selectedPositions = useMemo(
    () => (draftBoundary ? positionsForPolygon(draftBoundary) : null),
    [draftBoundary],
  );
  const selectedBlock = blocks.find((block) => block.id === selectedId);

  useEffect(() => {
    const layer = editingLayer.current;
    if (!layer) return;
    if (shapeMode === "edit") layer.pm.enable({ allowSelfIntersection: false });
    return () => {
      try {
        layer.pm.disable();
      } catch {
        // The outline layer may already have been removed.
      }
    };
  }, [shapeMode, selectedPositions]);

  return (
    <div className={`relative h-[560px] overflow-hidden rounded-md border ${shapeMode !== "none" ? "farm-draw-touch" : ""}`}>
      <style>{`
        .farm-block-label {
          background: rgba(0, 0, 0, 0.55);
          border: 0;
          border-radius: 4px;
          box-shadow: none;
          color: white;
          font-weight: 600;
          padding: 1px 6px;
        }
        .farm-block-label::before { display: none; }
        .farm-draw-touch .marker-icon {
          width: 36px !important;
          height: 36px !important;
          margin: -18px 0 0 -18px !important;
        }
      `}</style>
      <MapContainer center={center} zoom={16} maxZoom={22} className="h-full w-full" scrollWheelZoom>
        <TileLayer
          url={MASSGIS_ORTHO_TILES}
          attribution="MassGIS"
          maxNativeZoom={20}
          maxZoom={22}
        />
        <RememberMap mapRef={mapRef} />
        <FocusMap focus={focus} />
        <FitOpenShape
          polygon={draftBoundary}
          open={isValidElement(overlay) && overlay.type === DrawBlockCard}
          focusKey={JSON.stringify(focus)}
        />
        <DrawSession mode={shapeMode} blockDrawing={blockDrawing} drawNonce={drawNonce} onPolygon={onPolygon} onLine={onLine} />
        {locations.map((location) => {
          if (!location.boundary || location.id === hiddenLocationId) return null;
          return (
            <Polygon
              key={`location-${location.id}`}
              positions={positionsForPolygon(location.boundary)}
              pathOptions={{
                color: "#92400e",
                weight: location.id === selectedLocationId ? 4 : 2,
                dashArray: "6 6",
                fillColor: "#92400e",
                fillOpacity: location.id === selectedLocationId ? 0.14 : 0.04,
              }}
              eventHandlers={{ click: () => { if (shapeMode === "none") onSelectLocation(location.id); } }}
            >
              <Tooltip direction="center">{location.name}</Tooltip>
            </Polygon>
          );
        })}
        {preview.map((polygon, index) => (
          <Polygon
            key={`preview-${index}`}
            positions={positionsForPolygon(polygon)}
            pathOptions={{ color: "#b45309", weight: 2, fillColor: "#f59e0b", fillOpacity: 0.2 }}
          />
        ))}
        {blocks.map((block) => {
          if (block.id === selectedId) return null;
          const positions = block.boundary ? positionsForPolygon(block.boundary) : null;
          return (
            <Fragment key={block.id}>
              {positions && (
                <Polygon
                  positions={positions}
                  pathOptions={{
                    color: block.active ? "#166534" : "#6b7280",
                    fillColor: block.active ? "#166534" : "#6b7280",
                    fillOpacity: 0.35,
                    weight: 2,
                  }}
                  eventHandlers={{ click: () => { if (shapeMode === "none") onSelect(block.id); } }}
                >
                  <Tooltip permanent direction="center" className="farm-block-label">{block.code}</Tooltip>
                </Polygon>
              )}
              {block.rows.map((row) => row.line && (
                <Polyline key={`${block.id}-${row.rowLabel}`} positions={positionsForLine(row.line)} pathOptions={{ color: "#1d4ed8", weight: 3 }} />
              ))}
            </Fragment>
          );
        })}
        {draftLines.map((row) => row.line && (
          <Polyline key={`draft-${row.rowLabel}`} positions={positionsForLine(row.line)} pathOptions={{ color: "#1d4ed8", weight: 3 }} />
        ))}
        {selectedPositions && (
          <Polygon
            positions={selectedPositions}
            pathOptions={{
              color: "#1d4ed8",
              fillColor: selectedBlock ? (selectedBlock.active ? "#166534" : "#6b7280") : "#1d4ed8",
              fillOpacity: 0.25,
              weight: 3,
            }}
            ref={(layer) => { editingLayer.current = layer; }}
          >
            <Tooltip permanent direction="center" className="farm-block-label">{selectedBlock?.code ?? draftLabel ?? "New"}</Tooltip>
          </Polygon>
        )}
      </MapContainer>
      {overlay ? <div className="pointer-events-none absolute inset-0 z-[1100]">{overlay}</div> : null}
    </div>
  );
});

export default BlockMap;
