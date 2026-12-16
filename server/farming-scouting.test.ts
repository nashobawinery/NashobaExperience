import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aiFinishWasCutOff, calendarDate, findingsToRedraft, matchWrittenBlock, mergeDraftFindings, nextBlockMatch, quoteIsInText, readFindingDraft, readScoutingImport } from "./farming-scouting";

const problems = new Set(["apple_scab"]);

function file(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value));
}

describe("scouting import checks", () => {
  it("rejects a file that is not the import format", () => {
    const result = readScoutingImport(file({ format: "other", version: 1 }), problems);
    assert.equal(result.ok, false);
  });

  it("rejects a quote that is not in the report text", () => {
    const result = readScoutingImport(file({
      format: "nashoba-scouting-import",
      version: 1,
      kind: "general",
      scout: { name: "Example Scout", emails: ["scout@example.com"] },
      reports: [{
        title: "Example",
        report_date: "2026-05-01",
        sent_at: "2026-05-01T12:00:00Z",
        message_id: "example-1",
        body_text: "Scab was seen on the apples.",
        import_note: null,
        findings: [{ crop: "apple", problem_key: "apple_scab", problem_text: "Apple scab", growth_stage: "bloom", advice: "Watch it.", quote: "not in the text" }],
      }],
    }), problems);
    assert.equal(result.ok, false);
  });

  it("accepts a small general import", () => {
    const result = readScoutingImport(file({
      format: "nashoba-scouting-import",
      version: 1,
      kind: "general",
      scout: { name: "Example Scout", company: "Example", emails: ["scout@example.com"] },
      reports: [{
        title: "Example",
        report_date: "2026-05-01",
        sent_at: "2026-05-01T12:00:00Z",
        message_id: "example-1",
        body_text: "Scab was seen on the apples.",
        import_note: "Example note",
        findings: [{ crop: "apple", problem_key: "apple_scab", problem_text: "Apple scab", growth_stage: "bloom", advice: "Watch it.", quote: "Scab was seen" }],
      }],
    }), problems);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.file.reports[0].findings.length, 1);
  });
});

describe("scouting findings", () => {
  it("keeps a quote only when it is in the text", () => {
    assert.equal(quoteIsInText("Scab was seen", "Scab was seen on the apples."), true);
    assert.equal(quoteIsInText("not written", "Scab was seen on the apples."), false);
  });

  it("matches one block code or name and leaves two matches blank", () => {
    const blocks = [
      { id: "a", code: "A1", name: "North" },
      { id: "b", code: "B2", name: "South" },
    ];
    assert.equal(matchWrittenBlock("A1", blocks), "a");
    assert.equal(matchWrittenBlock("south", blocks), "b");
    assert.equal(matchWrittenBlock("missing", blocks), null);
    assert.equal(matchWrittenBlock("A1", [...blocks, { id: "c", code: "A1", name: "Other" }]), null);
  });

  it("drops a drafted finding whose quote is not in the text", () => {
    const drafts = readFindingDraft(
      JSON.stringify({ findings: [
        { block_as_written: "A1", crop: "apple", problem: "apple_scab", amount_seen: "a few", growth_stage: "bloom", advice: "Watch it.", quote: "Scab was seen" },
        { block_as_written: "A1", crop: "apple", problem: "apple_scab", amount_seen: "many", growth_stage: "bloom", advice: "Spray.", quote: "invented sentence" },
      ] }),
      "Scab was seen on the apples.",
      [{ id: "a", code: "A1", name: "North" }],
    );
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].blockId, "a");
    assert.equal(drafts[0].quote, "Scab was seen");
  });
});

const sample = {
  blockId: null,
  blockAsWritten: null,
  crop: "apple",
  problemKey: "apple_scab",
  problemText: "Apple scab",
  amountSeen: "a few",
  growthStage: "bloom",
  advice: "Watch it.",
  quote: "Scab was seen",
};

describe("finding draft merge", () => {
  it("keeps work a person already confirmed, dismissed, imported, or edited", () => {
    const untouched = { ...sample, quote: "Old draft line" };
    const incoming = { ...sample, quote: "A new scab note", advice: "Look again." };
    const merged = mergeDraftFindings([
      { id: "confirmed", status: "confirmed", ...sample, quote: "Keep confirmed", aiVersion: { ...sample, quote: "Keep confirmed" } },
      { id: "dismissed", status: "dismissed", ...sample, quote: "Keep dismissed", aiVersion: null },
      { id: "imported", status: "draft", ...sample, quote: "Keep imported", aiVersion: null },
      { id: "edited", status: "draft", ...sample, quote: "Person changed this", aiVersion: { ...sample, quote: "Old quote" } },
      { id: "untouched", status: "draft", ...untouched, aiVersion: untouched },
    ], [
      { ...sample, quote: "Keep confirmed" },
      { ...sample, quote: "Person changed this" },
      incoming,
    ]);
    assert.deepEqual(merged.removeIds, ["untouched"]);
    assert.equal(merged.add.length, 1);
    assert.deepEqual(merged.add[0], incoming);
  });
});

describe("quote no longer in the text", () => {
  it("sends a confirmed finding back to draft when its quote is gone", () => {
    const ids = findingsToRedraft([
      { id: "gone", status: "confirmed", quote: "Scab was seen" },
      { id: "still", status: "confirmed", quote: "Leaves look fine" },
      { id: "draft", status: "draft", quote: "Scab was seen" },
    ], "Leaves look fine today.");
    assert.deepEqual(ids, ["gone"]);
  });
});

describe("scouting date", () => {
  it("rejects a date that is not on the calendar", () => {
    const result = calendarDate("2026-02-30", "Scouting date");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.message, "Scouting date must be a real date.");
    }
  });

  it("keeps a real date", () => {
    assert.deepEqual(calendarDate("2026-02-28", "Scouting date"), { ok: true, value: "2026-02-28" });
  });
});

describe("block rematch", () => {
  const blocks = [{ id: "north", code: "A1", name: "North" }];

  it("leaves a finding alone when its block does not change", () => {
    assert.equal(nextBlockMatch({ status: "confirmed", blockId: "north", blockAsWritten: "A1" }, "orchard", blocks), null);
    assert.equal(nextBlockMatch({ status: "confirmed", blockId: null, blockAsWritten: "missing" }, "orchard", blocks), null);
  });

  it("sends a confirmed finding back to draft when its block changes", () => {
    assert.deepEqual(
      nextBlockMatch({ status: "confirmed", blockId: "old", blockAsWritten: "North" }, "orchard", blocks),
      { blockId: "north", demote: true },
    );
    assert.deepEqual(
      nextBlockMatch({ status: "draft", blockId: null, blockAsWritten: "A1" }, "orchard", blocks),
      { blockId: "north", demote: false },
    );
  });
});

describe("cut-off reading", () => {
  it("saves nothing when the model did not finish", () => {
    assert.equal(aiFinishWasCutOff("length"), true);
    assert.equal(aiFinishWasCutOff(null), true);
    assert.equal(aiFinishWasCutOff("stop"), false);
  });
});
