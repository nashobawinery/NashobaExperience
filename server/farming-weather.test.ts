import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newYorkHourStamp, summarizeHours } from "./farming-weather";

const payload = {
  hrlyFields: ["date", "flags", "prcp", "temp", "rhum", "lwet"],
  hrlyData: [
    ["2026-06-01T08:00:00-04:00", "    ", "0.00", "58.2", "90", "12"],
    ["2026-06-01T09:00:00-04:00", "    ", "0.10", "M", "80", "60"],
    ["2026-06-01T10:00:00-04:00", "F   ", "0.00", "70.0", "50", "0"],
  ],
};

describe("Nicewicz station weather", () => {
  it("names the station and Cornell on an empty reading", () => {
    const report = summarizeHours(null, new Date("2026-12-17T12:00:00Z"));
    assert.equal(report.station.place, "Nicewicz Family Farm, Bolton, Massachusetts");
    assert.equal(report.latest, null);
    assert.match(report.unavailable ?? "", /did not return readings/);
    assert.ok(report.sources.some((source) => source.name.includes("NEWA, Cornell University")));
    assert.ok(report.sources.some((source) => source.name.includes("Nicewicz Family Farm")));
    assert.ok(report.models.some((model) => model.name === "Apple scab" && model.url.includes("newa.cornell.edu")));
    assert.ok(report.models.some((model) => model.name === "Fire blight"));
  });

  it("keeps missing values blank and leaves forecast out of the day total", () => {
    const report = summarizeHours(payload, new Date("2026-06-01T14:00:00Z"));
    assert.equal(report.unavailable, null);
    assert.equal(report.latest?.time.includes("9:00"), true);
    assert.equal(report.latest?.tempF, null);
    assert.equal(report.latest?.mark, "observed");
    assert.equal(report.hours[1].tempF, null);
    assert.equal(report.hours[2].mark, "forecast");
    assert.equal(report.lastDay.leafWetnessMinutes, 72);
    assert.equal(report.lastDay.precipIn, "0.10");
    assert.match(report.modelNote, /does not invent an infection period/);
  });

  it("stamps hours in New York time", () => {
    assert.equal(newYorkHourStamp(new Date("2026-12-17T05:30:00Z")), "2026121700");
  });
});
