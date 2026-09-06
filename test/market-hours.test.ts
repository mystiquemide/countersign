import assert from "node:assert/strict";
import test from "node:test";
import { getUsEquitySession } from "../src/lib/market-hours";

function timestamp(value: string): bigint {
  return BigInt(Math.floor(Date.parse(value) / 1000));
}

test("Labor Day is closed even during regular session hours", () => {
  const session = getUsEquitySession(timestamp("2026-09-07T14:00:00.000Z"));
  assert.equal(session.isOpen, false);
  assert.equal(session.reason, "Labor Day");
});

test("a regular weekday session is open", () => {
  const session = getUsEquitySession(timestamp("2026-09-08T14:00:00.000Z"));
  assert.equal(session.isOpen, true);
  assert.equal(session.reason, "regular session");
});

test("weekends and overnight hours are closed", () => {
  assert.equal(getUsEquitySession(timestamp("2026-09-06T14:00:00.000Z")).reason, "weekend");
  assert.equal(getUsEquitySession(timestamp("2026-09-09T02:00:00.000Z")).reason, "overnight");
});
