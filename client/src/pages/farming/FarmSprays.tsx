import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { tankLoads, waterGallons } from "@shared/farming-calc";
import { queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

type Spray = { id: string; status: string; purpose: string | null; isPractice: boolean; sprayNumber: number | null; updatedAt: string | null };
type Block = { id: string; code: string; name: string; crop: string; acres: string; locationId: string | null };
type Product = { id: string; name: string; verified: boolean; isPesticide: boolean; stockUnit: string; uses: { crop: string; rateUnit: string }[] };
type Location = { id: string; name: string; isSample?: boolean };
type Crew = {
  mine: string | null;
  applicators: { id: string; fullName: string; active: boolean }[];
  sprayers: { id: string; name: string; tankGallons: string; active: boolean }[];
};
type Choice = { blockId: string; coverage: "full" | "alternate_row" | "selected_rows" | "spot"; rowLabels: string; spotAcres: string };
type MixLine = { productId: string; rate: string; rateUnit: string };

const field = "h-11 w-full rounded-md border bg-background px-3 text-base";

async function postJson(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({ message: "Could not save the spray." }));
  return { ok: response.ok, payload };
}

export default function FarmSprays({ canWrite }: { canWrite: boolean }) {
  const sprays = useQuery<Spray[]>({ queryKey: ["/api/farming/sprays"], queryFn: async () => (await fetch("/api/farming/sprays", { credentials: "include" })).json() });
  const blocks = useQuery<Block[]>({ queryKey: ["/api/farming/blocks"], queryFn: async () => (await fetch("/api/farming/blocks", { credentials: "include" })).json() });
  const products = useQuery<{ products: Product[] }>({ queryKey: ["/api/farming/products"], queryFn: async () => (await fetch("/api/farming/products", { credentials: "include" })).json() });
  const locations = useQuery<{ locations: Location[] }>({ queryKey: ["/api/farming/locations"], queryFn: async () => (await fetch("/api/farming/locations", { credentials: "include" })).json() });
  const crew = useQuery<Crew>({ queryKey: ["/api/farming/settings/crew"], queryFn: async () => (await fetch("/api/farming/settings/crew", { credentials: "include" })).json() });
  const [place, setPlace] = useState("");
  const [chosen, setChosen] = useState<Choice[]>([]);
  const [mix, setMix] = useState<MixLine[]>([{ productId: "", rate: "", rateUnit: "lb/acre" }]);
  const [purpose, setPurpose] = useState("");
  const [method, setMethod] = useState("airblast");
  const [gallons, setGallons] = useState("100");
  const [applicatorId, setApplicatorId] = useState("");
  const [sprayerId, setSprayerId] = useState("");
  const [mixConfirmed, setMixConfirmed] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [pollution, setPollution] = useState(false);
  const [illness, setIllness] = useState(false);
  const [sprayId, setSprayId] = useState<string | null>(null);
  const [stamp, setStamp] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (crew.data?.mine && !applicatorId) setApplicatorId(crew.data.mine);
  }, [crew.data?.mine, applicatorId]);

  const location = (locations.data?.locations ?? []).find((item) => item.id === place);
  const visible = (blocks.data ?? []).filter((block) => block.locationId === place);
  const sprayer = (crew.data?.sprayers ?? []).find((item) => item.id === sprayerId);
  const review = useMemo(() => {
    const acres = chosen.reduce((sum, choice) => {
      const block = visible.find((item) => item.id === choice.blockId);
      const size = Number(block?.acres ?? 0);
      if (choice.coverage === "alternate_row") return sum + size * 0.5;
      if (choice.coverage === "spot") return sum + Math.min(size, Number(choice.spotAcres) || 0);
      return sum + size;
    }, 0);
    const water = waterGallons(Number(gallons) || 0, acres);
    return { acres, water };
  }, [chosen, visible, gallons]);

  function toggle(block: Block) {
    setChosen((current) => current.some((item) => item.blockId === block.id)
      ? current.filter((item) => item.blockId !== block.id)
      : [...current, { blockId: block.id, coverage: "full", rowLabels: "", spotAcres: "" }]);
  }

  function body() {
    return {
      updatedAt: stamp,
      purpose,
      method,
      gallonsPerAcre: Number(gallons),
      applicatorId,
      sprayerId: sprayerId || null,
      mixConfirmed,
      explanation,
      pollutionIncident: pollution,
      illnessReported: illness,
      blocks: chosen.map((choice) => ({
        blockId: choice.blockId,
        coverage: choice.coverage,
        rowLabels: choice.rowLabels.split(",").map((item) => item.trim()).filter(Boolean),
        spotAcres: choice.spotAcres === "" ? null : Number(choice.spotAcres),
      })),
      products: mix.filter((line) => line.productId && Number(line.rate) > 0).map((line) => ({
        productId: line.productId,
        rate: Number(line.rate),
        rateUnit: line.rateUnit,
      })),
    };
  }

  async function openDraft() {
    if (sprayId && stamp) return { id: sprayId, updatedAt: stamp };
    const created = await postJson("/api/farming/sprays", { clientRef: crypto.randomUUID() });
    const value = created.payload.value as { id?: string; updatedAt?: string | null } | undefined;
    if (!created.ok || !value?.id) throw new Error(created.payload.message ?? "Could not open a spray record.");
    setSprayId(value.id);
    setStamp(value.updatedAt ?? null);
    return { id: value.id, updatedAt: value.updatedAt ?? null };
  }

  async function record(path: "start" | "finish") {
    setMessage("");
    setNotice("");
    try {
      const draft = await openDraft();
      const sent = { ...body(), updatedAt: draft.updatedAt, alreadyDone: path === "finish" && !sprayId };
      const response = await postJson(`/api/farming/sprays/${draft.id}/${path}`, sent);
      if (response.payload.updatedAt) setStamp(response.payload.updatedAt);
      if (!response.ok) {
        setMessage(response.payload.message ?? "Could not save the spray.");
        return;
      }
      const value = response.payload.value as { updatedAt?: string | null; warnings?: string[]; notice?: string | null };
      setStamp(value.updatedAt ?? null);
      setMessage(path === "start" ? "Spray started." : "Spray recorded. A finished spray can only be corrected.");
      setNotice([...(value.warnings ?? []), value.notice ?? ""].filter(Boolean).join(" "));
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/sprays"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/today"] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the spray.");
    }
  }

  async function correct(id: string) {
    const reason = window.prompt("Why is this record being corrected?");
    if (!reason) return;
    const response = await postJson(`/api/farming/sprays/${id}/correct`, { reason, clientRef: crypto.randomUUID() });
    setMessage(response.ok ? "A new draft replaced that record. The original is void." : (response.payload.message ?? "Could not correct the spray."));
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/sprays"] });
  }

  async function repeat(id: string) {
    const response = await postJson(`/api/farming/sprays/${id}/repeat`, { clientRef: crypto.randomUUID(), applicatorId });
    const value = response.payload.value as { id?: string; updatedAt?: string | null } | undefined;
    setMessage(response.ok ? "Copied the blocks and tank. Times and answers were not copied." : (response.payload.message ?? "Could not repeat the spray."));
    if (value?.id) {
      setSprayId(value.id);
      setStamp(value.updatedAt ?? null);
    }
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/sprays"] });
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm">One spray covers one location. A second location is a second record. Use Repeat to copy the blocks and tank only.</p>
      {location?.isSample && <p className="rounded-md border border-amber-500 bg-amber-50 px-3 py-2 text-sm font-semibold">PRACTICE: not a legal record</p>}
      {canWrite && crew.isSuccess && !crew.data.mine && <p className="text-sm">Ask a manager to add you as an applicator before you start a spray.</p>}
      {canWrite && (
        <div className="grid gap-3">
          <select className={field} value={place} onChange={(event) => { setPlace(event.target.value); setChosen([]); }}>
            <option value="">Choose a location</option>
            {(locations.data?.locations ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div className="flex flex-wrap gap-2">
            {visible.map((block) => (
              <Button key={block.id} type="button" className="min-h-11" variant={chosen.some((item) => item.blockId === block.id) ? "default" : "outline"} onClick={() => toggle(block)}>{block.code}</Button>
            ))}
          </div>
          {chosen.map((choice) => {
            const block = visible.find((item) => item.id === choice.blockId);
            return (
              <div key={choice.blockId} className="grid gap-2 rounded-md border p-3">
                <p className="text-sm font-medium">{block?.code} coverage</p>
                <select className={field} value={choice.coverage} onChange={(event) => setChosen((current) => current.map((item) => item.blockId === choice.blockId ? { ...item, coverage: event.target.value as Choice["coverage"] } : item))}>
                  <option value="full">Full block</option>
                  <option value="alternate_row">Alternate row</option>
                  <option value="selected_rows">Selected rows</option>
                  <option value="spot">Spot</option>
                </select>
                {choice.coverage === "selected_rows" && <input className={field} placeholder="Row labels, separated by commas" value={choice.rowLabels} onChange={(event) => setChosen((current) => current.map((item) => item.blockId === choice.blockId ? { ...item, rowLabels: event.target.value } : item))} />}
                {choice.coverage === "spot" && <input className={field} placeholder="Spot acres" value={choice.spotAcres} onChange={(event) => setChosen((current) => current.map((item) => item.blockId === choice.blockId ? { ...item, spotAcres: event.target.value } : item))} />}
              </div>
            );
          })}
          {mix.map((line, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-3">
              <select className={field} value={line.productId} onChange={(event) => setMix((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, productId: event.target.value } : item))}>
                <option value="">Product</option>
                {(products.data?.products ?? []).filter((product) => product.isPesticide ? product.verified : true).map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
              <input className={field} placeholder="Rate" value={line.rate} onChange={(event) => setMix((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, rate: event.target.value } : item))} />
              <input className={field} placeholder="Rate unit, such as lb/acre" value={line.rateUnit} onChange={(event) => setMix((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, rateUnit: event.target.value } : item))} />
            </div>
          ))}
          <Button type="button" className="min-h-11 w-fit" variant="outline" onClick={() => setMix((current) => [...current, { productId: "", rate: "", rateUnit: "lb/acre" }])}>Add a product</Button>
          <select className={field} value={applicatorId} onChange={(event) => setApplicatorId(event.target.value)}>
            <option value="">Applicator</option>
            {(crew.data?.applicators ?? []).filter((person) => person.active).map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}
          </select>
          <select className={field} value={sprayerId} onChange={(event) => setSprayerId(event.target.value)}>
            <option value="">Sprayer</option>
            {(crew.data?.sprayers ?? []).filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <input className={field} placeholder="Gallons per acre" value={gallons} onChange={(event) => setGallons(event.target.value)} />
          <input className={field} placeholder="Purpose" value={purpose} onChange={(event) => setPurpose(event.target.value)} />
          <input className={field} placeholder="Method" value={method} onChange={(event) => setMethod(event.target.value)} />
          <p className="text-sm">Review: about {review.acres.toFixed(2)} treated acres and {review.water} gallons. {sprayer ? `${tankLoads(review.water, Number(sprayer.tankGallons), 1).fullTanks} full tanks of ${sprayer.tankGallons} gallons, then ${tankLoads(review.water, Number(sprayer.tankGallons), 1).remainderGallons} gallons.` : "Choose a sprayer to split the tanks."} The server recalculates the product totals.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mixConfirmed} onChange={(event) => setMixConfirmed(event.target.checked)} /> I checked mixes where the label gives no number of days</label>
          <textarea className="min-h-20 rounded-md border px-3 py-2" placeholder="Explanation, required if you log a problem after the fact" value={explanation} onChange={(event) => setExplanation(event.target.value)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pollution} onChange={(event) => setPollution(event.target.checked)} /> Pollution incident</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={illness} onChange={(event) => setIllness(event.target.checked)} /> Illness or injury reported</label>
          {(pollution || illness) && <p className="text-sm font-medium">Report this to the state within 48 hours of learning of it.</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={() => void record("start")}>Start spray</Button>
            <Button type="button" className="min-h-11" variant="outline" onClick={() => void record("finish")}>Log a spray already done</Button>
          </div>
          {message && <p className="text-sm">{message}</p>}
          {notice && <p className="text-sm">{notice}</p>}
        </div>
      )}
      <div className="grid gap-2">
        {(sprays.data ?? []).map((spray) => (
          <div key={spray.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span>{spray.sprayNumber ?? "Draft"} · {spray.status}{spray.isPractice ? " · PRACTICE: not a legal record" : ""} · {spray.purpose || "No purpose yet"}</span>
            {canWrite && spray.status === "completed" && <Button type="button" className="min-h-11" variant="outline" onClick={() => void correct(spray.id)}>Correct this record</Button>}
            {canWrite && spray.status !== "void" && <Button type="button" className="min-h-11" variant="outline" onClick={() => void repeat(spray.id)}>Repeat</Button>}
          </div>
        ))}
      </div>
    </div>
  );
}
