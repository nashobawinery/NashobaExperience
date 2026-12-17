import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Product = {
  id: string;
  name: string;
  epaRegNo: string | null;
  verified: boolean;
  isPesticide: boolean;
  stockUnit: string;
  price: { unitCost: string | null; asOf: string | null; old: boolean; note: string; sort: number | null } | null;
  costs: { crop: string; cost: { low: number; high: number } | null; message: string | null }[];
  registrationExpired?: boolean;
};

export default function FarmOurProducts({ canWrite }: { canWrite: boolean }) {
  const [epa, setEpa] = useState("");
  const [name, setName] = useState("");
  const [stockUnit, setStockUnit] = useState("lb");
  const [manual, setManual] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const products = useQuery<{ total: number; products: Product[] }>({
    queryKey: ["/api/farming/products", search, sort],
    queryFn: async () => (await apiRequest("GET", `/api/farming/products?q=${encodeURIComponent(search)}&sort=${sort}`)).json(),
  });

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    const response = await fetch("/api/farming/products", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, epaRegNo: epa, stockUnit, manual, isPesticide: true }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not add the product." }));
    if (!response.ok) setMessage(payload.message ?? "Could not add the product.");
    else {
      setMessage("Product added. Attach the label and check it against the container.");
      setName("");
      setEpa("");
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/products"] });
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm">Our products are the ones in the shed. Only a verified pesticide can be sprayed. Fuel, labor and adjuvants are not in the cost.</p>
      {canWrite && (
        <form className="grid max-w-md gap-2" onSubmit={(event) => void add(event)}>
          <Input className="h-11" placeholder="Name on the container" value={name} onChange={(event) => setName(event.target.value)} />
          <Input className="h-11" placeholder="EPA number" value={epa} onChange={(event) => setEpa(event.target.value)} />
          <Input className="h-11" placeholder="Stock unit, such as lb or gal" value={stockUnit} onChange={(event) => setStockUnit(event.target.value)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)} /> The catalog does not have this container</label>
          <Button type="submit" className="min-h-11 w-fit">Add to our products</Button>
          {message && <p className="text-sm">{message}</p>}
        </form>
      )}
      <p className="text-sm text-muted-foreground">{products.data?.total ?? 0} products</p>
      <div className="flex flex-wrap gap-2">
        <Input className="h-11 max-w-xs" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button type="button" className="min-h-11" variant={sort === "cost" ? "default" : "outline"} onClick={() => setSort(sort === "cost" ? "" : "cost")}>Highest cost per acre</Button>
      </div>
      {(products.data?.products ?? []).map((product) => (
        <article key={product.id} className="grid gap-1 rounded-md border p-3 text-sm">
          <button type="button" className="text-left font-medium" onClick={() => setOpenId(product.id)}>{product.name}{product.epaRegNo ? ` · ${product.epaRegNo}` : ""} · {product.verified ? "Verified" : product.isPesticide ? "Not verified" : "Nutrient"}</button>
          {product.price ? <p>{product.price.unitCost ? `${product.price.unitCost} per ${product.stockUnit}` : "Add price"}{product.price.asOf ? ` · ${product.price.asOf}` : ""}{product.price.old ? " · price over 12 months old" : ""} · {product.price.note}</p> : null}
          {product.registrationExpired && <p>Massachusetts registration has expired.</p>}
          {product.costs.map((cost) => <p key={cost.crop}>{cost.crop}: {cost.cost ? `$${cost.cost.low} to $${cost.cost.high} per acre` : cost.message}</p>)}
        </article>
      ))}
      {openId && <ProductEditor id={openId} canWrite={canWrite} onClose={() => { setOpenId(null); void queryClient.invalidateQueries({ queryKey: ["/api/farming/products"] }); }} />}
    </div>
  );
}

type Detail = {
  id: string;
  name: string;
  stockUnit: string;
  updatedAt: string | null;
  signalWord: string | null;
  ppe: string | null;
  respirator: string | null;
  workerNotice: string | null;
  pollinatorWarning: string | null;
  fieldSignsRequired: boolean | null;
  restrictedUse: boolean;
  stateRegistrationStatus: string | null;
  stateRegistrationExpires: string | null;
  stateRestrictedUse: boolean | null;
  afterSprayDuties: unknown[];
  mixConflicts: unknown[];
  labelDocumentId: string | null;
  sdsDocumentId: string | null;
  catalogGroups: string[];
  resistanceGroups: string[];
  uses: { crop: string; targets: string[]; rateMin: string | null; rateMax: string | null; rateUnit: string; reiHours: string | null; phiDays: number | null; minIntervalDays: number | null; maxApplicationsPerSeason: number | null; maxAmountPerAcrePerSeason: string | null; applicationType: string; seasonBasis: string | null; varietyWarnings: string | null; labelNotes: string | null }[];
};

function ProductEditor({ id, canWrite, onClose }: { id: string; canWrite: boolean; onClose: () => void }) {
  const detail = useQuery<{ product: Detail }>({
    queryKey: ["/api/farming/products", id],
    queryFn: async () => (await apiRequest("GET", `/api/farming/products/${id}`)).json(),
  });
  const product = detail.data?.product;
  const [crop, setCrop] = useState("apple");
  const [targets, setTargets] = useState("");
  const [rateMin, setRateMin] = useState("");
  const [rateMax, setRateMax] = useState("");
  const [rateUnit, setRateUnit] = useState("lb/acre");
  const [rei, setRei] = useState("");
  const [phi, setPhi] = useState("");
  const [intervalDays, setIntervalDays] = useState("");
  const [seasonMax, setSeasonMax] = useState("");
  const [message, setMessage] = useState("");
  const [price, setPrice] = useState("");
  const [priceDate, setPriceDate] = useState("");
  const [priceSource, setPriceSource] = useState("");

  async function saveUse(event: React.FormEvent) {
    event.preventDefault();
    if (!product) return;
    const uses = [
      ...product.uses.filter((use) => use.crop !== crop).map((use) => ({ ...use, rateMin: use.rateMin === null ? null : Number(use.rateMin), rateMax: use.rateMax === null ? null : Number(use.rateMax), reiHours: use.reiHours === null ? null : Number(use.reiHours), maxAmountPerAcrePerSeason: use.maxAmountPerAcrePerSeason === null ? null : Number(use.maxAmountPerAcrePerSeason) })),
      {
        crop,
        targets: targets.split(",").map((item) => item.trim()).filter(Boolean),
        rateMin: rateMin === "" ? null : Number(rateMin),
        rateMax: rateMax === "" ? null : Number(rateMax),
        rateUnit,
        reiHours: rei === "" ? null : Number(rei),
        phiDays: phi === "" ? null : Number(phi),
        minIntervalDays: intervalDays === "" ? null : Number(intervalDays),
        maxApplicationsPerSeason: seasonMax === "" ? null : Number(seasonMax),
        applicationType: "foliar",
      },
    ];
    const response = await fetch(`/api/farming/products/${id}`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        updatedAt: product.updatedAt,
        name: product.name,
        stockUnit: product.stockUnit,
        signalWord: product.signalWord,
        ppe: product.ppe,
        respirator: product.respirator,
        workerNotice: product.workerNotice,
        pollinatorWarning: product.pollinatorWarning,
        fieldSignsRequired: product.fieldSignsRequired === true,
        restrictedUse: product.restrictedUse,
        stateRegistrationStatus: product.stateRegistrationStatus,
        stateRegistrationExpires: product.stateRegistrationExpires,
        stateRestrictedUse: product.stateRestrictedUse === true,
        afterSprayDuties: product.afterSprayDuties,
        mixConflicts: product.mixConflicts,
        uses,
      }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not save the crop." }));
    setMessage(response.ok ? "Crop saved. Verification was cleared until you check the label again." : (payload.message ?? "Could not save the crop."));
    if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/farming/products", id] });
  }

  async function upload(kind: "label" | "sds", file: File | null) {
    if (!file) return;
    const body = new FormData();
    body.set("kind", kind);
    body.set("file", file);
    const response = await fetch(`/api/farming/products/${id}/file`, { method: "POST", body, credentials: "include" });
    const payload = await response.json().catch(() => ({ message: "Could not store the file." }));
    setMessage(response.ok ? "File stored." : (payload.message ?? "Could not store the file."));
    if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/farming/products", id] });
  }

  async function readLabel() {
    const response = await fetch(`/api/farming/products/${id}/read-label`, { method: "POST", credentials: "include" });
    const payload = await response.json().catch(() => ({ message: "Could not read the label." }));
    setMessage(response.ok ? "The label was read. Compare every sentence with the container." : (payload.message ?? "Could not read the label."));
    if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/farming/products", id] });
  }

  async function verify() {
    const response = await fetch(`/api/farming/products/${id}/verify`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ compared: true, updatedAt: product?.updatedAt }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not verify the label." }));
    setMessage(response.ok ? "Label verified." : (payload.message ?? "Could not verify the label."));
    if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/farming/products", id] });
  }

  async function savePrice(event: React.FormEvent) {
    event.preventDefault();
    const response = await fetch(`/api/farming/products/${id}/price`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unitCost: Number(price), unitCostAsOf: priceDate, unitCostSource: priceSource, updatedAt: product?.updatedAt }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not save the price." }));
    setMessage(response.ok ? "Price saved." : (payload.message ?? "Could not save the price."));
  }

  if (!product) return <p className="text-sm">Loading the product.</p>;
  const groups = product.resistanceGroups.join(", ");
  const catalog = product.catalogGroups.join(", ");
  return (
    <section className="grid gap-3 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{product.name}</h3>
        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>Close</Button>
      </div>
      <p className="text-sm">Label resistance group: {groups || "not entered"}. Catalog: {catalog || "none"}.</p>
      {product.labelDocumentId && <a className="text-sm underline" href={`/api/farming/documents/${product.labelDocumentId}`} target="_blank" rel="noreferrer">Open label</a>}
      {product.sdsDocumentId && <a className="text-sm underline" href={`/api/farming/documents/${product.sdsDocumentId}`} target="_blank" rel="noreferrer">Open SDS</a>}
      {product.uses.map((use) => <p key={use.crop} className="text-sm">{use.crop}: {use.rateMin ?? "?"}–{use.rateMax ?? "?"} {use.rateUnit}, re-entry {use.reiHours ?? "unknown"} h, harvest {use.phiDays ?? "unknown"} days. {use.varietyWarnings || ""}</p>)}
      {canWrite && (
        <>
          <form className="grid max-w-xl gap-2" onSubmit={(event) => void saveUse(event)}>
            <Input className="h-11" placeholder="Crop, such as apple" value={crop} onChange={(event) => setCrop(event.target.value)} />
            <Input className="h-11" placeholder="Targets, separated by commas" value={targets} onChange={(event) => setTargets(event.target.value)} />
            <Input className="h-11" placeholder="Low rate" value={rateMin} onChange={(event) => setRateMin(event.target.value)} />
            <Input className="h-11" placeholder="High rate" value={rateMax} onChange={(event) => setRateMax(event.target.value)} />
            <Input className="h-11" placeholder="Rate unit" value={rateUnit} onChange={(event) => setRateUnit(event.target.value)} />
            <Input className="h-11" placeholder="Re-entry hours" value={rei} onChange={(event) => setRei(event.target.value)} />
            <Input className="h-11" placeholder="Days to harvest" value={phi} onChange={(event) => setPhi(event.target.value)} />
            <Input className="h-11" placeholder="Minimum days between sprays" value={intervalDays} onChange={(event) => setIntervalDays(event.target.value)} />
            <Input className="h-11" placeholder="Maximum applications per season" value={seasonMax} onChange={(event) => setSeasonMax(event.target.value)} />
            <Button type="submit" className="min-h-11 w-fit">Save this crop</Button>
          </form>
          <div className="flex flex-wrap gap-2">
            <label className="text-sm">Label PDF<input className="block" type="file" accept="application/pdf" onChange={(event) => void upload("label", event.target.files?.[0] ?? null)} /></label>
            <label className="text-sm">SDS PDF<input className="block" type="file" accept="application/pdf" onChange={(event) => void upload("sds", event.target.files?.[0] ?? null)} /></label>
            <Button type="button" className="min-h-11" variant="outline" onClick={() => void readLabel()}>Read the label</Button>
            <Button type="button" className="min-h-11" onClick={() => void verify()}>Verify label</Button>
          </div>
          <form className="grid max-w-xl gap-2" onSubmit={(event) => void savePrice(event)}>
            <Input className="h-11" placeholder="Price per stock unit" value={price} onChange={(event) => setPrice(event.target.value)} />
            <Input className="h-11" type="date" value={priceDate} onChange={(event) => setPriceDate(event.target.value)} />
            <Input className="h-11" placeholder="Invoice or quote" value={priceSource} onChange={(event) => setPriceSource(event.target.value)} />
            <Button type="submit" className="min-h-11 w-fit">Save price</Button>
          </form>
        </>
      )}
      {message && <p className="text-sm">{message}</p>}
    </section>
  );
}
