import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { correspondenceTabYears, defaultCorrespondenceYear } from "./farming-scout-years";

describe("correspondence year tabs", () => {
  it("keeps 2026 before December and adds 2027 on December 1", () => {
    assert.deepEqual(correspondenceTabYears(new Date("2026-11-30T17:00:00Z")), [2026]);
    assert.deepEqual(correspondenceTabYears(new Date("2026-12-01T05:00:00Z")), [2026, 2027]);
    assert.equal(defaultCorrespondenceYear(new Date("2026-12-19T12:00:00Z")), 2026);
  });

  it("adds the next year each December 1 and keeps a later saved year", () => {
    assert.deepEqual(correspondenceTabYears(new Date("2027-11-30T17:00:00Z")), [2026, 2027]);
    assert.deepEqual(correspondenceTabYears(new Date("2027-12-01T05:00:00Z")), [2026, 2027, 2028]);
    assert.deepEqual(correspondenceTabYears(new Date("2026-12-19T12:00:00Z"), [2028]), [2026, 2027, 2028]);
  });
});
