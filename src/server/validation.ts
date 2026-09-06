import { formatUnits, getAddress, parseUnits, type Address } from "viem";
import {
  BASE_CHAIN_ID,
  CANONICAL_STOCKS,
} from "../lib/stocks";
import type { StockConfig } from "../lib/stocks";

const MAX_AMOUNT_USDC = parseUnits("1000000", 6);
export const DECOY_DISCLOSURE = "decoy imposter deployed for the registry check demonstration, no liquidity.";

export type ResolvedToken = {
  input: string;
  address: Address;
  config: StockConfig | null;
  decoy: boolean;
};

export type ValidatedPreflightRequest = {
  token: ResolvedToken;
  amountUsdc: string;
  amountRaw: bigint;
};

export class InputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function configuredDecoyAddress(): Address | null {
  const raw = process.env.DECOY_TOKEN_ADDRESS?.trim();
  if (!raw) return null;
  try {
    return getAddress(raw);
  } catch {
    return null;
  }
}

function resolveToken(raw: unknown): ResolvedToken {
  if (typeof raw !== "string") {
    throw new InputValidationError("Token must be a canonical ticker or a 20-byte address.");
  }
  const input = raw.trim();
  if (input.length === 0 || input.length > 128) {
    throw new InputValidationError("Token must be a canonical ticker or a valid address.");
  }

  const normalized = input.toLowerCase();
  const config = CANONICAL_STOCKS.find((stock) => {
    const ticker = stock.symbol.slice(0, -1);
    return stock.symbol.toLowerCase() === normalized || ticker.toLowerCase() === normalized;
  });
  const decoyAddress = configuredDecoyAddress();
  if (config) {
    const address = getAddress(config.tokenAddress);
    return { input, address, config, decoy: decoyAddress !== null && address.toLowerCase() === decoyAddress.toLowerCase() };
  }

  try {
    const address = getAddress(input);
    return {
      input,
      address,
      config: null,
      decoy: decoyAddress !== null && address.toLowerCase() === decoyAddress.toLowerCase(),
    };
  } catch {
    throw new InputValidationError("Token must be a canonical ticker or a valid address.");
  }
}

function parseAmount(raw: unknown): { amountUsdc: string; amountRaw: bigint } {
  if (typeof raw !== "string") {
    throw new InputValidationError("USDC amount must be a decimal string with up to 6 decimals.");
  }
  const amount = raw.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount)) {
    throw new InputValidationError("USDC amount must be a positive decimal with up to 6 decimals.");
  }
  let amountRaw: bigint;
  try {
    amountRaw = parseUnits(amount, 6);
  } catch {
    throw new InputValidationError("USDC amount is outside the supported range.");
  }
  if (amountRaw <= BigInt(0)) {
    throw new InputValidationError("USDC amount must be greater than zero.");
  }
  if (amountRaw > MAX_AMOUNT_USDC) {
    throw new InputValidationError("USDC amount must be 1,000,000 or less.");
  }
  return { amountUsdc: formatUnits(amountRaw, 6), amountRaw };
}

export function parsePreflightRequest(value: unknown): ValidatedPreflightRequest {
  if (!isRecord(value)) {
    throw new InputValidationError("Request body must be a JSON object.");
  }
  const token = resolveToken(value.token);
  const amount = parseAmount(value.amountUsdc);
  return { token, ...amount };
}

export function getOperationalWalletAddress(): Address | null {
  const raw = process.env.OPERATIONAL_WALLET_ADDRESS?.trim();
  if (!raw) return null;
  try {
    return getAddress(raw);
  } catch {
    return null;
  }
}

export const baseChainId = BASE_CHAIN_ID;
