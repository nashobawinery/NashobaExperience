import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Source = { id: string; name: string; url: string; termsAllowed: boolean; approved: boolean; active: boolean; lastStatus: string | null };
type Note = { id: string; sourceId: string; advice: string; quotedLine: string | null; status: string; link: string | null };

export default function FarmReferences({ canWrite }: { canWrite: boolean }) {
  const library = useQuery<{ sources: Source[]; notes: Note[] }>({
    queryKey: ["/api/farming/references"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/references")).json(),
  });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [terms, setTerms] = useState(false);
  const [message, setMessage] = useState("");

  async function add(event: React.FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/farming/references", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, url, termsAllowed: terms, approved: false, active: false, crops: [], topics: [] }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not add the source." }));
    setMessage(response.ok ? "Source added. It stays off until you approve it." : (payload.message ?? "Could not add the source."));
    if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/farming/references"] });
  }

  async function update(source: Source, patch: Record<string, unknown>) {
    const response = await fetch(`/api/farming/references/${source.id}`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...source, crops: [], topics: [], ...patch }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not update the source." }));
    setMessage(response.ok ? "Source updated." : (payload.message ?? "Could not update the source."));
    await queryClient.invalidateQueries({ queryKey: ["/api/farming/references"] });
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm">General advice only. A note can never supply a rate, re-entry time, or harvest interval. Start with the New England Tree Fruit Management Guide and the New England Small Fruit Management Guide, and record that their terms allow this use before turning a source on.</p>
      {(library.data?.sources ?? []).map((source) => (
        <article key={source.id} className="grid gap-1 rounded-md border p-3 text-sm">
          <p className="font-medium">{source.name}</p>
          <a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.url}</a>
          <p>{source.active ? "On" : "Off"} · {source.approved ? "Approved" : "Not approved"} · {source.termsAllowed ? "Terms recorded" : "Terms not recorded"}</p>
          {source.lastStatus && <p>{source.lastStatus}</p>}
          {(library.data?.notes ?? []).filter((note) => note.sourceId === source.id).map((note) => (
            <p key={note.id}>{note.status}: {note.advice} {note.quotedLine ? `“${note.quotedLine}”` : ""}</p>
          ))}
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" className="min-h-11" variant="outline" onClick={() => void update(source, { approved: true, termsAllowed: source.termsAllowed })}>Approve</Button>
              <Button type="button" className="min-h-11" variant="outline" onClick={() => void update(source, { active: !source.active, approved: source.approved, termsAllowed: source.termsAllowed })}>{source.active ? "Turn off" : "Turn on"}</Button>
              <Button type="button" className="min-h-11" variant="outline" onClick={() => void fetch(`/api/farming/references/${source.id}/check`, { method: "POST", credentials: "include" }).then(() => queryClient.invalidateQueries({ queryKey: ["/api/farming/references"] }))}>Check now</Button>
            </div>
          )}
        </article>
      ))}
      {canWrite && (
        <form className="grid max-w-xl gap-2" onSubmit={(event) => void add(event)}>
          <Input className="h-11" placeholder="Source name" value={name} onChange={(event) => setName(event.target.value)} />
          <Input className="h-11" placeholder="https address" value={url} onChange={(event) => setUrl(event.target.value)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={terms} onChange={(event) => setTerms(event.target.checked)} /> Its terms or its owner allow this use</label>
          <Button type="submit" className="min-h-11 w-fit">Add source</Button>
        </form>
      )}
      {message && <p className="text-sm">{message}</p>}
    </div>
  );
}
