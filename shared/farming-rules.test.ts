import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intervalOpen, mixDecision, publicHttpsUrl, readMixRules, seasonBlocked } from "./farming-rules";

describe("farming rules", () => {
  it("checks season and interval limits", () => {
    assert.equal(seasonBlocked(2, 4, 2, 2, 10), "season applications");
    assert.equal(seasonBlocked(1, 9, 2, 4, 10), "season amount");
    assert.equal(seasonBlocked(1, 1, 1, null, null), null);
    assert.equal(intervalOpen("2026-05-01", 7, "2026-05-07"), false);
    assert.equal(intervalOpen("2026-05-01", 7, "2026-05-08"), true);
    assert.equal(intervalOpen(null, 7, "2026-05-08"), true);
  });

  it("blocks a numbered mix clash and asks when the label gives no number", () => {
    const oil = readMixRules([{ material: "oil", statement: "Do not mix with oil.", daysBefore: null, daysAfter: null }])[0];
    const captan = readMixRules([{ material: "captan", statement: "Wait 10 days.", daysBefore: 10, daysAfter: 10 }])[0];
    assert.equal(mixDecision(oil, null, "2026-05-01", true), "confirm");
    assert.equal(mixDecision(oil, "2026-04-01", "2026-05-01", false), "confirm");
    assert.equal(mixDecision(captan, null, "2026-05-01", true), "block");
    assert.equal(mixDecision(captan, "2026-04-25", "2026-05-01", false), "block");
    assert.equal(mixDecision(captan, "2026-04-01", "2026-05-01", false), "ok");
  });

  it("keeps reference addresses on the public web", () => {
    assert.equal(publicHttpsUrl("https://netreefruit.org/guide").ok, true);
    assert.equal(publicHttpsUrl("http://netreefruit.org").ok, false);
    assert.equal(publicHttpsUrl("https://127.0.0.1/guide").ok, false);
    assert.equal(publicHttpsUrl("https://user:pass@netreefruit.org").ok, false);
    assert.equal(publicHttpsUrl("https://192.168.1.8/guide").ok, false);
  });
});
