import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { squareOutline, type PolygonGeometry } from "@shared/farm-block-geometry";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type FarmLocation = {
  id: string;
  name: string;
  address: string | null;
  town: string | null;
  state: string | null;
  zip: string | null;
  centerLat: string | null;
  centerLng: string | null;
  mapZoom: number | null;
  postingLocation: string | null;
  boundary: PolygonGeometry | null;
  mappedAcres: string | null;
  isSample: boolean;
  isBase: boolean;
  active: boolean;
  notes: string | null;
  updatedAt: string;
  blockCount: number;
  activeBlockCount: number;
  activeBlockAcres: string;
};

export type LocationList = {
  locations: FarmLocation[];
  practiceSprayCount: number;
};

type LocationDraft = {
  id: string | null;
  name: string;
  address: string;
  town: string;
  state: string;
  zip: string;
  postingLocation: string;
  notes: string;
  updatedAt: string | null;
  startSquare: boolean;
};

function blank(value: string | null | undefined): string {
  return value ?? "";
}

function message(error: Error): string {
  return error.message.replace(/^\d+:\s*/, "");
}

function emptyDraft(): LocationDraft {
  return {
    id: null,
    name: "",
    address: "",
    town: "",
    state: "",
    zip: "",
    postingLocation: "",
    notes: "",
    updatedAt: null,
    startSquare: true,
  };
}

function fromLocation(location: FarmLocation): LocationDraft {
  return {
    id: location.id,
    name: location.name,
    address: blank(location.address),
    town: blank(location.town),
    state: blank(location.state),
    zip: blank(location.zip),
    postingLocation: blank(location.postingLocation),
    notes: blank(location.notes),
    updatedAt: location.updatedAt,
    startSquare: false,
  };
}

function payload(draft: LocationDraft) {
  const text = {
    name: draft.name.trim(),
    address: draft.address.trim() || null,
    town: draft.town.trim() || null,
    state: draft.state.trim() || null,
    zip: draft.zip.trim() || null,
    postingLocation: draft.postingLocation.trim() || null,
    notes: draft.notes.trim() || null,
    updatedAt: draft.updatedAt,
  };
  if (draft.id || !draft.startSquare) return text;
  return {
    ...text,
    boundary: squareOutline(42.433, -71.607, 40),
    centerLat: 42.433,
    centerLng: -71.607,
    mapZoom: 16,
  };
}

export default function FarmLocations({
  canWrite,
  onError,
  onSaved,
}: {
  canWrite: boolean;
  onError: (title: string, error: Error) => void;
  onSaved: (title: string) => void;
}) {
  const locationsQuery = useQuery<LocationList>({ queryKey: ["/api/farming/locations"] });
  const [draft, setDraft] = useState<LocationDraft | null>(null);

  useEffect(() => {
    if (!draft?.id || !locationsQuery.data) return;
    const location = locationsQuery.data.locations.find((item) => item.id === draft.id);
    if (location && location.updatedAt !== draft.updatedAt) setDraft(fromLocation(location));
  }, [locationsQuery.data, draft?.id, draft?.updatedAt]);

  function remember(list: LocationList) {
    queryClient.setQueryData(["/api/farming/locations"], { locations: list.locations, practiceSprayCount: list.practiceSprayCount });
  }

  const save = useMutation({
    mutationFn: async (next: LocationDraft) => {
      const path = next.id ? `/api/farming/locations/${next.id}` : "/api/farming/locations";
      const response = await apiRequest(next.id ? "PUT" : "POST", path, payload(next));
      return response.json() as Promise<LocationList & { location: FarmLocation }>;
    },
    onSuccess: (saved) => {
      remember(saved);
      setDraft(fromLocation(saved.location));
      onSaved("Location saved");
    },
    onError: (error: Error) => onError("Could not save the location", error),
  });

  const retire = useMutation({
    mutationFn: async (next: LocationDraft) => {
      const response = await apiRequest("POST", `/api/farming/locations/${next.id}/retire`, { updatedAt: next.updatedAt });
      return response.json() as Promise<LocationList & { location: FarmLocation }>;
    },
    onSuccess: (saved) => {
      remember(saved);
      setDraft(fromLocation(saved.location));
      onSaved("Location retired");
    },
    onError: (error: Error) => onError("Could not retire the location", error),
  });

  const makeBase = useMutation({
    mutationFn: async (next: LocationDraft) => {
      const response = await apiRequest("POST", `/api/farming/locations/${next.id}/make-base`, { updatedAt: next.updatedAt });
      return response.json() as Promise<LocationList & { location: FarmLocation }>;
    },
    onSuccess: (saved) => {
      remember(saved);
      setDraft(fromLocation(saved.location));
      onSaved("Main farm updated");
    },
    onError: (error: Error) => onError("Could not change the main farm", error),
  });

  const locations = locationsQuery.data?.locations ?? [];
  const selected = draft?.id ? locations.find((location) => location.id === draft.id) : null;
  const busy = save.isPending || retire.isPending || makeBase.isPending;

  return (
    <div className="grid gap-4">
      {locationsQuery.error && <p className="text-sm text-destructive">{message(locationsQuery.error as Error)}</p>}
      <div className="grid gap-2">
        {locations.map((location) => (
          <button
            key={location.id}
            type="button"
            className={`rounded-md border px-3 py-2 text-left ${draft?.id === location.id ? "border-primary" : ""}`}
            onClick={() => setDraft(fromLocation(location))}
          >
            <span className="font-medium">{location.name}</span>
            {location.isBase ? " · main farm" : ""}
            {location.isSample ? " · sample" : ""}
            {location.active ? "" : " · retired"}
            <span className="block text-sm text-muted-foreground">
              {location.mappedAcres ? `${location.mappedAcres} mapped acres` : "No outline yet"}
              {` · ${location.activeBlockCount} active blocks · ${location.activeBlockAcres} block acres`}
            </span>
          </button>
        ))}
      </div>
      {canWrite && (
        <Button type="button" variant="outline" onClick={() => setDraft(emptyDraft())}>Add another location</Button>
      )}
      {draft && (
        <form
          className="grid max-w-xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (canWrite) save.mutate(draft);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="location-name">Name</Label>
            <Input id="location-name" value={draft.name} disabled={!canWrite || busy} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="location-address">Address</Label>
            <Input id="location-address" value={draft.address} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, address: event.target.value })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="location-town">Town</Label>
              <Input id="location-town" value={draft.town} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, town: event.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="location-state">State</Label>
              <Input id="location-state" value={draft.state} maxLength={2} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, state: event.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="location-zip">ZIP</Label>
              <Input id="location-zip" value={draft.zip} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, zip: event.target.value })} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="location-posting">Safety sheet posting location</Label>
            <Input id="location-posting" value={draft.postingLocation} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, postingLocation: event.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="location-notes">Notes</Label>
            <Textarea id="location-notes" value={draft.notes} disabled={!canWrite || busy} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
          </div>
          {!draft.id && (
            <p className="text-sm text-muted-foreground">
              This starts as a square near Bolton. On the Map tab you can draw the outline, drag its corners, or import it from Google Earth.
            </p>
          )}
          {selected?.isBase && (
            <p className="text-sm text-muted-foreground">
              This is the main farm. It cannot be retired or deleted. Replace it from the Map tab.
            </p>
          )}
          {selected && !selected.isBase && !selected.isSample && selected.active && (
            <p className="text-sm text-muted-foreground">
              Make this the main farm to switch it with the current one. The old main farm stays, with its blocks and records.
            </p>
          )}
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>{busy ? "Saving..." : draft.id ? "Save location" : "Add location"}</Button>
              {selected?.active && !selected.isBase && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Retire ${selected.name}? The record stays.`)) return;
                    retire.mutate(draft);
                  }}
                >
                  Retire location
                </Button>
              )}
              {selected?.active && !selected.isBase && !selected.isSample && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Make ${selected.name} the main farm?`)) return;
                    makeBase.mutate(draft);
                  }}
                >
                  Make this the main farm
                </Button>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
