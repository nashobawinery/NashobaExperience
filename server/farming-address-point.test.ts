import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { censusPoint, locationAddressLine } from "./farming-locations";

describe("location address point", () => {
  it("builds the address from the location fields", () => {
    assert.equal(locationAddressLine({
      address: "100 Main Street",
      town: "Bolton",
      state: "MA",
      zip: "01740",
    }), "100 Main Street, Bolton, MA, 01740");
    assert.equal(locationAddressLine({ address: "  ", town: null, state: "MA", zip: null }), "MA");
    assert.equal(locationAddressLine({ address: null, town: null, state: null, zip: null }), "");
  });

  it("reads a placed address and ignores a missed one", () => {
    assert.deepEqual(censusPoint({
      result: { addressMatches: [{ coordinates: { x: -71.56, y: 42.44 } }] },
    }), { lat: 42.44, lng: -71.56 });
    assert.equal(censusPoint({ result: { addressMatches: [] } }), null);
    assert.equal(censusPoint({ result: { addressMatches: [{ coordinates: { x: "no", y: 42 } }] } }), null);
    assert.equal(censusPoint(null), null);
  });
});
