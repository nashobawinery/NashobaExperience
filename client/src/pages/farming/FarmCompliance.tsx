import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type YearReport = { year: number; practiceLeftOut: number; products: { name: string; epaRegNo: string | null; amount: number; unit: string }[] };
type Scan = { id: string; filename: string; mimeType: string };
type Posting = { id: string; sprayId: string; sprayNumber: number | null; due: boolean; postedAt: string | null; removedAt: string | null };
type Missing = { items: { sprayId: string; text: string }[]; practiceLeftOut: number };

export default function FarmCompliance({ canWrite }: { canWrite: boolean }) {
  const year = new Date().getFullYear();
  const [chosen, setChosen] = useState(String(year));
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const report = useQuery<YearReport>({
    queryKey: ["/api/farming/compliance/year", chosen],
    queryFn: async () => (await apiRequest("GET", `/api/farming/compliance/year?year=${chosen}`)).json(),
  });
  const archive = useQuery<Scan[]>({
    queryKey: ["/api/farming/compliance/archive"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/compliance/archive")).json(),
  });
  const postings = useQuery<Posting[]>({
    queryKey: ["/api/farming/compliance/postings"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/compliance/postings")).json(),
  });
  const missing = useQuery<Missing>({
    queryKey: ["/api/farming/compliance/missing"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/compliance/missing")).json(),
  });
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);

  async function mark(id: string, action: "posted" | "removed") {
    await fetch(`/api/farming/compliance/postings/${id}/${action}`, { method: "POST", credentials: "include" });
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/compliance/postings"] });
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/compliance/missing"] });
  }

  async function upload() {
    if (!file) return;
    const body = new FormData();
    body.set("year", chosen);
    body.set("description", description);
    body.set("file", file);
    const response = await fetch("/api/farming/compliance/archive", { method: "POST", body, credentials: "include" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ message: "Could not store the scan." }));
      setMessage(payload.message ?? "Could not store the scan.");
      return;
    }
    setMessage("Scan stored. It is not included in totals or reports.");
    setDescription("");
    setFile(null);
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/compliance/archive"] });
  }

  return (
    <div className="grid gap-6">
      <section className="grid gap-2">
        <Label htmlFor="use-year">Products used</Label>
        <Input id="use-year" className="h-11 max-w-32" value={chosen} onChange={(event) => setChosen(event.target.value)} />
        <p className="text-sm text-muted-foreground">These totals are what you type into the Massachusetts use report. {report.data?.practiceLeftOut ?? 0} practice sprays are left out.</p>
        {report.data?.products.map((product) => (
          <p key={`${product.epaRegNo}-${product.name}-${product.unit}`} className="text-sm">{product.epaRegNo || "No EPA number"} · {product.name} · {product.amount} {product.unit}</p>
        ))}
        {report.data?.products.length === 0 && <p className="text-sm">No completed sprays in that year.</p>}
      </section>
      <section className="grid gap-2">
        <h2 className="font-semibold">Postings</h2>
        {(postings.data ?? []).map((posting) => (
          <div key={posting.id} className="flex flex-wrap items-center gap-2 text-sm">
            <a className="underline" href={`/api/farming/compliance/postings/${posting.sprayId}/sheet`} target="_blank" rel="noreferrer">Spray {posting.sprayNumber ?? "record"}</a>
            <span>{posting.due ? "Due" : posting.postedAt ? "Posted" : "Not due"}{posting.removedAt ? " · removed" : ""}</span>
            {canWrite && !posting.postedAt && <Button type="button" className="min-h-11" variant="outline" onClick={() => void mark(posting.id, "posted")}>Mark posted</Button>}
            {canWrite && posting.postedAt && !posting.removedAt && <Button type="button" className="min-h-11" variant="outline" onClick={() => void mark(posting.id, "removed")}>Mark removed</Button>}
          </div>
        ))}
      </section>
      <section className="grid gap-2">
        <h2 className="font-semibold">Records to look at</h2>
        <p className="text-sm text-muted-foreground">{missing.data?.practiceLeftOut ?? 0} practice sprays are left out.</p>
        {(missing.data?.items ?? []).map((item, index) => <p key={`${item.sprayId}-${index}`} className="text-sm">{item.text}</p>)}
        {missing.data?.items.length === 0 && <p className="text-sm">Nothing is flagged.</p>}
      </section>
      <section className="grid gap-2">
        <h2 className="font-semibold">Inspector report</h2>
        <div className="flex flex-wrap gap-2">
          <Input className="h-11 max-w-40" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <Input className="h-11 max-w-40" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          <a className="inline-flex min-h-11 items-center underline" href={`/api/farming/compliance/inspector?from=${from}&to=${to}&format=xlsx`}>Download Excel</a>
        </div>
      </section>
      <section className="grid gap-2">
        <h2 className="font-semibold">Paper archive</h2>
        <p className="text-sm">Scans of paper records. Not included in totals or reports.</p>
        {archive.data?.map((scan) => (
          <a key={scan.id} className="text-sm underline" href={`/api/farming/documents/${scan.id}`} target="_blank" rel="noreferrer">{scan.filename}</a>
        ))}
        {canWrite && (
          <div className="grid max-w-md gap-2">
            <Input className="h-11" placeholder="Description" value={description} onChange={(event) => setDescription(event.target.value)} />
            <Input className="h-11" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <Button type="button" className="min-h-11 w-fit" onClick={() => void upload()}>Store scan</Button>
            {message && <p className="text-sm">{message}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
