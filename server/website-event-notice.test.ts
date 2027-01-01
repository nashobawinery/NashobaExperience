import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bostonToday,
  EVENT_NOTICE_RECIPIENTS,
  formatToastEventNotice,
  isPastToastEventDate,
  isToastPrivateFunction,
  OPENTABLE_SIGN_IN,
  openTableWarning,
  placeOfNotice,
  readToastEventNotice,
  type ToastNoticeMaps,
} from "./website-event-notice";

const maps: ToastNoticeMaps = {
  centers: { rc1: "Restaurant" },
  tables: { t1: "PD1" },
  dining: { d1: "Dine In" },
  areas: { a1: "Restaurant" },
  servers: { s1: "Cindy Pelletier" },
};

const order = {
  guid: "order-1",
  source: "Invoice",
  displayNumber: "42",
  promisedDate: "2026-10-03T21:30:00.000Z",
  openedDate: "2026-09-01T15:00:00.000Z",
  createdDate: "2026-09-01T15:00:00.000Z",
  modifiedDate: "2026-09-02T15:00:00.000Z",
  duration: "PT4H",
  numberOfGuests: 40,
  revenueCenter: { guid: "rc1" },
  diningOption: { guid: "d1" },
  table: { guid: "t1" },
  serviceArea: { guid: "a1" },
  server: { guid: "s1" },
  checks: [{
    displayNumber: "1",
    tabName: "Watson dinner",
    paymentStatus: "CLOSED",
    amount: 2000,
    taxAmount: 140,
    totalAmount: 2140,
    customer: { firstName: "Christopher", lastName: "Watson", email: "guest@example.com", phone: "9785551212" },
    payments: [{ type: "CREDIT", amount: 2140, tipAmount: 0 }],
    appliedServiceCharges: [{ name: "Gratuity", chargeAmount: 400 }],
    selections: [
      { displayName: "Rental Restaurant 2000", quantity: 1, price: 2000, modifiers: [] },
      { displayName: "Pistachio Crusted Salmon", quantity: 13, price: 494, modifiers: [{ displayName: "Medium" }], specialRequest: "No dairy" },
    ],
  }],
};

test("staff notices go to Anne, Justin, Chef Matt, and Cindy", () => {
  assert.deepEqual(EVENT_NOTICE_RECIPIENTS.map((person) => person.email), [
    "aparrow@nashobawinery.com",
    "jp@nashobawinery.com",
    "chefmatt@nashobawinery.com",
    "crp@nashobawinery.com",
  ]);
});

test("invoice and catering orders are private functions", () => {
  assert.equal(isToastPrivateFunction(order), true);
  assert.equal(isToastPrivateFunction({ ...order, source: "Catering" }), true);
  assert.equal(isToastPrivateFunction({ ...order, source: "In Store" }), false);
  assert.equal(isToastPrivateFunction({ ...order, voided: true }), false);
});

test("a restaurant rental is labeled J's Restaurant", () => {
  assert.equal(placeOfNotice(order, maps), "J’s Restaurant");
});

test("the notice includes every Toast detail staff need", () => {
  const notice = readToastEventNotice(order, maps);
  assert.ok(notice);
  const mail = formatToastEventNotice(notice!);
  assert.match(mail.subject, /J’s Restaurant/);
  assert.match(mail.subject, /Christopher Watson/);
  for (const bit of [
    "Christopher Watson",
    "guest@example.com",
    "9785551212",
    "Rental Restaurant 2000",
    "Pistachio Crusted Salmon",
    "No dairy",
    "Medium",
    "Watson dinner",
    "Cindy Pelletier",
    "PD1",
    "40",
    "Invoice",
    "Gratuity",
    "CREDIT",
    "OpenTable reservations are still open",
    "Please close OpenTable",
    OPENTABLE_SIGN_IN,
  ]) {
    assert.match(mail.text, new RegExp(bit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(mail.html, new RegExp(bit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(mail.subject, /Close OpenTable/);
  assert.match(mail.html, /Sign in to OpenTable/);
});

test("past event dates are not treated as new notices", () => {
  assert.equal(bostonToday(new Date("2027-01-01T12:00:00.000Z")), "2027-01-01");
  assert.equal(isPastToastEventDate("2026-05-28", "2027-01-01"), true);
  assert.equal(isPastToastEventDate("2026-08-22", "2026-12-31"), true);
  assert.equal(isPastToastEventDate("2027-01-01", "2027-01-01"), false);
  assert.equal(isPastToastEventDate("2027-01-02", "2027-01-01"), false);
});

test("a Pavilion booking does not ask staff to close OpenTable", () => {
  const pavilion = {
    ...order,
    revenueCenter: { guid: "pav" },
    table: { guid: "pav1" },
    checks: [{ ...order.checks[0], selections: [{ displayName: "Pavilion Rental 3250", quantity: 1, price: 3250, modifiers: [] }] }],
  };
  const notice = readToastEventNotice(pavilion, { ...maps, centers: { pav: "Pavilion Beverages" }, tables: { pav1: "PAV1" } });
  assert.ok(notice);
  assert.equal(notice?.place, "The Pavilion");
  assert.equal(openTableWarning(notice!), "");
  assert.doesNotMatch(formatToastEventNotice(notice!).text, /OpenTable/);
});
