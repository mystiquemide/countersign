import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Hex } from "viem";
import { receiptSignerFromPrivateKey, type ReceiptRecord } from "../lib/receipt";

const RECEIPT_ID_PATTERN = /^[a-f0-9-]{36}$/;

export class ReceiptConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceiptConfigurationError";
  }
}

export function getReceiptPrivateKey(): Hex {
  const value = process.env.RECEIPT_PRIVATE_KEY?.trim();
  if (!value || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ReceiptConfigurationError("RECEIPT_PRIVATE_KEY is missing or invalid on the server.");
  }
  return value as Hex;
}

export function getReceiptStorageDirectory(): string {
  return process.env.RECEIPTS_DIR?.trim() || join(process.cwd(), "data", "receipts");
}

function receiptPath(id: string): string {
  if (!RECEIPT_ID_PATTERN.test(id)) {
    throw new Error("Invalid receipt ID.");
  }
  return join(getReceiptStorageDirectory(), `${id}.json`);
}

export async function writeReceipt(record: ReceiptRecord): Promise<void> {
  const path = receiptPath(record.id);
  await mkdir(getReceiptStorageDirectory(), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

export async function readReceipt(id: string): Promise<ReceiptRecord | null> {
  try {
    const raw = await readFile(receiptPath(id), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || (parsed as { schemaVersion?: unknown }).schemaVersion !== 1) {
      throw new Error("Receipt has an unsupported schema.");
    }
    return parsed as ReceiptRecord;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export function getReceiptSignerAddress() {
  return receiptSignerFromPrivateKey(getReceiptPrivateKey());
}
