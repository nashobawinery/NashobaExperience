import { Fragment, forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type MutableRefObject } from "react";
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

export type BlockMapHandle = {
  getCenter: () => { lat: number; lng: number } | null;
  readEditedOutline: () => PolygonCheck | null;
};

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
  onPolygon,
  onLine,
}: {
  mode: ShapeMode;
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
      map.pm.enableDraw("Polygon", {
        allowSelfIntersection: false,
        snappable: true,
        pathOptions: { color: "#166534", fillColor: "#166534", fillOpacity: 0.35 },
      });
    } else if (mode === "line") {
      map.pm.enableDraw("Line", {
        snappable: true,
        pathOptions: { color: "#1d4ed8", weight: 3 },
      });
    }
  }, [map, mode]);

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
  shapeMode: ShapeMode;
  onSelect: (id: string) => void;
  onPolygon: (value: unknown) => void;
  onLine: (value: unknown) => void;
}>(function BlockMap({
  blocks,
  selectedId,
  draftBoundary,
  draftLines,
  center,
  shapeMode,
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
    readEditedOutline() {
      const layer = editingLayer.current;
      if (!layer || shapeMode !== "edit") return null;
      return inspectPolygon(polygonFromGeoJson(layer.toGeoJSON()));
    },
  }), [shapeMode]);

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
    <div className="relative h-[560px] overflow-hidden rounded-md border">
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
      `}</style>
      <MapContainer center={center} zoom={16} maxZoom={22} className="h-full w-full" scrollWheelZoom>
        <TileLayer
          url={MASSGIS_ORTHO_TILES}
          attribution="MassGIS"
          maxNativeZoom={20}
          maxZoom={22}
        />
        <RememberMap mapRef={mapRef} />
        <DrawSession mode={shapeMode} onPolygon={onPolygon} onLine={onLine} />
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
              fillColor: selectedBlock && !selectedBlock.active ? "#6b7280" : "#166534",
              fillOpacity: 0.25,
              weight: 3,
            }}
            ref={(layer) => { editingLayer.current = layer; }}
          >
            <Tooltip permanent direction="center" className="farm-block-label">{selectedBlock?.code ?? "New"}</Tooltip>
          </Polygon>
        )}
      </MapContainer>
    </div>
  );
});

export default BlockMap;
