import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keepQuotedValue, sentenceIsOnPage } from "./farming-label";

describe("label sentences", () => {
  const page = "Do not enter for 12 hours. Do not harvest for 14 days.";

  it("keeps a value only when its sentence is on that page", () => {
    assert.equal(sentenceIsOnPage(page, "Do not enter for 12 hours."), true);
    assert.deepEqual(keepQuotedValue(page, 12, "Do not enter for 12 hours."), {
      value: 12,
      sentence: "Do not enter for 12 hours.",
    });
    assert.deepEqual(keepQuotedValue(page, 24, "Stay out for 24 hours."), { value: null, sentence: null });
  });
});
