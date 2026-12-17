import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { costPerAcre, measureOf, priceIsOld } from "./farming-cost";

describe("cost per acre", () => {
  it("multiplies a pound rate by the price per pound", () => {
    assert.deepEqual(
      costPerAcre({ rateMin: 1, rateMax: 2, rateUnit: "lb/acre", stockUnit: "lb", unitCost: 19 }),
      { ok: true, low: 19, high: 38, stockUnit: "lb" },
    );
  });

  it("converts fluid ounces into a gallon price", () => {
    const result = costPerAcre({ rateMin: 16, rateMax: 32, rateUnit: "fl oz/acre", stockUnit: "gal", unitCost: 128 });
    assert.deepEqual(result, { ok: true, low: 16, high: 32, stockUnit: "gal" });
  });

  it("refuses a plain ounce and a weight to volume conversion", () => {
    assert.equal(costPerAcre({ rateMin: 8, rateMax: 8, rateUnit: "oz/acre", stockUnit: "lb", unitCost: 10 }).ok, false);
    assert.equal(measureOf("oz"), "ambiguous");
    const mixed = costPerAcre({ rateMin: 1, rateMax: 1, rateUnit: "lb/acre", stockUnit: "gal", unitCost: 10 });
    assert.equal(mixed.ok, false);
    if (!mixed.ok) assert.match(mixed.message, /Weight and volume/);
  });

  it("asks for gallons per acre when the rate is per 100 gallons", () => {
    const missing = costPerAcre({ rateMin: 1, rateMax: 1, rateUnit: "pt/100 gal", stockUnit: "gal", unitCost: 40 });
    assert.equal(missing.ok, false);
    const priced = costPerAcre({ rateMin: 1, rateMax: 2, rateUnit: "pt/100 gal", stockUnit: "gal", unitCost: 128, gallonsPerAcre: 100 });
    assert.deepEqual(priced, { ok: true, low: 16, high: 32, stockUnit: "gal" });
  });

  it("marks a price older than twelve months", () => {
    assert.equal(priceIsOld("2025-01-01", "2026-01-02"), true);
    assert.equal(priceIsOld("2026-01-01", "2026-12-01"), false);
  });
});
