import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { overlapsPolygon, type PolygonGeometry } from "./farm-block-geometry";

function box(lng0: number, lat0: number, lng1: number, lat1: number): PolygonGeometry {
  return {
    type: "Polygon",
    coordinates: [[
      [lng0, lat0],
      [lng1, lat0],
      [lng1, lat1],
      [lng0, lat1],
      [lng0, lat0],
    ]],
  };
}

const block = box(-71.61, 42.43, -71.6, 42.44);

describe("overlapsPolygon", () => {
  it("is false when two blocks only share an edge", () => {
    assert.equal(overlapsPolygon(block, box(-71.6, 42.43, -71.59, 42.44)), false);
  });

  it("is false when two blocks only share a corner", () => {
    assert.equal(overlapsPolygon(block, box(-71.6, 42.44, -71.59, 42.45)), false);
  });

  it("is true when two blocks share more than 0.01 acre", () => {
    assert.equal(overlapsPolygon(block, box(-71.605, 42.43, -71.595, 42.44)), true);
  });

  it("is true when one block is inside another", () => {
    assert.equal(overlapsPolygon(block, box(-71.608, 42.432, -71.602, 42.438)), true);
  });

  it("is false when two blocks are separate", () => {
    assert.equal(overlapsPolygon(block, box(-71.5, 42.43, -71.49, 42.44)), false);
  });
});
