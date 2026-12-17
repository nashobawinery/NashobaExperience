import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addHours,
  formatNewYork,
  instantInNewYork,
  mixClearance,
  productTotal,
  stillClosed,
  tankLoads,
  treatedAcres,
  waterGallons,
} from "./farming-calc";

describe("spray amounts", () => {
  it("splits an alternate-row spray into a full tank and a partial tank", () => {
    const acres = treatedAcres(2.4, "alternate_row");
    const product = productTotal(3, acres);
    const water = waterGallons(100, acres);
    const tanks = tankLoads(water, 100, product);
    assert.equal(acres, 1.2);
    assert.equal(product, 3.6);
    assert.equal(water, 120);
    assert.equal(tanks.fullTanks, 1);
    assert.equal(tanks.fullProduct, 3);
    assert.equal(tanks.remainderGallons, 20);
    assert.equal(tanks.remainderProduct, 0.6);
  });
});

describe("re-entry and harvest", () => {
  const ended = instantInNewYork("2026-05-01", 10, 0);

  it("uses the longest re-entry and the longest harvest interval", () => {
    const clearance = mixClearance(ended, [
      { reiHours: 12, phiDays: 7 },
      { reiHours: 24, phiDays: 14 },
    ]);
    assert.equal(clearance.known, true);
    if (clearance.known) {
      assert.equal(formatNewYork(clearance.clearsAt).includes("May 2"), true);
      assert.match(formatNewYork(clearance.clearsAt), /10:00/);
      assert.equal(clearance.harvestOn, "2026-05-15");
    }
  });

  it("stays unknown when a product has no harvest interval", () => {
    assert.deepEqual(mixClearance(ended, [{ reiHours: 24, phiDays: null }]), { known: false });
  });

  it("opens at the exact re-entry time and stays closed one minute before", () => {
    const clears = addHours(ended, 24);
    assert.equal(stillClosed(new Date(clears.getTime() - 60_000), clears), true);
    assert.equal(stillClosed(clears, clears), false);
  });

  it("counts a real 24 hours across the March clock change", () => {
    const start = instantInNewYork("2026-03-07", 10, 0);
    const clears = addHours(start, 24);
    assert.match(formatNewYork(clears), /Mar 8/);
    assert.match(formatNewYork(clears), /11:00/);
  });
});
