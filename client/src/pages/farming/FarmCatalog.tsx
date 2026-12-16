import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

type ProblemChoice = { key: string; problem: string; kind: string; crops: string[] };
type Counted = { count: number };
type Meta = {
  state: string;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  productCount: number;
  running: boolean;
  fruits: ({ crop: string } & Counted)[];
  types: ({ type: string } & Counted)[];
  groups: ({ system: string; code: string; label: string } & Counted)[];
  problems: ProblemChoice[];
  massachusettsUrl: string;
};

type Product = {
  epaRegNo: string;
  name: string;
  types: string[];
  activeIngredients: { name: string; percent: number | null }[];
  signalWord: string | null;
  restrictedUse: boolean | null;
  crops: string[];
  resistanceGroups: string[];
  groupIncomplete: boolean;
  commonInGuides: string[];
  labelUrl: string;
  matchedPests: string[];
};

type SearchPage = {
  total: number;
  offset: number;
  pageSize: number;
  checkLabel: boolean;
  massachusettsUrl: string;
  products: Product[];
};

type Filters = {
  fruit: string;
  problem: string;
  type: string;
  group: string;
  q: string;
  offset: number;
};

const KIND_LABEL: Record<string, string> = {
  disease: "Diseases",
  "insect or mite": "Insects and mites",
  weed: "Weeds",
};
const KIND_ORDER = ["disease", "insect or mite", "weed"];

function readFilters(): Filters {
  const params = new URLSearchParams(window.location.search);
  const offset = Number(params.get("offset") ?? "0");
  return {
    fruit: params.get("fruit") ?? "",
    problem: params.get("problem") ?? "",
    type: params.get("type") ?? "",
    group: params.get("group") ?? "",
    q: params.get("q") ?? "",
    offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
  };
}

function writeFilters(filters: Filters) {
  const params = new URLSearchParams(window.location.search);
  const put = (key: string, value: string) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };
  put("fruit", filters.fruit);
  put("problem", filters.problem);
  put("type", filters.type);
  put("group", filters.group);
  put("q", filters.q);
  if (filters.offset > 0) params.set("offset", String(filters.offset));
  else params.delete("offset");
  params.set("tab", "products");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
}

function cropLabel(crop: string): string {
  return crop.charAt(0).toUpperCase() + crop.slice(1);
}

function when(value: string | null): string {
  if (!value) return "";
  return new Date(value).toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function percent(value: number): string {
  const rounded = Math.round(value * 10000) / 10000;
  return `${rounded}%`;
}

function queryString(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.fruit) params.set("fruit", filters.fruit);
  if (filters.problem) params.set("problem", filters.problem);
  if (filters.type) params.set("type", filters.type);
  if (filters.group) params.set("group", filters.group);
  if (filters.q) params.set("q", filters.q);
  if (filters.offset) params.set("offset", String(filters.offset));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export default function FarmCatalog({ canImport }: { canImport: boolean }) {
  const { toast } = useToast();
  const [filters, setFilters] = useState<Filters>(readFilters);
  const [qDraft, setQDraft] = useState(filters.q);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    writeFilters(filters);
  }, [filters]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => (current.q === qDraft ? current : { ...current, q: qDraft, offset: 0 }));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [qDraft]);

  const metaQuery = useQuery<Meta>({
    queryKey: ["/api/farming/catalog/meta", filters.fruit, filters.problem, filters.type, filters.group, filters.q],
    queryFn: async () => {
      const params = queryString({ ...filters, offset: 0 });
      const response = await apiRequest("GET", `/api/farming/catalog/meta${params}`);
      return response.json() as Promise<Meta>;
    },
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });

  const loaded = (metaQuery.data?.productCount ?? 0) > 0;
  const resultsQuery = useQuery<SearchPage>({
    queryKey: ["/api/farming/catalog", filters],
    enabled: loaded,
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/farming/catalog${queryString(filters)}`);
      return response.json() as Promise<SearchPage>;
    },
  });

  const importCatalog = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/farming/catalog/import");
      return response.json() as Promise<{ message: string }>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/farming/catalog/meta"] });
      toast({ title: "Catalog import started" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not start the import", description: error.message.replace(/^\d+:\s*/, ""), variant: "destructive" });
    },
  });

  const meta = metaQuery.data;
  const problemsForFruit = useMemo(() => {
    const list = meta?.problems ?? [];
    if (!filters.fruit) return list;
    return list.filter((problem) => problem.crops.includes(filters.fruit) || problem.crops.includes("all"));
  }, [meta?.problems, filters.fruit]);

  useEffect(() => {
    if (!filters.problem || problemsForFruit.length === 0) return;
    if (!problemsForFruit.some((problem) => problem.key === filters.problem)) {
      setFilters((current) => ({ ...current, problem: "", offset: 0 }));
    }
  }, [filters.problem, problemsForFruit]);

  function update(patch: Partial<Filters>, resetPage = true) {
    setFilters((current) => ({ ...current, ...patch, offset: resetPage ? 0 : patch.offset ?? current.offset }));
  }

  const groupsBySystem = ["FRAC", "IRAC", "WSSA"].map((system) => ({
    system,
    choices: (meta?.groups ?? []).filter((group) => group.system === system && (group.count > 0 || group.label === filters.group)),
  }));

  const filterControls = (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label>Fruit</Label>
        <Select value={filters.fruit || "any"} onValueChange={(value) => update({ fruit: value === "any" ? "" : value })}>
          <SelectTrigger><SelectValue placeholder="Any fruit" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any fruit</SelectItem>
            {(meta?.fruits ?? []).map((fruit) => (
              <SelectItem key={fruit.crop} value={fruit.crop}>{cropLabel(fruit.crop)} ({fruit.count})</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label>Problem</Label>
        <Select value={filters.problem || "any"} onValueChange={(value) => update({ problem: value === "any" ? "" : value })}>
          <SelectTrigger><SelectValue placeholder="Any problem" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any problem</SelectItem>
            {KIND_ORDER.map((kind) => {
              const items = problemsForFruit.filter((problem) => problem.kind === kind);
              if (items.length === 0) return null;
              return (
                <SelectGroup key={kind}>
                  <SelectLabel>{KIND_LABEL[kind] ?? kind}</SelectLabel>
                  {items.map((problem) => (
                    <SelectItem key={problem.key} value={problem.key}>{problem.problem}</SelectItem>
                  ))}
                </SelectGroup>
              );
            })}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label>Type</Label>
        <Select value={filters.type || "any"} onValueChange={(value) => update({ type: value === "any" ? "" : value })}>
          <SelectTrigger><SelectValue placeholder="Any type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any type</SelectItem>
            {(meta?.types ?? []).map((type) => (
              <SelectItem key={type.type} value={type.type}>{cropLabel(type.type)} ({type.count})</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label>Resistance group</Label>
        <Select value={filters.group || "any"} onValueChange={(value) => update({ group: value === "any" ? "" : value })}>
          <SelectTrigger><SelectValue placeholder="Any group" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any group</SelectItem>
            {groupsBySystem.map((section) => (
              section.choices.length === 0 ? null : (
                <SelectGroup key={section.system}>
                  <SelectLabel>{section.system}</SelectLabel>
                  {section.choices.map((group) => (
                    <SelectItem key={group.label} value={group.label}>{group.label} — {group.count}</SelectItem>
                  ))}
                </SelectGroup>
              )
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="catalog-search">Name, ingredient, or EPA number</Label>
        <Input
          id="catalog-search"
          value={qDraft}
          onChange={(event) => setQDraft(event.target.value)}
          placeholder="Search"
        />
      </div>
    </div>
  );

  const page = resultsQuery.data;
  const from = page && page.total > 0 ? page.offset + 1 : 0;
  const to = page ? Math.min(page.offset + page.products.length, page.total) : 0;

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Products</CardTitle>
          <CardDescription>
            EPA registrations for this farm's fruit. One product name can have several EPA numbers.
            Re-entry, harvest interval, and cost are not in the EPA files.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {metaQuery.isLoading ? <Skeleton className="h-10 w-full" /> : null}
          {metaQuery.error ? <p className="text-sm text-destructive">{(metaQuery.error as Error).message.replace(/^\d+:\s*/, "")}</p> : null}
          {meta && !loaded && !meta.running ? (
            <p className="text-sm">The catalog has not been loaded yet.</p>
          ) : null}
          {meta?.running ? <p className="text-sm">Import in progress. {meta.message ?? "Working."}</p> : null}
          {meta?.finishedAt && loaded ? (
            <p className="text-sm text-muted-foreground">Catalog loaded {when(meta.finishedAt)} Eastern. {meta.productCount} products.</p>
          ) : null}
          {meta && meta.state === "failed" && meta.message ? <p className="text-sm text-destructive">{meta.message}</p> : null}
          {canImport ? (
            <Button type="button" onClick={() => importCatalog.mutate()} disabled={importCatalog.isPending || meta?.running === true}>
              {loaded ? "Update the catalog" : "Load the EPA catalog"}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      <div className="md:hidden">
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger asChild>
            <Button type="button" variant="outline">Filters</Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Filters</SheetTitle>
            </SheetHeader>
            <div className="py-4">{filterControls}</div>
          </SheetContent>
        </Sheet>
      </div>
      <div className="hidden md:block">{filterControls}</div>

      {filters.fruit && filters.problem ? (
        <p className="rounded-md border border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          EPA does not say which crop each pest goes with. Check that the label lists this problem on this fruit.
        </p>
      ) : null}

      {loaded && resultsQuery.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      {resultsQuery.error ? <p className="text-sm text-destructive">{(resultsQuery.error as Error).message.replace(/^\d+:\s*/, "")}</p> : null}

      {page ? (
        <div className="grid gap-3">
          <p className="text-sm">{page.total} products match. {page.total > 0 ? `Showing ${from}–${to}.` : ""}</p>
          {page.products.map((product) => (
            <Card key={product.epaRegNo}>
              <CardHeader>
                <CardTitle className="text-base">{product.name}</CardTitle>
                <CardDescription>EPA {product.epaRegNo}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 text-sm">
                {page.checkLabel ? <p className="font-medium">Possible: check label</p> : null}
                {filters.problem && product.matchedPests.length > 0 ? <p>EPA lists: {product.matchedPests.join(", ")}</p> : null}
                {product.commonInGuides.length > 0 ? <p>Common in New England</p> : null}
                <p>Ingredients: {product.activeIngredients.length === 0 ? "See label" : product.activeIngredients.map((item) => item.percent === null ? item.name : `${item.name} ${percent(item.percent)}`).join(", ")}</p>
                <p>
                  {product.resistanceGroups.length > 0 ? `Group: ${product.resistanceGroups.join(", ")}. ` : ""}
                  {product.groupIncomplete ? "Group incomplete: see label" : product.resistanceGroups.length === 0 ? "Group: See label" : ""}
                </p>
                <p>Type: {product.types.join(", ") || "See label"}</p>
                <p>Signal word: {product.signalWord ?? "See label"}{product.restrictedUse ? ". Restricted use" : ""}</p>
                <p>Crops: {product.crops.map(cropLabel).join(", ")}</p>
                <p>Re-entry: See label. Harvest: See label. Cost: Add to our products for cost.</p>
                <div className="flex flex-wrap gap-2">
                  <a className="underline" href={product.labelUrl} target="_blank" rel="noreferrer">EPA label</a>
                  <a className="underline" href={page.massachusettsUrl} target="_blank" rel="noreferrer">Massachusetts lookup</a>
                </div>
              </CardContent>
            </Card>
          ))}
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={filters.offset <= 0} onClick={() => update({ offset: Math.max(0, filters.offset - (page.pageSize || 50)) }, false)}>
              Previous
            </Button>
            <Button type="button" variant="outline" disabled={filters.offset + page.products.length >= page.total} onClick={() => update({ offset: filters.offset + page.products.length }, false)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
