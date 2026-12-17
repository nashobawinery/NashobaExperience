import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import FarmStationWeather from "./FarmStationWeather";

type Line = { tone: "red" | "orange" | "blue" | "gray" | "green"; text: string };
type Board = {
  postingsDue: number;
  practiceLeftOut: number;
  locations: { id: string; name: string; blocks: { id: string; code: string; name: string; status: string; harvest: string | null; unknown: boolean; lines?: Line[] }[] }[];
};

const toneClass: Record<Line["tone"], string> = {
  red: "text-red-700",
  orange: "text-orange-700",
  blue: "text-sky-800",
  gray: "text-muted-foreground",
  green: "text-green-800",
};

export default function FarmToday() {
  const board = useQuery<Board>({
    queryKey: ["/api/farming/today"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/today")).json(),
    refetchInterval: 60_000,
  });
  return (
    <div className="grid gap-4">
      <FarmStationWeather />
      {board.isLoading ? <p className="text-sm">Loading today's blocks.</p> : null}
      {board.error || (!board.isLoading && !board.data) ? <p className="text-sm text-destructive">Today's blocks could not be loaded.</p> : null}
      {board.data ? <p className="text-sm">{board.data.postingsDue} posting{board.data.postingsDue === 1 ? "" : "s"} due. {board.data.practiceLeftOut} practice spray{board.data.practiceLeftOut === 1 ? "" : "s"} left out of the legal totals. This board refreshes every minute.</p> : null}
      {board.data?.locations.map((location) => (
        <section key={location.id} className="grid gap-2">
          <h2 className="font-semibold">{location.name}</h2>
          {location.blocks.length === 0 && <p className="text-sm text-muted-foreground">No active blocks.</p>}
          {location.blocks.map((block) => (
            <article key={block.id} className="grid gap-1 rounded-md border p-3 text-sm">
              <p className="font-medium">{block.code} · {block.name}</p>
              {(block.lines ?? [{ tone: block.unknown ? "gray" : block.status.startsWith("KEEP") || block.status.startsWith("Keep") ? "red" : "green", text: block.status }]).map((line, index) => (
                <p key={`${block.id}-${index}`} className={toneClass[line.tone]}>{line.text}</p>
              ))}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
