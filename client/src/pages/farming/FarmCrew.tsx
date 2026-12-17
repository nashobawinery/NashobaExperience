import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Person = { id: string; firstName: string; lastName: string };
type Applicator = { id: string; fullName: string; platformUserId: string | null; licenseType: string | null; licenseNumber: string | null; licenseExpires: string | null; active: boolean };
type Sprayer = { id: string; name: string; tankGallons: string; lastCalibratedOn: string | null; active: boolean };
type Crew = { applicators: Applicator[]; sprayers: Sprayer[]; people: Person[] };

const field = "h-11 rounded-md border bg-background px-3";

export default function FarmCrew({ canWrite }: { canWrite: boolean }) {
  const crew = useQuery<Crew>({ queryKey: ["/api/farming/settings/crew"], queryFn: async () => (await apiRequest("GET", "/api/farming/settings/crew")).json() });
  const [name, setName] = useState("");
  const [userId, setUserId] = useState("");
  const [licenseType, setLicenseType] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [licenseExpires, setLicenseExpires] = useState("");
  const [sprayer, setSprayer] = useState("");
  const [tank, setTank] = useState("");
  const [calibrated, setCalibrated] = useState("");
  const [message, setMessage] = useState("");

  async function saveApplicator(event: React.FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/farming/settings/applicators", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fullName: name, platformUserId: userId, licenseType, licenseNumber, licenseExpires }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not save the applicator." }));
    setMessage(response.ok ? "Applicator saved." : (payload.message ?? "Could not save the applicator."));
    if (response.ok) {
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/settings/crew"] });
    }
  }

  async function saveSprayer(event: React.FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/farming/settings/sprayers", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: sprayer, tankGallons: Number(tank), lastCalibratedOn: calibrated }),
    });
    const payload = await response.json().catch(() => ({ message: "Could not save the sprayer." }));
    setMessage(response.ok ? "Sprayer saved." : (payload.message ?? "Could not save the sprayer."));
    if (response.ok) {
      setSprayer("");
      setTank("");
      await queryClient.invalidateQueries({ queryKey: ["/api/farming/settings/crew"] });
    }
  }

  return (
    <div className="grid gap-4">
      {(crew.data?.applicators ?? []).map((person) => (
        <p key={person.id} className="text-sm">{person.fullName} · {person.licenseType || "No license type"} {person.licenseNumber || ""} · expires {person.licenseExpires || "not set"}{person.active ? "" : " · inactive"}</p>
      ))}
      {(crew.data?.sprayers ?? []).map((item) => (
        <p key={item.id} className="text-sm">{item.name} · {item.tankGallons} gal tank · calibrated {item.lastCalibratedOn || "not on file"}</p>
      ))}
      {canWrite && (
        <>
          <form className="grid max-w-xl gap-2" onSubmit={(event) => void saveApplicator(event)}>
            <Input className="h-11" placeholder="Applicator name" value={name} onChange={(event) => setName(event.target.value)} />
            <select className={field} value={userId} onChange={(event) => setUserId(event.target.value)}>
              <option value="">Link a Nashoba login</option>
              {(crew.data?.people ?? []).map((person) => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
            </select>
            <Input className="h-11" placeholder="License type" value={licenseType} onChange={(event) => setLicenseType(event.target.value)} />
            <Input className="h-11" placeholder="License number" value={licenseNumber} onChange={(event) => setLicenseNumber(event.target.value)} />
            <Input className="h-11" type="date" value={licenseExpires} onChange={(event) => setLicenseExpires(event.target.value)} />
            <Button type="submit" className="min-h-11 w-fit">Add applicator</Button>
          </form>
          <form className="grid max-w-xl gap-2" onSubmit={(event) => void saveSprayer(event)}>
            <Input className="h-11" placeholder="Sprayer name" value={sprayer} onChange={(event) => setSprayer(event.target.value)} />
            <Input className="h-11" placeholder="Tank gallons" value={tank} onChange={(event) => setTank(event.target.value)} />
            <Input className="h-11" type="date" value={calibrated} onChange={(event) => setCalibrated(event.target.value)} />
            <Button type="submit" className="min-h-11 w-fit">Add sprayer</Button>
          </form>
        </>
      )}
      {message && <p className="text-sm">{message}</p>}
    </div>
  );
}
