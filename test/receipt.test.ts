import assert from "node:assert/strict";
import test from "node:test";
import type { Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { signReceipt, verifyReceiptSignature, type ReceiptRecord } from "../src/lib/receipt";
import type { CheckResult } from "../src/lib/preflight";

const privateKey: Hex = generatePrivateKey();
const checks: CheckResult[] = [
  {
    id: "registry",
    label: "Issuer registry",
    status: "PASS",
    value: "REGISTERED",
    detail: "Token is registered.",
    source: "test",
    data: { registered: true, token: "example" },
  },
];

function record(signature: Hex, signer: ReceiptRecord["signer"]): ReceiptRecord {
  return {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-09-06T00:00:00.000Z",
    chainId: 8453,
    token: {
      address: "0x0000000000000000000000000000000000000001",
      symbol: "TESTc",
      name: "Test",
      decimals: 8,
      canonical: false,
      decoy: false,
      disclosure: null,
    },
    amount: { usdc: "10", raw: "10000000" },
    pool: null,
    checks,
    verdict: "PASS",
    reason: "All checks passed.",
    blockNumber: "100",
    blockTimestamp: "1788652800",
    blockTimestampIso: "2026-09-06T00:00:00.000Z",
    validUntil: "120",
    signer,
    signature,
    transaction: null,
  };
}

test("receipt signatures verify and bind all check fields", async () => {
  const signed = await signReceipt(privateKey, {
    token: "0x0000000000000000000000000000000000000001",
    amountRaw: BigInt(10_000_000),
    pool: "0x0000000000000000000000000000000000000000",
    checks,
    verdict: "PASS",
    blockNumber: BigInt(100),
    blockTimestamp: BigInt(1788652800),
    validUntil: BigInt(120),
  });
  const original = record(signed.signature, signed.signer);
  assert.equal(await verifyReceiptSignature(original), true);

  const tampered: ReceiptRecord = {
    ...original,
    checks: [{ ...checks[0], status: "FAIL" }],
  };
  assert.equal(await verifyReceiptSignature(tampered), false);
});
