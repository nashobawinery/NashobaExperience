import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

type WeatherHour = {
  time: string;
  tempF: string | null;
  relativeHumidity: string | null;
  precipIn: string | null;
  leafWetnessMinutes: string | null;
  mark: string;
};

type WeatherReport = {
  station: { name: string; place: string; network: string };
  sources: { name: string; role: string; url: string }[];
  disclaimer: string;
  latest: WeatherHour | null;
  hours: WeatherHour[];
  lastDay: { leafWetnessMinutes: number | null; precipIn: string | null };
  models: { name: string; fruit: string; url: string; source: string }[];
  modelNote: string;
  unavailable: string | null;
};

function blank(value: string | null): string {
  return value ?? "not available";
}

export default function FarmStationWeather() {
  const weather = useQuery<WeatherReport>({
    queryKey: ["/api/farming/weather"],
    queryFn: async () => (await apiRequest("GET", "/api/farming/weather")).json(),
    refetchInterval: 60 * 60 * 1000,
  });

  if (weather.isLoading) return <p className="text-sm">Loading the Nicewicz Family Farm station.</p>;
  if (weather.error || !weather.data) return <p className="text-sm text-destructive">The station reading could not be loaded.</p>;
  const report = weather.data;
  const peak = Math.max(60, ...report.hours.map((hour) => Number(hour.leafWetnessMinutes) || 0));

  return (
    <section className="grid gap-3 rounded-md border p-3 text-sm" data-testid="farm-station-weather">
      <div>
        <h2 className="font-semibold">Weather and disease models</h2>
        <p className="text-muted-foreground">{report.station.place} · {report.station.network} station {report.station.name}</p>
      </div>
      {report.unavailable && <p>{report.unavailable}</p>}
      {report.latest && (
        <p>
          Latest {report.latest.mark} hour, {report.latest.time}: {blank(report.latest.tempF)} °F, humidity {blank(report.latest.relativeHumidity)}%, rain {blank(report.latest.precipIn)} in, leaf wetness {blank(report.latest.leafWetnessMinutes)} min.
          {" "}Past 24 observed hours: leaf wetness {report.lastDay.leafWetnessMinutes ?? "not available"} min, rain {report.lastDay.precipIn ?? "not available"} in.
        </p>
      )}
      {report.hours.length > 0 && (
        <div className="grid gap-2">
          <p className="text-muted-foreground">Leaf wetness, minutes in each of the last {report.hours.length} hours. Taller means wetter. From the Nicewicz Family Farm station on NEWA.</p>
          <div className="flex h-16 items-end gap-1" aria-hidden="true">
            {report.hours.map((hour) => (
              <div
                key={hour.time}
                className="flex-1 rounded-sm bg-sky-700"
                style={{ height: `${Math.max(4, ((Number(hour.leafWetnessMinutes) || 0) / peak) * 100)}%` }}
                title={`${hour.time}: ${blank(hour.leafWetnessMinutes)} min, ${hour.mark}`}
              />
            ))}
          </div>
          <table className="w-full text-left">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Hour</th>
                <th className="py-1 pr-2 font-medium">°F</th>
                <th className="py-1 pr-2 font-medium">Humidity</th>
                <th className="py-1 pr-2 font-medium">Rain in</th>
                <th className="py-1 pr-2 font-medium">Wet min</th>
                <th className="py-1 font-medium">NEWA mark</th>
              </tr>
            </thead>
            <tbody>
              {report.hours.map((hour) => (
                <tr key={hour.time} className="border-t">
                  <td className="py-1 pr-2">{hour.time}</td>
                  <td className="py-1 pr-2">{blank(hour.tempF)}</td>
                  <td className="py-1 pr-2">{blank(hour.relativeHumidity)}</td>
                  <td className="py-1 pr-2">{blank(hour.precipIn)}</td>
                  <td className="py-1 pr-2">{blank(hour.leafWetnessMinutes)}</td>
                  <td className="py-1">{hour.mark}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="grid gap-2">
        <h3 className="font-medium">Cornell disease models for this station</h3>
        <p>{report.modelNote}</p>
        <ul className="grid gap-2">
          {report.models.map((model) => (
            <li key={model.name}>
              <a className="font-medium text-sky-800 underline" href={model.url} target="_blank" rel="noreferrer">{model.name}</a>
              <span> · {model.fruit}. {model.source}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-1">
        <h3 className="font-medium">Where this information comes from</h3>
        <ul className="grid gap-1">
          {report.sources.map((source) => (
            <li key={source.name}>
              <a className="font-medium text-sky-800 underline" href={source.url} target="_blank" rel="noreferrer">{source.name}</a>
              <span> · {source.role}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">{report.disclaimer}</p>
      </div>
    </section>
  );
}
