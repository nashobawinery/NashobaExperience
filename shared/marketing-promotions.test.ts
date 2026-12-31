import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SEED_2027_PROMOTIONS,
  isoDate,
  pickLiveAndNext,
  priorYearWindow,
  type MarketingPromotion,
} from "./marketing-promotions";

function campaign(partial: Partial<MarketingPromotion> & Pick<MarketingPromotion, "id" | "name" | "startDate" | "endDate">): MarketingPromotion {
  return {
    year: 2027,
    offer: "Offer",
    salesChannel: "both",
    audience: "Guests",
    offerType: "bundle",
    status: "planned",
    earlyAccessStart: null,
    earlyAccessEnd: null,
    shippingCutoff: null,
    prepNotes: "",
    setupNotes: "",
    promoCode: null,
    checklist: {
      email: false,
      sms: false,
      social: false,
      onsite: false,
      shopifyOfferLive: false,
      toastOfferLive: false,
    },
    resultNotes: "",
    createdAt: null,
    updatedAt: null,
    ...partial,
  };
}

test("the revised 2027 calendar seeds eighteen campaigns with the planned date fixes", () => {
  assert.equal(SEED_2027_PROMOTIONS.length, 18);
  assert.deepEqual(
    SEED_2027_PROMOTIONS.map((row) => row.name),
    [
      "New Year Cellar",
      "Valentine's Day",
      "Discover Nashoba",
      "Easter table",
      "Spring Wine Collection",
      "AVA First Anniversary",
      "Mother's Day",
      "Memorial Day weekend",
      "Father's Day and Summer Sipping",
      "Red, White and Blue",
      "Summer Send-Off",
      "Labor Day weekend",
      "Estate Harvest Collection",
      "Taste of Fall",
      "Thanksgiving",
      "Black Friday weekend",
      "Cyber Monday",
      "Holiday Gifting",
    ],
  );

  const byName = Object.fromEntries(SEED_2027_PROMOTIONS.map((row) => [row.name, row]));
  assert.equal(byName["New Year Cellar"].earlyAccessStart, "2027-01-01");
  assert.equal(byName["New Year Cellar"].earlyAccessEnd, "2027-01-02");
  assert.equal(byName["Valentine's Day"].shippingCutoff, "2027-02-10");
  assert.equal(byName["AVA First Anniversary"].startDate, "2027-04-23");
  assert.equal(byName["AVA First Anniversary"].endDate, "2027-04-26");
  assert.equal(byName["Mother's Day"].shippingCutoff, "2027-05-05");
  assert.equal(byName["Thanksgiving"].endDate, "2027-11-24");
  assert.equal(byName["Black Friday weekend"].earlyAccessStart, "2027-11-25");
  assert.equal(byName["Cyber Monday"].endDate, "2027-12-02");
  assert.equal(byName["Cyber Monday"].salesChannel, "online");
  assert.equal(byName["Holiday Gifting"].shippingCutoff, "2027-12-15");
  assert.equal(byName["Memorial Day weekend"].salesChannel, "in_store");
  assert.equal(byName["Labor Day weekend"].salesChannel, "in_store");
});

test("live campaign is the current window and next is the following start", () => {
  const promotions = [
    campaign({ id: 1, name: "New Year Cellar", startDate: "2027-01-01", endDate: "2027-01-10" }),
    campaign({ id: 2, name: "Valentine's Day", startDate: "2027-02-01", endDate: "2027-02-14" }),
    campaign({ id: 3, name: "Cancelled spring", startDate: "2027-03-01", endDate: "2027-03-10", status: "cancelled" }),
  ];

  const beforeYear = pickLiveAndNext(promotions, "2026-12-31");
  assert.equal(beforeYear.live, null);
  assert.equal(beforeYear.next?.name, "New Year Cellar");

  const duringNewYear = pickLiveAndNext(promotions, "2027-01-05");
  assert.equal(duringNewYear.live?.name, "New Year Cellar");
  assert.equal(duringNewYear.next?.name, "Valentine's Day");
});

test("overlapping windows prefer the campaign that started most recently", () => {
  const promotions = [
    campaign({ id: 17, name: "Cyber Monday", startDate: "2027-11-29", endDate: "2027-12-02" }),
    campaign({ id: 18, name: "Holiday Gifting", startDate: "2027-12-01", endDate: "2027-12-24" }),
  ];
  const picked = pickLiveAndNext(promotions, "2027-12-01");
  assert.equal(picked.live?.name, "Holiday Gifting");
  assert.equal(picked.next, null);
});

test("results compare the same calendar dates in the prior year", () => {
  assert.deepEqual(priorYearWindow("2027-01-01", "2027-01-10"), {
    startDate: "2026-01-01",
    endDate: "2026-01-10",
  });
  assert.equal(isoDate("2027-02-10T00:00:00.000Z"), "2027-02-10");
});
