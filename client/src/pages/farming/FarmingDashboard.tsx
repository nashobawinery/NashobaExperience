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
import { FarmingChangeRequest } from "@/components/EnhancementLauncher";
import FarmBlocks from "./FarmBlocks";
import FarmCatalog from "./FarmCatalog";
import FarmCompliance from "./FarmCompliance";
import FarmCrew from "./FarmCrew";
import FarmLocations from "./FarmLocations";
import FarmReferences from "./FarmReferences";
import FarmOurProducts from "./FarmOurProducts";
import FarmSprays from "./FarmSprays";
import FarmToday from "./FarmToday";
import Scouting from "./Scouting";

type FarmSettings = {
  id: string;
  establishmentName: string;
  insurerName: string | null;
  insuranceAmount: string | null;
  updatedAt: string;
};

type LocationList = {
  locations: { isBase: boolean; isSample: boolean; active: boolean }[];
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

function tabFromAddress(): string {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("tab");
  const known = new Set(["today", "map", "scouting", "sprays", "products", "compliance", "settings"]);
  if (requested && known.has(requested)) return requested;
  if (["fruit", "problem", "type", "group", "q"].some((key) => params.get(key))) return "products";
  if (window.location.pathname.endsWith("/field")) return "sprays";
  return "today";
}

export default function FarmingDashboard() {
  const { toast } = useToast();
  const { user, rbac, canEdit } = useAuth();
  const canSave =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "settings");
  const canImportProducts =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "products");
  const canWriteSprays =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "sprays");
  const canWriteCompliance =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "compliance");
  const canWriteScouting =
    user?.globalRole === "super_admin" ||
    user?.globalRole === "admin" ||
    rbac?.isGlobalAdmin === true ||
    canEdit("farming", "scouting");
  const [tab, setTab] = useState(tabFromAddress);
  function chooseTab(value: string) {
    setTab(value);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", value);
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  }

  const settingsQuery = useQuery<FarmSettings>({
    queryKey: ["/api/farming/settings"],
  });
  const locationsQuery = useQuery<LocationList>({
    queryKey: ["/api/farming/locations"],
  });
  const sampleInUse = locationsQuery.data?.locations.some((location) => location.isBase && location.isSample && location.active) ?? false;

  const [establishmentName, setEstablishmentName] = useState("");
  const [insurerName, setInsurerName] = useState("");
  const [insuranceAmount, setInsuranceAmount] = useState("");

  useEffect(() => {
    const row = settingsQuery.data;
    if (!row) return;
    setEstablishmentName(row.establishmentName);
    setInsurerName(blank(row.insurerName));
    setInsuranceAmount(blank(row.insuranceAmount));
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/farming/settings", {
        establishmentName,
        insurerName: insurerName.trim() || null,
        insuranceAmount: insuranceAmount.trim() || null,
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
        <div className="container flex min-h-16 flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-700 text-white">
              <Sprout className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">Farming Operations</h1>
              <p className="text-sm text-muted-foreground">Nashoba Experience</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <FarmingChangeRequest />
            <Link href="/admin" className={cn(buttonVariants({ variant: "outline" }))}>Admin Hub</Link>
          </div>
        </div>
      </header>

      <main className="container py-6">
        {sampleInUse && (
          <p className="mb-4 rounded-md border border-amber-500 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
            SAMPLE FARM: practice only
          </p>
        )}
        <Tabs value={tab} onValueChange={chooseTab}>
          <TabsList className="flex h-auto flex-wrap justify-start">
            <TabsTrigger value="today">Today</TabsTrigger>
            <TabsTrigger value="map">Map</TabsTrigger>
            <TabsTrigger value="scouting">Scouting</TabsTrigger>
            {laterTabs.filter((tab) => tab.id !== "today").map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>{tab.label}</TabsTrigger>
            ))}
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="today">
            <FarmToday />
          </TabsContent>
          <TabsContent value="map">
            <FarmBlocks />
          </TabsContent>

          <TabsContent value="scouting">
            <Scouting canWrite={canWriteScouting} />
          </TabsContent>

          <TabsContent value="sprays">
            <FarmSprays canWrite={canWriteSprays} />
          </TabsContent>
          <TabsContent value="products">
            <div className="grid gap-8">
              <FarmOurProducts canWrite={canImportProducts} />
              <FarmCatalog canImport={canImportProducts} />
            </div>
          </TabsContent>
          <TabsContent value="compliance">
            <FarmCompliance canWrite={canWriteCompliance} />
          </TabsContent>

          <TabsContent value="settings">
            <Card>
              <CardHeader>
                <CardTitle>Settings</CardTitle>
                <CardDescription>
                  Establishment and the insurance copied onto each spray. Each location has its own map center and posting place.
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
            <Card className="mt-4">
              <CardHeader>
                <CardTitle>Locations</CardTitle>
                <CardDescription>
                  Land that does not touch the main farm. Retire a location instead of deleting it. The main farm can only be replaced.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FarmLocations
                  canWrite={canSave}
                  onSaved={(title) => toast({ title })}
                  onError={(title, error) => toast({ title, description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" })}
                />
              </CardContent>
            </Card>
            <Card className="mt-4">
              <CardHeader>
                <CardTitle>Applicators and sprayers</CardTitle>
                <CardDescription>Each person who sprays needs a Nashoba login, a license, and an expiration date.</CardDescription>
              </CardHeader>
              <CardContent>
                <FarmCrew canWrite={canSave} />
              </CardContent>
            </Card>
            <Card className="mt-4">
              <CardHeader>
                <CardTitle>Reference library</CardTitle>
                <CardDescription>Approved public pages the farm can look up. Notes wait for a person before they count.</CardDescription>
              </CardHeader>
              <CardContent>
                <FarmReferences canWrite={canSave} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
