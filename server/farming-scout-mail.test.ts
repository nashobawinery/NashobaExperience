import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dkimPasses, matchScout, plainText, unverifiedNote } from "./farming-scout-mail";

const scouts = [{ id: "scout-1", emails: ["Scout@Example.com"] }];

describe("scout email matching", () => {
  it("matches an active scout and a winery forward of that address", () => {
    assert.deepEqual(matchScout("scout@example.com", "", scouts), { scoutId: "scout-1", address: "scout@example.com", forwarded: false });
    const forwarded = "Hello\nFrom: Scout Name <scout@example.com>\nThe weekly note";
    assert.equal(matchScout("person@nashobawinery.com", forwarded, scouts)?.forwarded, true);
    assert.equal(matchScout("person@other.com", forwarded, scouts), null);
  });

  it("marks an unverified or forwarded sender", () => {
    assert.equal(dkimPasses("{@example.com : pass}", "example.com"), true);
    assert.equal(unverifiedNote("{@example.com : pass}", "scout@example.com", false), null);
    assert.equal(unverifiedNote("{@example.com : fail}", "scout@example.com", false), "Sender not verified. Check before confirming.");
    assert.equal(unverifiedNote("{@example.com : pass}", "scout@example.com", true), "Sender not verified. Check before confirming.");
  });

  it("makes plain text from html when there is no text part", () => {
    assert.equal(plainText("", "<p>Hello&amp; <b>there</b></p>"), "Hello& there");
    assert.equal(plainText("Keep this", "<p>Ignore</p>"), "Keep this");
  });
});
