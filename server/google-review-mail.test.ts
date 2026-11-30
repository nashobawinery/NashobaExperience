import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RESPONSE_BEGIN,
  RESPONSE_END,
  extractReviewReply,
  reviewIdFromSubject,
  reviewSubject,
} from "./google-review-mail";

const reviewId = "11111111-2222-4333-8444-555555555555";

test("subject keeps the review id through a reply prefix", () => {
  const subject = `Re: ${reviewSubject("Jane D.", 5, reviewId)}`;
  assert.equal(reviewIdFromSubject(subject), reviewId);
});

test("an edited block is posted and the review text above it is not", () => {
  const mail = [
    "A new Google review is ready.",
    "Jane D. wrote: The tasting was wonderful but parking was tight.",
    RESPONSE_BEGIN,
    "Thank you, Jane. We are glad the tasting went well, and we are sorry parking was difficult.",
    "The Nashoba Team",
    RESPONSE_END,
  ].join("\n");

  assert.equal(
    extractReviewReply(mail),
    "Thank you, Jane. We are glad the tasting went well, and we are sorry parking was difficult.\nThe Nashoba Team",
  );
});

test("a reply with no markers uses the text above the quoted message", () => {
  const mail = [
    "Thank you for coming out this weekend. We hope to see you again.",
    "",
    "On Tue, Nov 11, 2026 at 10:00 AM Nashoba Valley Support <support@nashobawinery.com> wrote:",
    "A new Google review is ready.",
  ].join("\n");

  assert.equal(
    extractReviewReply(mail),
    "Thank you for coming out this weekend. We hope to see you again.",
  );
});

test("a phone signature after the response is left off the Google reply", () => {
  const mail = [
    RESPONSE_BEGIN,
    "Thank you for the kind words.",
    "",
    "The Nashoba Team",
    "Sent from my iPhone",
    RESPONSE_END,
  ].join("\n");

  assert.equal(extractReviewReply(mail), "Thank you for the kind words.\n\nThe Nashoba Team");
});

test("an empty reply is not posted", () => {
  assert.equal(extractReviewReply("   "), null);
  assert.equal(extractReviewReply("", `<p>${RESPONSE_BEGIN}</p><p>${RESPONSE_END}</p>`), null);
});
