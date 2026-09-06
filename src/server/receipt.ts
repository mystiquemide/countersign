import { randomUUID } from "node:crypto";
import type { Address } from "viem";
import type { PreflightResult } from "./preflight";
import {
  signReceipt,
  type ReceiptPool,
  type ReceiptRecord,
} from "../lib/receipt";
import { BASE_CHAIN_ID } from "../lib/stocks";
import { getReceiptPrivateKey, writeReceipt } from "./receipt-store";

export async function createReceipt(result: PreflightResult, amountRaw: bigint): Promise<ReceiptRecord> {
  const blockNumber = BigInt(result.chain.blockNumber);
  const blockTimestamp = BigInt(result.chain.blockTimestamp);
  const validUntil = blockNumber + BigInt(20);
  const pool = result.pool as ReceiptPool | null;
  const signed = await signReceipt(getReceiptPrivateKey(), {
    token: result.token.address,
    amountRaw,
    pool: pool?.address ?? ("0x0000000000000000000000000000000000000000" as Address),
    checks: result.checks,
    verdict: result.verdict,
    blockNumber,
    blockTimestamp,
    validUntil,
  });
  const record: ReceiptRecord = {
    schemaVersion: 1,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    chainId: BASE_CHAIN_ID,
    token: result.token,
    amount: {
      usdc: result.input.amountUsdc,
      raw: amountRaw.toString(),
    },
    pool,
    checks: result.checks,
    verdict: result.verdict,
    reason: result.reason,
    blockNumber: result.chain.blockNumber,
    blockTimestamp: result.chain.blockTimestamp,
    blockTimestampIso: result.chain.blockTimestampIso,
    validUntil: validUntil.toString(),
    signer: signed.signer,
    signature: signed.signature,
    transaction: null,
  };
  await writeReceipt(record);
  return record;
}
