import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  createPublicClient,
  fallback,
  formatUnits,
  getAddress,
  http,
  parseAbi,
  type Address,
} from "viem";
import { base } from "viem/chains";
import {
  AERODROME_CL_FACTORIES,
  BASE_CHAIN_ID,
  CANONICAL_STOCKS,
  OFFICIAL_SOURCES,
  USDC_ADDRESS,
} from "../src/lib/stocks";
import type { StockConfig } from "../src/lib/stocks";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const WAD_DECIMALS = 18;
const DEFAULT_OUTPUT = "evidence/freeze-window.json";

const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function multiplier() view returns (uint256)",
  "function isPaused(uint8 feature) view returns (bool)",
]);

const feedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

const factoryAbi = parseAbi([
  "function tickSpacings() view returns (int24[])",
  "function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address pool)",
]);

const poolAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
]);

const balanceAbi = parseAbi(["function balanceOf(address account) view returns (uint256)"]);

type TokenSnapshot = {
  config: StockConfig;
  address: Address;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: string;
  multiplier: string;
  multiplierFactor: string;
  transferPaused: boolean | null;
  optionalReadErrors: Record<string, string>;
};

type FeedSnapshot = {
  feedAddress: Address;
  decimals: number;
  answerRaw: string;
  priceUsd: string;
  roundId: string;
  updatedAt: string;
  updatedAtIso: string;
  ageSeconds: string;
  ageHours: string;
};

type PoolCandidate = {
  stock: StockConfig;
  factory: { label: string; address: Address };
  tickSpacing: number;
  pool: Address;
};

type PoolSnapshot = {
  factory: string;
  factoryAddress: Address;
  tickSpacing: number;
  pool: Address;
  token0: Address;
  token1: Address;
  sqrtPriceX96: string;
  tick: string;
  feePips: string;
  liquidity: string;
  stockBalance: string;
  usdcBalance: string;
  stockBalanceHuman: string;
  usdcBalanceHuman: string;
  priceUsd: string | null;
  estimatedUsdTvl: string;
  premiumPercent: string | null;
};

function sanitizedError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s]+/g, "[rpc]").slice(0, 240);
}

function requiredResult(result: unknown, label: string): unknown {
  if (!result || typeof result !== "object" || !("status" in result)) {
    throw new Error(`${label} returned an invalid multicall result`);
  }

  const response = result as { status: string; result?: unknown; error?: unknown };
  if (response.status !== "success") {
    throw new Error(`${label} failed: ${sanitizedError(response.error)}`);
  }

  return response.result;
}

function optionalResult(result: unknown, label: string): { value: unknown | null; error: string | null } {
  if (!result || typeof result !== "object" || !("status" in result)) {
    return { value: null, error: `${label} returned an invalid multicall result` };
  }

  const response = result as { status: string; result?: unknown; error?: unknown };
  if (response.status !== "success") {
    return { value: null, error: sanitizedError(response.error) };
  }

  return { value: response.result ?? null, error: null };
}

function expectBigInt(value: unknown, label: string): bigint {
  if (typeof value !== "bigint") {
    throw new Error(`${label} was not a bigint`);
  }
  return value;
}

function expectNumber(value: unknown, label: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  throw new Error(`${label} was not a number`);
}

function expectBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} was not a boolean`);
  }
  return value;
}

function expectAddress(value: unknown, label: string): Address {
  if (typeof value !== "string") {
    throw new Error(`${label} was not an address`);
  }
  return getAddress(value);
}

function expectString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} was not a string`);
  }
  return value;
}

function expectArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} was not an array`);
  }
  return value;
}

function expectTuple(value: unknown, label: string, length: number): readonly unknown[] {
  const tuple = expectArray(value, label);
  if (tuple.length < length) {
    throw new Error(`${label} returned ${tuple.length} values, expected ${length}`);
  }
  return tuple;
}

function isoTimestamp(timestamp: bigint): string {
  return new Date(Number(timestamp) * 1000).toISOString();
}

function lower(address: string): string {
  return address.toLowerCase();
}

function approximateDexPriceUsd(
  sqrtPriceX96: bigint,
  token0: Address,
  token1: Address,
  stockAddress: Address,
  stockDecimals: number,
  usdcDecimals: number,
): number | null {
  const sqrtRatio = Number(sqrtPriceX96) / 2 ** 96;
  const rawToken1PerToken0 = sqrtRatio * sqrtRatio;
  if (!Number.isFinite(rawToken1PerToken0) || rawToken1PerToken0 <= 0) {
    return null;
  }

  const usdc = lower(USDC_ADDRESS);
  const stock = lower(stockAddress);
  const first = lower(token0);
  const second = lower(token1);
  const decimalScale = 10 ** (stockDecimals - usdcDecimals);

  if (first === usdc && second === stock) {
    const stockPerUsdc = rawToken1PerToken0 / decimalScale;
    return stockPerUsdc > 0 ? 1 / stockPerUsdc : null;
  }

  if (first === stock && second === usdc) {
    return rawToken1PerToken0 * decimalScale;
  }

  return null;
}

function decimal(value: number | null, places = 8): string | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  return value.toFixed(places);
}

function estimatedPremium(dexPrice: number | null, feedPrice: string): string | null {
  if (dexPrice === null) {
    return null;
  }
  const reference = Number(feedPrice);
  if (!Number.isFinite(reference) || reference <= 0) {
    return null;
  }
  return (((dexPrice / reference) - 1) * 100).toFixed(4);
}

async function main(): Promise<void> {
  const primaryRpc = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";
  const fallbackRpc = process.env.BASE_RPC_FALLBACK_URL ?? "https://base-rpc.publicnode.com";
  const outputPath = resolve(process.env.CAPTURE_OUTPUT ?? DEFAULT_OUTPUT);
  const client = createPublicClient({
    chain: base,
    transport: fallback([http(primaryRpc), http(fallbackRpc)]),
  });

  const block = await client.getBlock();
  if (block.number === null) {
    throw new Error("latest block did not include a block number");
  }

  const blockNumber = block.number;
  const blockTimestamp = block.timestamp;
  const normalizedStocks = CANONICAL_STOCKS.map((stock) => ({
    ...stock,
    tokenAddress: getAddress(stock.tokenAddress),
    feedAddress: getAddress(stock.feedAddress),
  }));
  const normalizedUsdc = getAddress(USDC_ADDRESS);
  const normalizedFactories = AERODROME_CL_FACTORIES.map((factory) => ({
    ...factory,
    address: getAddress(factory.address),
  }));

  const tokenCalls = normalizedStocks.flatMap((stock) => [
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "name" },
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "symbol" },
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "decimals" },
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "totalSupply" },
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "multiplier" },
    { address: stock.tokenAddress, abi: tokenAbi, functionName: "isPaused", args: [0] },
  ]);
  const tokenResults = await client.multicall({
    contracts: tokenCalls,
    blockNumber,
    allowFailure: true,
  });

  const tokenSnapshots: TokenSnapshot[] = [];
  for (let index = 0; index < normalizedStocks.length; index += 1) {
    const stock = normalizedStocks[index];
    const offset = index * 6;
    const name = expectString(requiredResult(tokenResults[offset], `${stock.symbol} name`), `${stock.symbol} name`);
    const symbol = expectString(requiredResult(tokenResults[offset + 1], `${stock.symbol} symbol`), `${stock.symbol} symbol`);
    const decimals = expectNumber(
      requiredResult(tokenResults[offset + 2], `${stock.symbol} decimals`),
      `${stock.symbol} decimals`,
    );
    const totalSupply = expectBigInt(
      requiredResult(tokenResults[offset + 3], `${stock.symbol} totalSupply`),
      `${stock.symbol} totalSupply`,
    );
    const multiplier = expectBigInt(
      requiredResult(tokenResults[offset + 4], `${stock.symbol} multiplier`),
      `${stock.symbol} multiplier`,
    );
    const transferPausedRead = optionalResult(tokenResults[offset + 5], `${stock.symbol} transfer pause`);
    const optionalReadErrors: Record<string, string> = {};
    if (transferPausedRead.error) optionalReadErrors.transferPause = transferPausedRead.error;

    tokenSnapshots.push({
      config: stock,
      address: stock.tokenAddress,
      name,
      symbol,
      decimals,
      totalSupply: totalSupply.toString(),
      multiplier: multiplier.toString(),
      multiplierFactor: formatUnits(multiplier, WAD_DECIMALS),
      transferPaused: transferPausedRead.value === null
        ? null
        : expectBoolean(transferPausedRead.value, `${stock.symbol} transfer pause`),
      optionalReadErrors,
    });
  }

  const feedCalls = normalizedStocks.flatMap((stock) => [
    { address: stock.feedAddress, abi: feedAbi, functionName: "decimals" },
    { address: stock.feedAddress, abi: feedAbi, functionName: "latestRoundData" },
  ]);
  const feedResults = await client.multicall({
    contracts: feedCalls,
    blockNumber,
    allowFailure: true,
  });

  const feedSnapshots: FeedSnapshot[] = [];
  for (let index = 0; index < normalizedStocks.length; index += 1) {
    const stock = normalizedStocks[index];
    const offset = index * 2;
    const feedDecimals = expectNumber(
      requiredResult(feedResults[offset], `${stock.symbol} feed decimals`),
      `${stock.symbol} feed decimals`,
    );
    const roundData = expectTuple(
      requiredResult(feedResults[offset + 1], `${stock.symbol} latestRoundData`),
      `${stock.symbol} latestRoundData`,
      5,
    );
    const roundId = expectBigInt(roundData[0], `${stock.symbol} roundId`);
    const answer = expectBigInt(roundData[1], `${stock.symbol} answer`);
    const updatedAt = expectBigInt(roundData[3], `${stock.symbol} updatedAt`);
    const ageSeconds = blockTimestamp > updatedAt ? blockTimestamp - updatedAt : BigInt(0);
    const priceUsd = formatUnits(answer, feedDecimals);
    feedSnapshots.push({
      feedAddress: stock.feedAddress,
      decimals: feedDecimals,
      answerRaw: answer.toString(),
      priceUsd,
      roundId: roundId.toString(),
      updatedAt: updatedAt.toString(),
      updatedAtIso: isoTimestamp(updatedAt),
      ageSeconds: ageSeconds.toString(),
      ageHours: (Number(ageSeconds) / 3600).toFixed(4),
    });
  }

  const factorySpacings = await Promise.all(normalizedFactories.map(async (factory) => {
    const value = await client.readContract({
      address: factory.address,
      abi: factoryAbi,
      functionName: "tickSpacings",
      blockNumber,
    });
    return {
      factory,
      tickSpacings: expectArray(value, `${factory.label} tickSpacings`).map((spacing, index) =>
        expectNumber(spacing, `${factory.label} tickSpacing[${index}]`)),
    };
  }));

  const poolCandidatesByFactory = await Promise.all(factorySpacings.map(async ({ factory, tickSpacings }) => {
    const calls = normalizedStocks.flatMap((stock) => tickSpacings.map((tickSpacing) => ({
      address: factory.address,
      abi: factoryAbi,
      functionName: "getPool",
      args: [stock.tokenAddress, normalizedUsdc, tickSpacing],
    })));
    const results = await client.multicall({
      contracts: calls,
      blockNumber,
      allowFailure: true,
    });
    const candidates: PoolCandidate[] = [];
    for (let stockIndex = 0; stockIndex < normalizedStocks.length; stockIndex += 1) {
      for (let spacingIndex = 0; spacingIndex < tickSpacings.length; spacingIndex += 1) {
        const result = results[stockIndex * tickSpacings.length + spacingIndex];
        const optionalPool = optionalResult(result, `${normalizedStocks[stockIndex].symbol} pool lookup`);
        if (optionalPool.value === null) continue;
        const pool = expectAddress(optionalPool.value, `${normalizedStocks[stockIndex].symbol} pool`);
        if (lower(pool) === ZERO_ADDRESS) continue;
        candidates.push({
          stock: normalizedStocks[stockIndex],
          factory,
          tickSpacing: tickSpacings[spacingIndex],
          pool,
        });
      }
    }
    return candidates;
  }));
  const poolCandidates = poolCandidatesByFactory.flat();

  const tokenSnapshotByAddress = new Map(tokenSnapshots.map((snapshot) => [lower(snapshot.address), snapshot]));
  const feedSnapshotBySymbol = new Map(normalizedStocks.map((stock, index) => [stock.symbol, feedSnapshots[index]]));
  const poolCalls = poolCandidates.flatMap((candidate) => [
    { address: candidate.pool, abi: poolAbi, functionName: "token0" },
    { address: candidate.pool, abi: poolAbi, functionName: "token1" },
    { address: candidate.pool, abi: poolAbi, functionName: "slot0" },
    { address: candidate.pool, abi: poolAbi, functionName: "liquidity" },
    { address: candidate.pool, abi: poolAbi, functionName: "fee" },
    { address: candidate.stock.tokenAddress, abi: balanceAbi, functionName: "balanceOf", args: [candidate.pool] },
    { address: normalizedUsdc, abi: balanceAbi, functionName: "balanceOf", args: [candidate.pool] },
  ]);
  const poolResults = await client.multicall({
    contracts: poolCalls,
    blockNumber,
    allowFailure: true,
  });
  const poolSnapshots: PoolSnapshot[] = [];
  for (let index = 0; index < poolCandidates.length; index += 1) {
    const candidate = poolCandidates[index];
    const offset = index * 7;
    const token0 = expectAddress(requiredResult(poolResults[offset], `${candidate.pool} token0`), `${candidate.pool} token0`);
    const token1 = expectAddress(requiredResult(poolResults[offset + 1], `${candidate.pool} token1`), `${candidate.pool} token1`);
    const slot0 = expectTuple(requiredResult(poolResults[offset + 2], `${candidate.pool} slot0`), `${candidate.pool} slot0`, 6);
    const sqrtPriceX96 = expectBigInt(slot0[0], `${candidate.pool} sqrtPriceX96`);
    const tick = expectNumber(slot0[1], `${candidate.pool} tick`);
    const liquidity = expectBigInt(requiredResult(poolResults[offset + 3], `${candidate.pool} liquidity`), `${candidate.pool} liquidity`);
    const fee = expectNumber(requiredResult(poolResults[offset + 4], `${candidate.pool} fee`), `${candidate.pool} fee`);
    const stockBalance = expectBigInt(requiredResult(poolResults[offset + 5], `${candidate.pool} stock balance`), `${candidate.pool} stock balance`);
    const usdcBalance = expectBigInt(requiredResult(poolResults[offset + 6], `${candidate.pool} USDC balance`), `${candidate.pool} USDC balance`);
    const tokenSnapshot = tokenSnapshotByAddress.get(lower(candidate.stock.tokenAddress));
    if (!tokenSnapshot) throw new Error(`missing token snapshot for ${candidate.stock.symbol}`);
    const feedSnapshot = feedSnapshotBySymbol.get(candidate.stock.symbol);
    if (!feedSnapshot) throw new Error(`missing feed snapshot for ${candidate.stock.symbol}`);
    const priceUsdNumber = approximateDexPriceUsd(
      sqrtPriceX96,
      token0,
      token1,
      candidate.stock.tokenAddress,
      tokenSnapshot.decimals,
      6,
    );
    const stockBalanceHuman = Number(formatUnits(stockBalance, tokenSnapshot.decimals));
    const usdcBalanceHuman = Number(formatUnits(usdcBalance, 6));
    const estimatedUsdTvl = priceUsdNumber === null
      ? usdcBalanceHuman
      : usdcBalanceHuman + stockBalanceHuman * priceUsdNumber;
    poolSnapshots.push({
      factory: candidate.factory.label,
      factoryAddress: candidate.factory.address,
      tickSpacing: candidate.tickSpacing,
      pool: candidate.pool,
      token0,
      token1,
      sqrtPriceX96: sqrtPriceX96.toString(),
      tick: tick.toString(),
      feePips: fee.toString(),
      liquidity: liquidity.toString(),
      stockBalance: stockBalance.toString(),
      usdcBalance: usdcBalance.toString(),
      stockBalanceHuman: stockBalanceHuman.toFixed(6),
      usdcBalanceHuman: usdcBalanceHuman.toFixed(6),
      priceUsd: decimal(priceUsdNumber),
      estimatedUsdTvl: estimatedUsdTvl.toFixed(2),
      premiumPercent: estimatedPremium(priceUsdNumber, feedSnapshot.priceUsd),
    });
  }

  const tokenRows = tokenSnapshots.map((tokenSnapshot, index) => {
    const stock = normalizedStocks[index];
    const feed = feedSnapshots[index];
    const stockPools = poolSnapshots.filter((pool) => {
      const token = lower(stock.tokenAddress);
      return lower(pool.token0) === token || lower(pool.token1) === token;
    });
    const mainPool = [...stockPools].sort((left, right) => Number(right.estimatedUsdTvl) - Number(left.estimatedUsdTvl))[0] ?? null;
    return {
      symbol: tokenSnapshot.symbol,
      name: tokenSnapshot.name,
      tokenAddress: tokenSnapshot.address,
      feedAddress: feed.feedAddress,
      token: {
        decimals: tokenSnapshot.decimals,
        totalSupply: tokenSnapshot.totalSupply,
        multiplier: tokenSnapshot.multiplier,
        multiplierFactor: tokenSnapshot.multiplierFactor,
        transferPaused: tokenSnapshot.transferPaused,
        optionalReadErrors: tokenSnapshot.optionalReadErrors,
      },
      chainlink: feed,
      aerodrome: {
        mainPool,
        candidateCount: stockPools.length,
        candidates: stockPools,
      },
    };
  });

  const evidence = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    chain: {
      name: "Base Mainnet",
      chainId: BASE_CHAIN_ID,
      blockNumber: blockNumber.toString(),
      blockTimestamp: blockTimestamp.toString(),
      blockTimestampIso: isoTimestamp(blockTimestamp),
    },
    rpc: {
      source: process.env.BASE_RPC_URL ? "BASE_RPC_URL" : "default public Base RPC",
      fallbackConfigured: Boolean(process.env.BASE_RPC_FALLBACK_URL),
    },
    usdc: {
      address: normalizedUsdc,
      decimals: 6,
    },
    aerodrome: {
      factories: factorySpacings.map(({ factory, tickSpacings }) => ({
        label: factory.label,
        address: factory.address,
        tickSpacings,
      })),
    },
    sources: OFFICIAL_SOURCES,
    tokens: tokenRows,
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    output: outputPath,
    blockNumber: blockNumber.toString(),
    blockTimestamp: isoTimestamp(blockTimestamp),
    tokenCount: tokenRows.length,
    poolCount: poolSnapshots.length,
    mainPools: tokenRows.filter((token) => token.aerodrome.mainPool !== null).length,
  }));
}

main().catch((error: unknown) => {
  console.error(`Evidence capture failed: ${sanitizedError(error)}`);
  process.exitCode = 1;
});
