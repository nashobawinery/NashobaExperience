import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sprout } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import FarmBlocks from "./FarmBlocks";

type FarmSettings = {
  id: string;
  establishmentName: string;
  postingLocation: string | null;
  insurerName: string | null;
  insuranceAmount: string | null;
  mapCenterLat: string | null;
  mapCenterLng: string | null;
  updatedAt: string;
};

const laterTabs = [
  { id: "today", label: "Today" },
  { id: "sprays", label: "Sprays" },
  { id: "products", label: "Products" },
  { id: "compliance", label: "Compliance" },
] as const;

function blank(value: string | null | undefined): string {
  return value ?? "";
}

export default function FarmingDashboard() {
  const { toast } = useToast();
  const { user, rbac, canEdit } = useAuth();
  const canSave =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "settings");

  const settingsQuery = useQuery<FarmSettings>({
    queryKey: ["/api/farming/settings"],
  });

  const [establishmentName, setEstablishmentName] = useState("");
  const [postingLocation, setPostingLocation] = useState("");
  const [insurerName, setInsurerName] = useState("");
  const [insuranceAmount, setInsuranceAmount] = useState("");
  const [mapCenterLat, setMapCenterLat] = useState("");
  const [mapCenterLng, setMapCenterLng] = useState("");

  useEffect(() => {
    const row = settingsQuery.data;
    if (!row) return;
    setEstablishmentName(row.establishmentName);
    setPostingLocation(blank(row.postingLocation));
    setInsurerName(blank(row.insurerName));
    setInsuranceAmount(blank(row.insuranceAmount));
    setMapCenterLat(blank(row.mapCenterLat));
    setMapCenterLng(blank(row.mapCenterLng));
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/farming/settings", {
        establishmentName,
        postingLocation: postingLocation.trim() || null,
        insurerName: insurerName.trim() || null,
        insuranceAmount: insuranceAmount.trim() || null,
        mapCenterLat: mapCenterLat.trim() || null,
        mapCenterLng: mapCenterLng.trim() || null,
      });
      return res.json() as Promise<FarmSettings>;
    },
    onSuccess: (row) => {
      queryClient.setQueryData(["/api/farming/settings"], row);
      toast({ title: "Settings saved" });
    },
    onError: (error: Error) => {
      toast({
        title: "Could not save settings",
        description: error.message.replace(/^\d+:\s*/, ""),
        variant: "destructive",
      });
    },
  });

  return (
    <div className="min-h-screen bg-background" data-testid="farming-dashboard">
      <header className="border-b">
        <div className="container flex h-16 items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-700 text-white">
              <Sprout className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">Farming Operations</h1>
              <p className="text-sm text-muted-foreground">Nashoba Experience</p>
            </div>
          </div>
          <Link href="/admin" className={cn(buttonVariants({ variant: "outline" }))}>Admin Hub</Link>
        </div>
      </header>

      <main className="container py-6">
        <Tabs defaultValue="today">
          <TabsList className="flex h-auto flex-wrap justify-start">
            <TabsTrigger value="today">Today</TabsTrigger>
            <TabsTrigger value="map">Map</TabsTrigger>
            {laterTabs.filter((tab) => tab.id !== "today").map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>{tab.label}</TabsTrigger>
            ))}
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="map">
            <FarmBlocks />
          </TabsContent>

          {laterTabs.map((tab) => (
            <TabsContent key={tab.id} value={tab.id}>
              <Card>
                <CardHeader>
                  <CardTitle>{tab.label}</CardTitle>
                  <CardDescription>This tab is not built yet.</CardDescription>
                </CardHeader>
              </Card>
            </TabsContent>
          ))}

          <TabsContent value="settings">
            <Card>
              <CardHeader>
                <CardTitle>Settings</CardTitle>
                <CardDescription>
                  Establishment, where the safety sheet is posted, and the insurance copied onto each spray.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {settingsQuery.isLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-2/3" />
                  </div>
                ) : settingsQuery.error ? (
                  <p className="text-sm text-destructive">{(settingsQuery.error as Error).message}</p>
                ) : (
                  <form
                    className="grid max-w-xl gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (canSave) save.mutate();
                    }}
                  >
                    <div className="grid gap-2">
                      <Label htmlFor="establishment-name">Establishment name</Label>
                      <Input
                        id="establishment-name"
                        value={establishmentName}
                        onChange={(event) => setEstablishmentName(event.target.value)}
                        disabled={!canSave || save.isPending}
                        required
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="posting-location">Safety sheet posting location</Label>
                      <Input
                        id="posting-location"
                        value={postingLocation}
                        onChange={(event) => setPostingLocation(event.target.value)}
                        disabled={!canSave || save.isPending}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="insurer-name">Insurer</Label>
                      <Input
                        id="insurer-name"
                        value={insurerName}
                        onChange={(event) => setInsurerName(event.target.value)}
                        disabled={!canSave || save.isPending}
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="insurance-amount">Insurance amount</Label>
                      <Input
                        id="insurance-amount"
                        inputMode="decimal"
                        value={insuranceAmount}
                        onChange={(event) => setInsuranceAmount(event.target.value)}
                        disabled={!canSave || save.isPending}
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="grid gap-2">
                        <Label htmlFor="map-lat">Map center latitude</Label>
                        <Input
                          id="map-lat"
                          inputMode="decimal"
                          value={mapCenterLat}
                          onChange={(event) => setMapCenterLat(event.target.value)}
                          disabled={!canSave || save.isPending}
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="map-lng">Map center longitude</Label>
                        <Input
                          id="map-lng"
                          inputMode="decimal"
                          value={mapCenterLng}
                          onChange={(event) => setMapCenterLng(event.target.value)}
                          disabled={!canSave || save.isPending}
                        />
                      </div>
                    </div>
                    {settingsQuery.data?.updatedAt && (
                      <p className="text-sm text-muted-foreground">
                        Last saved {new Date(settingsQuery.data.updatedAt).toLocaleString()}
                      </p>
                    )}
                    {canSave ? (
                      <Button type="submit" disabled={save.isPending}>
                        {save.isPending ? "Saving..." : "Save settings"}
                      </Button>
                    ) : (
                      <p className="text-sm text-muted-foreground">You can view these settings. Saving needs edit access.</p>
                    )}
                  </form>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
