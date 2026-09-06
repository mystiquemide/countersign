import assert from "node:assert/strict";
import test from "node:test";
import { InputValidationError, parsePreflightRequest } from "../src/server/validation";

test("canonical ticker resolves to its checksum address", () => {
  const result = parsePreflightRequest({ token: "nvda", amountUsdc: "10.50" });
  assert.equal(result.token.config?.symbol, "NVDAc");
  assert.equal(result.amountUsdc, "10.5");
  assert.equal(result.amountRaw, BigInt(10_500_000));
});

test("valid unknown addresses remain eligible for a fail-closed onchain check", () => {
  const result = parsePreflightRequest({ token: "0x000000000000000000000000000000000000dEaD", amountUsdc: "1" });
  assert.equal(result.token.config, null);
  assert.equal(result.token.address, "0x000000000000000000000000000000000000dEaD");
});

test("invalid input is rejected before any chain read", () => {
  assert.throws(
    () => parsePreflightRequest({ token: "not a token", amountUsdc: "10" }),
    (error: unknown) => error instanceof InputValidationError,
  );
  assert.throws(
    () => parsePreflightRequest({ token: "NVDAc", amountUsdc: "0" }),
    (error: unknown) => error instanceof InputValidationError,
  );
});
