import { useQuery } from "@tanstack/react-query";

export function JsClosedNotice({ locationName, date }: { locationName?: string; date?: string }) {
  const ready = !!locationName && !!date;
  const { data } = useQuery<{ closed: boolean; message: string | null }>({
    queryKey: ["/api/media/hours/js-closed", locationName, date],
    queryFn: async () => (await fetch(`/api/media/hours/js-closed?location=${encodeURIComponent(locationName || "")}&date=${encodeURIComponent(date || "")}`, { credentials: "include" })).json(),
    enabled: ready,
  });
  if (!data?.closed || !data.message) return null;
  return <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-3" data-testid="notice-js-closed">{data.message} A private event or function can still be booked after a warning. Check Media Center &gt; Hours if the usual hours should change.</p>;
}

export async function confirmJsOpen(locationName: string | undefined, date: string | undefined) {
  if (!locationName || !date) return true;
  const r = await fetch(`/api/media/hours/js-closed?location=${encodeURIComponent(locationName)}&date=${encodeURIComponent(date)}`, { credentials: "include" });
  if (!r.ok) return true;
  const data = await r.json();
  if (!data?.closed) return true;
  return window.confirm(`${data.message}\n\nThis location is closed on this date. Schedule this function anyway?`);
}
