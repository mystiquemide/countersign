import {
  verifyTypedData,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { BASE_CHAIN_ID } from "./stocks";
import type { CheckResult } from "./preflight";

export const RECEIPT_DOMAIN = {
  name: "Countersign",
  version: "1",
  chainId: BASE_CHAIN_ID,
} as const;

export const RECEIPT_TYPES = {
  Receipt: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "pool", type: "address" },
    { name: "checks", type: "string" },
    { name: "verdict", type: "string" },
    { name: "blockNumber", type: "uint256" },
    { name: "blockTimestamp", type: "uint256" },
    { name: "validUntil", type: "uint256" },
  ],
} as const;

export type ReceiptPool = {
  factory: string;
  factoryAddress: Address;
  tickSpacing: number;
  address: Address;
  token0: Address;
  token1: Address;
  feePips: number;
  liquidity: string;
  priceUsd: string | null;
  estimatedUsdTvl: string;
  depthUsd: string;
  quote: {
    amountOutRaw: string;
    amountOut: string;
    impactBps: string;
  } | null;
};

export type ReceiptMessage = {
  token: Address;
  amount: bigint;
  pool: Address;
  checks: string;
  verdict: string;
  blockNumber: bigint;
  blockTimestamp: bigint;
  validUntil: bigint;
};

export type ReceiptTypedData = {
  domain: typeof RECEIPT_DOMAIN;
  types: typeof RECEIPT_TYPES;
  primaryType: "Receipt";
  message: ReceiptMessage;
};

export type ReceiptRecord = {
  schemaVersion: 1;
  id: string;
  createdAt: string;
  chainId: number;
  token: {
    address: Address;
    symbol: string;
    name: string;
    decimals: number;
    canonical: boolean;
    decoy: boolean;
    disclosure: string | null;
  };
  amount: {
    usdc: string;
    raw: string;
  };
  pool: ReceiptPool | null;
  checks: CheckResult[];
  verdict: "PASS" | "BLOCK";
  reason: string;
  blockNumber: string;
  blockTimestamp: string;
  blockTimestampIso: string;
  validUntil: string;
  signer: Address;
  signature: Hex;
  transaction: null | {
    hash: Hex;
    explorerUrl: string;
    status: "PENDING" | "CONFIRMED" | "FAILED";
  };
};

export type ReceiptSignInput = {
  token: Address;
  amountRaw: bigint;
  pool: Address;
  checks: readonly CheckResult[];
  verdict: "PASS" | "BLOCK";
  blockNumber: bigint;
  blockTimestamp: bigint;
  validUntil: bigint;
};

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

function sortedData(data: CheckResult["data"]): CheckResult["data"] {
  const result: Record<string, string | number | boolean | null> = {};
  for (const key of Object.keys(data).sort()) {
    result[key] = data[key];
  }
  return result;
}

export function serializeChecks(checks: readonly CheckResult[]): string {
  return JSON.stringify(checks.map((check) => ({
    id: check.id,
    label: check.label,
    status: check.status,
    value: check.value,
    detail: check.detail,
    source: check.source,
    data: sortedData(check.data),
  })));
}

export function buildReceiptTypedData(input: ReceiptSignInput): ReceiptTypedData {
  return {
    domain: RECEIPT_DOMAIN,
    types: RECEIPT_TYPES,
    primaryType: "Receipt",
    message: {
      token: input.token,
      amount: input.amountRaw,
      pool: input.pool,
      checks: serializeChecks(input.checks),
      verdict: input.verdict,
      blockNumber: input.blockNumber,
      blockTimestamp: input.blockTimestamp,
      validUntil: input.validUntil,
    },
  };
}

export async function signReceipt(privateKey: Hex, input: ReceiptSignInput): Promise<{ signer: Address; signature: Hex; checks: string }> {
  const account = privateKeyToAccount(privateKey);
  const typedData = buildReceiptTypedData(input);
  const signature = await account.signTypedData(typedData);
  return {
    signer: account.address,
    signature,
    checks: typedData.message.checks,
  };
}

export async function verifyReceiptSignature(record: ReceiptRecord): Promise<boolean> {
  const typedData = buildReceiptTypedData({
    token: record.token.address,
    amountRaw: BigInt(record.amount.raw),
    pool: record.pool?.address ?? ZERO_ADDRESS,
    checks: record.checks,
    verdict: record.verdict,
    blockNumber: BigInt(record.blockNumber),
    blockTimestamp: BigInt(record.blockTimestamp),
    validUntil: BigInt(record.validUntil),
  });
  return verifyTypedData({
    ...typedData,
    address: record.signer,
    signature: record.signature,
  });
}

export function receiptSignerFromPrivateKey(privateKey: Hex): Address {
  const account: LocalAccount = privateKeyToAccount(privateKey);
  return account.address;
}
