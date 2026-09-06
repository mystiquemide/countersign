import {
  formatUnits,
  getAddress,
  parseAbi,
  type Address,
} from "viem";
import {
  AERODROME_CL_FACTORIES,
  AERODROME_CL_ROUTER,
  B20_POLICY_REGISTRY,
  B20_POLICY_SCOPES,
  COINBASE_ORACLE_REGISTRY,
  USDC_ADDRESS,
} from "../lib/stocks";
import { getUsEquitySession } from "../lib/market-hours";
import { evaluateVerdict, type CheckResult, type CheckStatus } from "../lib/preflight";
import { getBaseClient, getRpcSourceLabel } from "./base-client";
import { DECOY_DISCLOSURE, getOperationalWalletAddress, type ValidatedPreflightRequest } from "./validation";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const FEED_STALE_SECONDS = 90 * 60;
const LOW_DEPTH_USD = 250_000;

const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function multiplier() view returns (uint256)",
  "function newUIMultiplier() view returns (uint256)",
  "function effectiveAt() view returns (uint64)",
  "function isPaused(uint8 feature) view returns (bool)",
  "function policyId(bytes32 policyScope) view returns (uint64)",
]);

const registryAbi = parseAbi([
  "function getOracleParams(address token) view returns (uint128 multiplier, bool paused)",
]);

const policyAbi = parseAbi([
  "function isAuthorized(uint64 policyId, address account) view returns (bool)",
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

type BaseClient = ReturnType<typeof getBaseClient>;

type ReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

type PoolCandidate = {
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
  sqrtPriceX96: bigint;
  tick: number;
  feePips: number;
  liquidity: bigint;
  stockBalance: bigint;
  usdcBalance: bigint;
  stockBalanceHuman: number;
  usdcBalanceHuman: number;
  priceUsd: number | null;
  estimatedUsdTvl: number;
  depthUsd: number;
  quote: {
    amountOutRaw: bigint;
    amountOutHuman: number;
    impactBps: number;
  } | null;
};

type PoolDiscovery = {
  snapshots: PoolSnapshot[];
  errors: string[];
};

type FeedState = {
  decimals: number;
  answer: bigint;
  roundId: bigint;
  updatedAt: bigint;
  ageSeconds: bigint;
  priceUsd: string;
};

type RegistryState = {
  multiplier: bigint;
  paused: boolean;
};

type TokenState = {
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: bigint;
  multiplier: bigint;
  transferPaused: boolean;
  policyIds: {
    sender: bigint;
    receiver: bigint;
    executor: bigint;
  };
  pendingMultiplier: bigint | null;
  pendingEffectiveAt: bigint | null;
  pendingReadSupported: boolean;
};

export type PublicPool = {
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

export type PreflightResult = {
  input: {
    token: string;
    amountUsdc: string;
  };
  token: {
    address: Address;
    symbol: string;
    name: string;
    decimals: number;
    canonical: boolean;
    decoy: boolean;
    disclosure: string | null;
  };
  chain: {
    chainId: number;
    blockNumber: string;
    blockTimestamp: string;
    blockTimestampIso: string;
    rpcSource: string;
  };
  operationalWallet: Address | null;
  pool: PublicPool | null;
  checks: CheckResult[];
  verdict: "PASS" | "BLOCK";
  reason: string;
};

function sanitizedError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s]+/g, "[rpc]").replace(/\s+/g, " ").trim().slice(0, 240);
}

async function safeRead<T>(read: () => Promise<T>): Promise<ReadResult<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    return { ok: false, error: sanitizedError(error) };
  }
}

function parseMulticallResult(result: unknown): ReadResult<unknown> {
  if (!result || typeof result !== "object" || !("status" in result)) {
    return { ok: false, error: "invalid multicall response" };
  }
  const response = result as { status: string; result?: unknown; error?: unknown };
  if (response.status !== "success") {
    return { ok: false, error: sanitizedError(response.error) };
  }
  return { ok: true, value: response.result };
}

function asBigInt(value: unknown, label: string): ReadResult<bigint> {
  if (typeof value !== "bigint") return { ok: false, error: `${label} was not an integer` };
  return { ok: true, value };
}

function asNumber(value: unknown, label: string): ReadResult<number> {
  if (typeof value === "number" && Number.isFinite(value)) return { ok: true, value };
  if (typeof value === "bigint") return { ok: true, value: Number(value) };
  return { ok: false, error: `${label} was not numeric` };
}

function asBoolean(value: unknown, label: string): ReadResult<boolean> {
  if (typeof value !== "boolean") return { ok: false, error: `${label} was not boolean` };
  return { ok: true, value };
}

function asString(value: unknown, label: string): ReadResult<string> {
  if (typeof value !== "string") return { ok: false, error: `${label} was not text` };
  return { ok: true, value };
}

function asAddress(value: unknown, label: string): ReadResult<Address> {
  if (typeof value !== "string") return { ok: false, error: `${label} was not an address` };
  try {
    return { ok: true, value: getAddress(value) };
  } catch {
    return { ok: false, error: `${label} was not a valid address` };
  }
}

function asTuple(value: unknown, label: string, length: number): ReadResult<readonly unknown[]> {
  if (!Array.isArray(value) || value.length < length) {
    return { ok: false, error: `${label} returned an invalid tuple` };
  }
  return { ok: true, value };
}

function isoTimestamp(timestamp: bigint): string {
  return new Date(Number(timestamp) * 1000).toISOString();
}

function lower(address: string): string {
  return address.toLowerCase();
}

function isZeroAddress(address: Address): boolean {
  return lower(address) === ZERO_ADDRESS;
}

function formatUsd(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "Unavailable" : `$${value.toFixed(2)}`;
}

function formatPercent(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "Unavailable" : `${value.toFixed(4)}%`;
}

function approximatePriceUsd(
  sqrtPriceX96: bigint,
  token0: Address,
  token1: Address,
  stockAddress: Address,
  stockDecimals: number,
): number | null {
  const sqrtRatio = Number(sqrtPriceX96) / 2 ** 96;
  const rawToken1PerToken0 = sqrtRatio * sqrtRatio;
  if (!Number.isFinite(rawToken1PerToken0) || rawToken1PerToken0 <= 0) return null;

  const decimalScale = 10 ** (stockDecimals - 6);
  if (lower(token0) === lower(USDC_ADDRESS) && lower(token1) === lower(stockAddress)) {
    const stockPerUsdc = rawToken1PerToken0 / decimalScale;
    return stockPerUsdc > 0 ? 1 / stockPerUsdc : null;
  }
  if (lower(token0) === lower(stockAddress) && lower(token1) === lower(USDC_ADDRESS)) {
    return rawToken1PerToken0 * decimalScale;
  }
  return null;
}

function quoteUsdcInput(
  amountRaw: bigint,
  stockDecimals: number,
  pool: Omit<PoolSnapshot, "quote" | "depthUsd" | "estimatedUsdTvl">,
): PoolSnapshot["quote"] {
  if (pool.liquidity <= BigInt(0) || pool.sqrtPriceX96 <= BigInt(0) || pool.priceUsd === null) return null;
  const feeDenominator = BigInt(1_000_000);
  const amountAfterFee = amountRaw * (feeDenominator - BigInt(pool.feePips)) / feeDenominator;
  const q96 = BigInt(1) << BigInt(96);
  const virtualReserve0 = pool.liquidity * q96 / pool.sqrtPriceX96;
  const virtualReserve1 = pool.liquidity * pool.sqrtPriceX96 / q96;
  const token0IsUsdc = lower(pool.token0) === lower(USDC_ADDRESS);
  const token1IsUsdc = lower(pool.token1) === lower(USDC_ADDRESS);
  const inputReserve = token0IsUsdc ? virtualReserve0 : token1IsUsdc ? virtualReserve1 : BigInt(0);
  const outputReserve = token0IsUsdc ? virtualReserve1 : token1IsUsdc ? virtualReserve0 : BigInt(0);
  if (inputReserve <= BigInt(0) || outputReserve <= BigInt(0)) return null;
  const denominator = inputReserve + amountAfterFee;
  if (denominator <= BigInt(0)) return null;
  const amountOutRaw = outputReserve * amountAfterFee / denominator;
  if (amountOutRaw <= BigInt(0)) return null;
  const amountOutHuman = Number(formatUnits(amountOutRaw, stockDecimals));
  const amountInHuman = Number(formatUnits(amountRaw, 6));
  if (!Number.isFinite(amountOutHuman) || amountOutHuman <= 0 || amountInHuman <= 0) return null;
  const executionPrice = amountInHuman / amountOutHuman;
  const impactBps = Math.max(0, ((executionPrice / pool.priceUsd) - 1) * 10_000);
  return {
    amountOutRaw,
    amountOutHuman,
    impactBps,
  };
}

async function discoverPoolCandidates(
  client: BaseClient,
  tokenAddress: Address,
  blockNumber: bigint,
): Promise<{ candidates: PoolCandidate[]; errors: string[] }> {
  const factoryReads = await Promise.all(AERODROME_CL_FACTORIES.map(async (factory) => ({
    factory,
    result: await safeRead(() => client.readContract({
      address: factory.address,
      abi: factoryAbi,
      functionName: "tickSpacings",
      blockNumber,
    })),
  })));
  const errors: string[] = [];
  const candidates: PoolCandidate[] = [];

  await Promise.all(factoryReads.map(async ({ factory, result }) => {
    if (!result.ok) {
      errors.push(`${factory.label} tick spacing read failed: ${result.error}`);
      return;
    }
    const spacings = result.value.map((spacing, index) => {
      const parsed = asNumber(spacing, `${factory.label} tickSpacing[${index}]`);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    });
    const poolRead = await safeRead(() => client.multicall({
      contracts: spacings.map((tickSpacing) => ({
        address: factory.address,
        abi: factoryAbi,
        functionName: "getPool",
        args: [tokenAddress, USDC_ADDRESS, tickSpacing],
      })),
      blockNumber,
      allowFailure: true,
    }));
    if (!poolRead.ok) {
      errors.push(`${factory.label} pool lookup failed: ${poolRead.error}`);
      return;
    }
    poolRead.value.forEach((result, index) => {
      const parsed = parseMulticallResult(result);
      if (!parsed.ok) {
        errors.push(`${factory.label} pool lookup at ${spacings[index]} failed: ${parsed.error}`);
        return;
      }
      const address = asAddress(parsed.value, `${factory.label} pool`);
      if (!address.ok || isZeroAddress(address.value)) return;
      candidates.push({ factory, tickSpacing: spacings[index], pool: address.value });
    });
  }));

  return { candidates, errors };
}

async function readPoolSnapshots(
  client: BaseClient,
  tokenAddress: Address,
  tokenDecimals: number,
  amountRaw: bigint,
  blockNumber: bigint,
): Promise<PoolDiscovery> {
  const discovery = await discoverPoolCandidates(client, tokenAddress, blockNumber);
  const snapshots: PoolSnapshot[] = [];
  const reads = await Promise.all(discovery.candidates.map(async (candidate) => ({
    candidate,
    result: await safeRead(() => client.multicall({
      contracts: [
        { address: candidate.pool, abi: poolAbi, functionName: "token0" },
        { address: candidate.pool, abi: poolAbi, functionName: "token1" },
        { address: candidate.pool, abi: poolAbi, functionName: "slot0" },
        { address: candidate.pool, abi: poolAbi, functionName: "liquidity" },
        { address: candidate.pool, abi: poolAbi, functionName: "fee" },
        { address: tokenAddress, abi: balanceAbi, functionName: "balanceOf", args: [candidate.pool] },
        { address: USDC_ADDRESS, abi: balanceAbi, functionName: "balanceOf", args: [candidate.pool] },
      ],
      blockNumber,
      allowFailure: true,
    })),
  })));

  for (const { candidate, result } of reads) {
    if (!result.ok) {
      discovery.errors.push(`${candidate.pool} state read failed: ${result.error}`);
      continue;
    }
    const parsed = result.value.map(parseMulticallResult);
    const firstFailure = parsed.find((entry) => !entry.ok);
    if (firstFailure && !firstFailure.ok) {
      discovery.errors.push(`${candidate.pool} state read failed: ${firstFailure.error}`);
      continue;
    }
    const token0 = asAddress(parsed[0].ok ? parsed[0].value : null, `${candidate.pool} token0`);
    const token1 = asAddress(parsed[1].ok ? parsed[1].value : null, `${candidate.pool} token1`);
    const slot0 = asTuple(parsed[2].ok ? parsed[2].value : null, `${candidate.pool} slot0`, 6);
    const liquidity = asBigInt(parsed[3].ok ? parsed[3].value : null, `${candidate.pool} liquidity`);
    const fee = asNumber(parsed[4].ok ? parsed[4].value : null, `${candidate.pool} fee`);
    const stockBalance = asBigInt(parsed[5].ok ? parsed[5].value : null, `${candidate.pool} stock balance`);
    const usdcBalance = asBigInt(parsed[6].ok ? parsed[6].value : null, `${candidate.pool} USDC balance`);
    if (!token0.ok || !token1.ok || !slot0.ok || !liquidity.ok || !fee.ok || !stockBalance.ok || !usdcBalance.ok) {
      const failure = [token0, token1, slot0, liquidity, fee, stockBalance, usdcBalance].find((entry) => !entry.ok);
      discovery.errors.push(`${candidate.pool} state decode failed: ${failure && !failure.ok ? failure.error : "unknown error"}`);
      continue;
    }
    const sqrtPriceX96 = asBigInt(slot0.value[0], `${candidate.pool} sqrtPriceX96`);
    const tick = asNumber(slot0.value[1], `${candidate.pool} tick`);
    if (!sqrtPriceX96.ok || !tick.ok) {
      discovery.errors.push(`${candidate.pool} price decode failed`);
      continue;
    }
    const stockBalanceHuman = Number(formatUnits(stockBalance.value, tokenDecimals));
    const usdcBalanceHuman = Number(formatUnits(usdcBalance.value, 6));
    const priceUsd = approximatePriceUsd(
      sqrtPriceX96.value,
      token0.value,
      token1.value,
      tokenAddress,
      tokenDecimals,
    );
    const estimatedUsdTvl = priceUsd === null ? usdcBalanceHuman : usdcBalanceHuman + stockBalanceHuman * priceUsd;
    const q96 = BigInt(1) << BigInt(96);
    const virtualReserve0 = liquidity.value * q96 / sqrtPriceX96.value;
    const virtualReserve1 = liquidity.value * sqrtPriceX96.value / q96;
    const virtualUsdcHuman = lower(token0.value) === lower(USDC_ADDRESS)
      ? Number(formatUnits(virtualReserve0, 6))
      : lower(token1.value) === lower(USDC_ADDRESS)
        ? Number(formatUnits(virtualReserve1, 6))
        : 0;
    const virtualStockHuman = lower(token0.value) === lower(tokenAddress)
      ? Number(formatUnits(virtualReserve0, tokenDecimals))
      : lower(token1.value) === lower(tokenAddress)
        ? Number(formatUnits(virtualReserve1, tokenDecimals))
        : 0;
    const balanceDepthUsd = priceUsd === null ? usdcBalanceHuman : Math.min(usdcBalanceHuman, stockBalanceHuman * priceUsd);
    const virtualDepthUsd = priceUsd === null ? virtualUsdcHuman : Math.min(virtualUsdcHuman, virtualStockHuman * priceUsd);
    const depthUsd = Math.min(balanceDepthUsd, virtualDepthUsd);
    const basePool = {
      factory: candidate.factory.label,
      factoryAddress: candidate.factory.address,
      tickSpacing: candidate.tickSpacing,
      pool: candidate.pool,
      token0: token0.value,
      token1: token1.value,
      sqrtPriceX96: sqrtPriceX96.value,
      tick: tick.value,
      feePips: fee.value,
      liquidity: liquidity.value,
      stockBalance: stockBalance.value,
      usdcBalance: usdcBalance.value,
      stockBalanceHuman,
      usdcBalanceHuman,
      priceUsd,
      estimatedUsdTvl,
      depthUsd,
    };
    snapshots.push({
      ...basePool,
      quote: quoteUsdcInput(amountRaw, tokenDecimals, basePool),
    });
  }

  return { snapshots, errors: discovery.errors };
}

function toPublicPool(pool: PoolSnapshot | null, tokenDecimals: number): PublicPool | null {
  if (!pool) return null;
  return {
    factory: pool.factory,
    factoryAddress: pool.factoryAddress,
    tickSpacing: pool.tickSpacing,
    address: pool.pool,
    token0: pool.token0,
    token1: pool.token1,
    feePips: pool.feePips,
    liquidity: pool.liquidity.toString(),
    priceUsd: pool.priceUsd === null ? null : pool.priceUsd.toFixed(8),
    estimatedUsdTvl: pool.estimatedUsdTvl.toFixed(2),
    depthUsd: pool.depthUsd.toFixed(2),
    quote: pool.quote
      ? {
          amountOutRaw: pool.quote.amountOutRaw.toString(),
          amountOut: formatUnits(pool.quote.amountOutRaw, tokenDecimals),
          impactBps: pool.quote.impactBps.toFixed(2),
        }
      : null,
  };
}

function check(
  id: CheckResult["id"],
  label: string,
  status: CheckStatus,
  value: string,
  detail: string,
  source: string,
  data: CheckResult["data"],
): CheckResult {
  return { id, label, status, value, detail, source, data };
}

function readFailureDetail(read: ReadResult<unknown>): string {
  return read.ok ? "" : read.error;
}

function firstReadError(reads: readonly ReadResult<unknown>[]): string | null {
  const failure = reads.find((read) => !read.ok);
  return failure && !failure.ok ? failure.error : null;
}

export async function runPreflight(request: ValidatedPreflightRequest): Promise<PreflightResult> {
  const client = getBaseClient();
  const block = await client.getBlock();
  if (block.number === null) throw new Error("Base latest block did not include a block number");
  const blockNumber = block.number;
  const blockTimestamp = block.timestamp;
  const tokenAddress = request.token.address;
  const operationalWallet = getOperationalWalletAddress();
  const feedConfig = request.token.config;

  const [nameRead, symbolRead, decimalsRead, totalSupplyRead, multiplierRead, transferPausedRead, senderPolicyRead, receiverPolicyRead, executorPolicyRead, pendingMultiplierRead, pendingEffectiveAtRead] = await Promise.all([
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "name", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "symbol", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "decimals", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "totalSupply", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "multiplier", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "isPaused", args: [0], blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "policyId", args: [B20_POLICY_SCOPES.transferSender], blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "policyId", args: [B20_POLICY_SCOPES.transferReceiver], blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "policyId", args: [B20_POLICY_SCOPES.transferExecutor], blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "newUIMultiplier", blockNumber })),
    safeRead(() => client.readContract({ address: tokenAddress, abi: tokenAbi, functionName: "effectiveAt", blockNumber })),
  ]);

  const registryRead = await safeRead(() => client.readContract({
    address: COINBASE_ORACLE_REGISTRY,
    abi: registryAbi,
    functionName: "getOracleParams",
    args: [tokenAddress],
    blockNumber,
  }));

  const feedRead = feedConfig
    ? await safeRead(async () => {
        const [decimals, latest] = await Promise.all([
          client.readContract({ address: feedConfig.feedAddress, abi: feedAbi, functionName: "decimals", blockNumber }),
          client.readContract({ address: feedConfig.feedAddress, abi: feedAbi, functionName: "latestRoundData", blockNumber }),
        ]);
        return { decimals, latest };
      })
    : ({ ok: false, error: "no canonical Chainlink feed is mapped for this address" } as ReadResult<never>);

  const decimalsValue = decimalsRead.ok ? asNumber(decimalsRead.value, "token decimals") : decimalsRead;
  const tokenDecimals = decimalsValue.ok ? decimalsValue.value : 6;
  const tokenMetadata = {
    name: nameRead.ok ? asString(nameRead.value, "token name") : nameRead,
    symbol: symbolRead.ok ? asString(symbolRead.value, "token symbol") : symbolRead,
    decimals: decimalsValue,
    totalSupply: totalSupplyRead.ok ? asBigInt(totalSupplyRead.value, "token totalSupply") : totalSupplyRead,
    multiplier: multiplierRead.ok ? asBigInt(multiplierRead.value, "token multiplier") : multiplierRead,
    transferPaused: transferPausedRead.ok ? asBoolean(transferPausedRead.value, "token transfer pause") : transferPausedRead,
    senderPolicy: senderPolicyRead.ok ? asBigInt(senderPolicyRead.value, "sender policy ID") : senderPolicyRead,
    receiverPolicy: receiverPolicyRead.ok ? asBigInt(receiverPolicyRead.value, "receiver policy ID") : receiverPolicyRead,
    executorPolicy: executorPolicyRead.ok ? asBigInt(executorPolicyRead.value, "executor policy ID") : executorPolicyRead,
  };
  const displaySymbol = tokenMetadata.symbol.ok
    ? tokenMetadata.symbol.value
    : request.token.config?.symbol ?? request.token.input;
  const displayName = tokenMetadata.name.ok
    ? tokenMetadata.name.value
    : request.token.config?.name ?? "Unknown token";
  const tokenState: TokenState | null = tokenMetadata.name.ok && tokenMetadata.symbol.ok && tokenMetadata.decimals.ok && tokenMetadata.totalSupply.ok && tokenMetadata.multiplier.ok && tokenMetadata.transferPaused.ok && tokenMetadata.senderPolicy.ok && tokenMetadata.receiverPolicy.ok && tokenMetadata.executorPolicy.ok
    ? {
        name: tokenMetadata.name.value,
        symbol: tokenMetadata.symbol.value,
        decimals: tokenMetadata.decimals.value,
        totalSupply: tokenMetadata.totalSupply.value,
        multiplier: tokenMetadata.multiplier.value,
        transferPaused: tokenMetadata.transferPaused.value,
        policyIds: {
          sender: tokenMetadata.senderPolicy.value,
          receiver: tokenMetadata.receiverPolicy.value,
          executor: tokenMetadata.executorPolicy.value,
        },
        pendingMultiplier: pendingMultiplierRead.ok ? pendingMultiplierRead.value : null,
        pendingEffectiveAt: pendingEffectiveAtRead.ok ? pendingEffectiveAtRead.value : null,
        pendingReadSupported: pendingMultiplierRead.ok && pendingEffectiveAtRead.ok,
      }
    : null;

  const registryState: RegistryState | null = registryRead.ok
    ? (() => {
        const tuple = asTuple(registryRead.value, "registry response", 2);
        if (!tuple.ok) return null;
        const multiplier = asBigInt(tuple.value[0], "registry multiplier");
        const paused = asBoolean(tuple.value[1], "registry pause");
        return multiplier.ok && paused.ok ? { multiplier: multiplier.value, paused: paused.value } : null;
      })()
    : null;

  const feedState: FeedState | null = feedRead.ok
    ? (() => {
        const decimals = asNumber(feedRead.value.decimals, "feed decimals");
        const tuple = asTuple(feedRead.value.latest, "latestRoundData", 5);
        if (!decimals.ok || !tuple.ok) return null;
        const roundId = asBigInt(tuple.value[0], "feed roundId");
        const answer = asBigInt(tuple.value[1], "feed answer");
        const updatedAt = asBigInt(tuple.value[3], "feed updatedAt");
        if (!roundId.ok || !answer.ok || !updatedAt.ok) return null;
        const ageSeconds = blockTimestamp > updatedAt.value ? blockTimestamp - updatedAt.value : BigInt(0);
        return {
          decimals: decimals.value,
          answer: answer.value,
          roundId: roundId.value,
          updatedAt: updatedAt.value,
          ageSeconds,
          priceUsd: formatUnits(answer.value, decimals.value),
        };
      })()
    : null;

  const poolDiscovery = await readPoolSnapshots(client, tokenAddress, tokenDecimals, request.amountRaw, blockNumber);
  const mainPool = [...poolDiscovery.snapshots].sort((left, right) => right.estimatedUsdTvl - left.estimatedUsdTvl)[0] ?? null;

  const policyIds = tokenState?.policyIds ?? null;
  const policyAccounts = operationalWallet
    ? [operationalWallet, operationalWallet, AERODROME_CL_ROUTER] as const
    : null;
  const policyReads = policyIds && policyAccounts
    ? await Promise.all([
        safeRead(() => client.readContract({ address: B20_POLICY_REGISTRY, abi: policyAbi, functionName: "isAuthorized", args: [policyIds.sender, policyAccounts[0]], blockNumber })),
        safeRead(() => client.readContract({ address: B20_POLICY_REGISTRY, abi: policyAbi, functionName: "isAuthorized", args: [policyIds.receiver, policyAccounts[1]], blockNumber })),
        safeRead(() => client.readContract({ address: B20_POLICY_REGISTRY, abi: policyAbi, functionName: "isAuthorized", args: [policyIds.executor, policyAccounts[2]], blockNumber })),
      ])
    : null;
  const policyAuthorized = policyReads?.map((read) => read.ok ? asBoolean(read.value, "policy authorization") : read) ?? null;

  const checks: CheckResult[] = [];
  const registrySource = `Coinbase Onchain Registry ${COINBASE_ORACLE_REGISTRY}`;
  if (registryState) {
    checks.push(check(
      "registry",
      "Issuer registry",
      "PASS",
      "REGISTERED",
      `${displaySymbol} is registered in the Coinbase Onchain Registry.`,
      registrySource,
      { registered: true, oraclePaused: registryState.paused, registryMultiplier: formatUnits(registryState.multiplier, 18) },
    ));
  } else {
    const decoyDisclosure = request.token.decoy ? ` ${DECOY_DISCLOSURE}` : "";
    checks.push(check(
      "registry",
      "Issuer registry",
      "FAIL",
      "NOT REGISTERED",
      `${displaySymbol} is not registered in the Coinbase Onchain Registry.${decoyDisclosure}`,
      registrySource,
      { registered: false, decoy: request.token.decoy, error: readFailureDetail(registryRead) },
    ));
  }

  const policyFailure = policyAuthorized ? firstReadError(policyAuthorized) : null;
  if (!operationalWallet) {
    checks.push(check(
      "policy",
      "Transfer policy",
      "FAIL",
      "WALLET UNCONFIGURED",
      "The operational wallet is not configured on the server, so transfer policy cannot be checked.",
      `B20 policy scopes and PolicyRegistry ${B20_POLICY_REGISTRY}`,
      { operationalWallet: null, authorized: false },
    ));
  } else if (!tokenState || !policyAuthorized || policyFailure) {
    checks.push(check(
      "policy",
      "Transfer policy",
      "FAIL",
      "READ FAILED",
      `Transfer policy could not be verified for the operational wallet: ${policyFailure ?? firstReadError([senderPolicyRead, receiverPolicyRead, executorPolicyRead]) ?? "token policy surface unavailable"}.`,
      `B20 policy scopes and PolicyRegistry ${B20_POLICY_REGISTRY}`,
      { operationalWallet, authorized: false, error: policyFailure ?? "token policy surface unavailable" },
    ));
  } else if (policyAuthorized.some((read) => !read.ok || !read.value)) {
    const denied = policyAuthorized.find((read) => read.ok && !read.value);
    const deniedScope = denied === policyAuthorized[0] ? "sender" : denied === policyAuthorized[1] ? "receiver" : "executor";
    checks.push(check(
      "policy",
      "Transfer policy",
      "FAIL",
      "DENIED",
      `Transfer policy would deny the ${deniedScope} account for the planned swap.`,
      `B20 policy scopes and PolicyRegistry ${B20_POLICY_REGISTRY}`,
      { operationalWallet, authorized: false, deniedScope },
    ));
  } else {
    checks.push(check(
      "policy",
      "Transfer policy",
      "PASS",
      "AUTHORIZED",
      "The operational wallet and Aerodrome router pass the active transfer policy scopes.",
      `B20 policy scopes and PolicyRegistry ${B20_POLICY_REGISTRY}`,
      {
        operationalWallet,
        executor: AERODROME_CL_ROUTER,
        authorized: true,
        senderPolicyId: policyIds?.sender.toString() ?? null,
        receiverPolicyId: policyIds?.receiver.toString() ?? null,
        executorPolicyId: policyIds?.executor.toString() ?? null,
      },
    ));
  }

  if (tokenState) {
    checks.push(check(
      "pause",
      "Transfer pause",
      tokenState.transferPaused ? "FAIL" : "PASS",
      tokenState.transferPaused ? "PAUSED" : "LIVE",
      tokenState.transferPaused ? "B20 transfers are paused for this token." : "B20 transfers are live for this token.",
      `B20 isPaused(TRANSFER) on ${tokenAddress}`,
      { paused: tokenState.transferPaused },
    ));
  } else {
    checks.push(check(
      "pause",
      "Transfer pause",
      "FAIL",
      "READ FAILED",
      "The B20 transfer pause state could not be read.",
      `B20 isPaused(TRANSFER) on ${tokenAddress}`,
      { paused: null, error: readFailureDetail(transferPausedRead) },
    ));
  }

  const pendingUpdate = tokenState?.pendingReadSupported && tokenState.pendingMultiplier !== null && tokenState.pendingEffectiveAt !== null
    ? tokenState.pendingEffectiveAt > blockTimestamp && tokenState.pendingMultiplier !== tokenState.multiplier
    : null;
  const multiplierMismatch = tokenState && registryState ? tokenState.multiplier !== registryState.multiplier : false;
  if (!tokenState || multiplierMismatch || pendingUpdate === true) {
    const detail = !tokenState
      ? "The B20 multiplier could not be read."
      : multiplierMismatch
        ? "The token multiplier and Coinbase registry multiplier disagree."
        : "A scheduled multiplier update is pending, so the token is not countersigned.";
    checks.push(check(
      "multiplier",
      "Multiplier state",
      "FAIL",
      !tokenState ? "READ FAILED" : "UNSAFE",
      detail,
      `B20 multiplier on ${tokenAddress} and ${registrySource}`,
      { multiplier: tokenState ? formatUnits(tokenState.multiplier, 18) : null, registryMultiplier: registryState ? formatUnits(registryState.multiplier, 18) : null, pendingUpdate },
    ));
  } else if (pendingUpdate === null) {
    checks.push(check(
      "multiplier",
      "Multiplier state",
      "WARN",
      tokenState ? formatUnits(tokenState.multiplier, 18) : "UNKNOWN",
      "The current multiplier is live, but this deployed token does not expose the scheduled multiplier state selectors.",
      `B20 multiplier on ${tokenAddress}`,
      { multiplier: tokenState ? formatUnits(tokenState.multiplier, 18) : null, pendingUpdate: null, pendingState: "selector unavailable" },
    ));
  } else {
    checks.push(check(
      "multiplier",
      "Multiplier state",
      "PASS",
      formatUnits(tokenState.multiplier, 18),
      "The current multiplier is live and no scheduled multiplier update is pending.",
      `B20 multiplier on ${tokenAddress} and ${registrySource}`,
      { multiplier: formatUnits(tokenState.multiplier, 18), pendingUpdate: false, pendingEffectiveAt: tokenState.pendingEffectiveAt?.toString() ?? null },
    ));
  }

  const session = getUsEquitySession(blockTimestamp);
  const ageHours = feedState ? Number(feedState.ageSeconds) / 3600 : null;
  if (!feedState) {
    checks.push(check(
      "oracle",
      "Chainlink reference",
      "FAIL",
      "READ FAILED",
      `The Chainlink reference could not be read: ${readFailureDetail(feedRead)}.`,
      request.token.config ? `Chainlink feed ${request.token.config.feedAddress}` : "Canonical Chainlink feed mapping",
      { feedAddress: request.token.config?.feedAddress ?? null, ageHours: null, marketOpen: session.isOpen },
    ));
  } else if (registryState?.paused) {
    checks.push(check(
      "oracle",
      "Chainlink reference",
      "FAIL",
      `${ageHours?.toFixed(2)}h / PAUSED`,
      `The Chainlink reference is ${ageHours?.toFixed(2)} hours old and paused by the Coinbase oracle registry.`,
      `Chainlink feed ${request.token.config?.feedAddress ?? "unmapped"}`,
      { feedAddress: request.token.config?.feedAddress ?? null, ageHours, marketOpen: session.isOpen, registryPaused: true, updatedAt: feedState.updatedAt.toString() },
    ));
  } else if (session.isOpen && feedState.ageSeconds > BigInt(FEED_STALE_SECONDS)) {
    checks.push(check(
      "oracle",
      "Chainlink reference",
      "FAIL",
      `${ageHours?.toFixed(2)}h / STALE`,
      `The Chainlink reference is ${ageHours?.toFixed(2)} hours old during US market hours, beyond the 90-minute freshness bound.`,
      `Chainlink feed ${request.token.config?.feedAddress ?? "unmapped"}`,
      { feedAddress: request.token.config?.feedAddress ?? null, ageHours, marketOpen: true, updatedAt: feedState.updatedAt.toString() },
    ));
  } else if (!session.isOpen) {
    checks.push(check(
      "oracle",
      "Chainlink reference",
      "WARN",
      `${ageHours?.toFixed(2)}h / FROZEN`,
      `The Chainlink reference is ${ageHours?.toFixed(2)} hours old and frozen by design while the US market is closed (${session.reason}).`,
      `Chainlink feed ${request.token.config?.feedAddress ?? "unmapped"}`,
      { feedAddress: request.token.config?.feedAddress ?? null, ageHours, marketOpen: false, marketReason: session.reason, updatedAt: feedState.updatedAt.toString() },
    ));
  } else {
    checks.push(check(
      "oracle",
      "Chainlink reference",
      "PASS",
      `${ageHours?.toFixed(2)}h / FRESH`,
      `The Chainlink reference is ${ageHours?.toFixed(2)} hours old and within the market-hours freshness bound.`,
      `Chainlink feed ${request.token.config?.feedAddress ?? "unmapped"}`,
      { feedAddress: request.token.config?.feedAddress ?? null, ageHours, marketOpen: true, updatedAt: feedState.updatedAt.toString() },
    ));
  }

  if (!mainPool || !feedState || mainPool.priceUsd === null) {
    checks.push(check(
      "deviation",
      "Executable price",
      "FAIL",
      "UNAVAILABLE",
      !mainPool ? "No Aerodrome pool was found for this token and USDC pair." : "The executable pool price or Chainlink reference is unavailable.",
      mainPool ? `Aerodrome Slipstream pool ${mainPool.pool}` : "Aerodrome Slipstream pool discovery",
      { pool: mainPool?.pool ?? null, dexPriceUsd: mainPool?.priceUsd?.toFixed(8) ?? null, referencePriceUsd: feedState?.priceUsd ?? null, deviationPercent: null },
    ));
  } else {
    const reference = Number(feedState.priceUsd);
    const deviationPercent = Number.isFinite(reference) && reference > 0 ? Math.abs((mainPool.priceUsd / reference - 1) * 100) : null;
    let deviationStatus: CheckStatus = deviationPercent !== null && deviationPercent > 2 ? "FAIL" : deviationPercent !== null && deviationPercent > 1 ? "WARN" : "PASS";
    let detail = `Aerodrome executable price is ${formatPercent(deviationPercent)} from the Chainlink reference.`;
    if (mainPool.depthUsd < LOW_DEPTH_USD && deviationStatus !== "FAIL") {
      deviationStatus = "WARN";
      detail += ` Confidence is suppressed because one-sided pool depth is ${formatUsd(mainPool.depthUsd)}, below $250,000.`;
    }
    checks.push(check(
      "deviation",
      "Executable price",
      deviationStatus,
      `${formatUsd(mainPool.priceUsd)} / ${formatPercent(deviationPercent)}`,
      detail,
      `Aerodrome Slipstream pool ${mainPool.pool}; Chainlink ${request.token.config?.feedAddress ?? "unmapped"}`,
      { pool: mainPool.pool, dexPriceUsd: mainPool.priceUsd.toFixed(8), referencePriceUsd: feedState.priceUsd, deviationPercent, depthUsd: mainPool.depthUsd.toFixed(2), confidenceSuppressed: mainPool.depthUsd < LOW_DEPTH_USD, referenceStale: !session.isOpen },
    ));
  }

  if (!mainPool || !mainPool.quote) {
    checks.push(check(
      "liquidity",
      "Executable liquidity",
      "FAIL",
      "UNAVAILABLE",
      "Executable liquidity and price impact could not be computed from the live pool.",
      mainPool ? `Aerodrome Slipstream pool ${mainPool.pool}` : "Aerodrome Slipstream pool discovery",
      { pool: mainPool?.pool ?? null, depthUsd: mainPool?.depthUsd.toFixed(2) ?? null, impactBps: null },
    ));
  } else {
    const impactBps = mainPool.quote.impactBps;
    const status: CheckStatus = impactBps > 150 ? "FAIL" : impactBps > 50 ? "WARN" : "PASS";
    checks.push(check(
      "liquidity",
      "Executable liquidity",
      status,
      `${formatUsd(mainPool.depthUsd)} / ${impactBps.toFixed(2)} bps`,
      `A ${request.amountUsdc} USDC swap estimates ${impactBps.toFixed(2)} bps impact against ${formatUsd(mainPool.depthUsd)} one-sided pool depth.`,
      `Aerodrome Slipstream pool ${mainPool.pool}; reserve estimate from live pool state`,
      { pool: mainPool.pool, depthUsd: mainPool.depthUsd.toFixed(2), impactBps: impactBps.toFixed(2), feePips: mainPool.feePips },
    ));
  }

  const verdict = evaluateVerdict(checks);
  if (poolDiscovery.errors.length > 0) {
    console.warn(`Pool discovery completed with ${poolDiscovery.errors.length} non-primary read errors`);
  }
  const publicPool = toPublicPool(mainPool, tokenDecimals);
  return {
    input: { token: request.token.input, amountUsdc: request.amountUsdc },
    token: {
      address: tokenAddress,
      symbol: displaySymbol,
      name: displayName,
      decimals: tokenDecimals,
      canonical: request.token.config !== null,
      decoy: request.token.decoy,
      disclosure: request.token.decoy ? DECOY_DISCLOSURE : null,
    },
    chain: {
      chainId: 8453,
      blockNumber: blockNumber.toString(),
      blockTimestamp: blockTimestamp.toString(),
      blockTimestampIso: isoTimestamp(blockTimestamp),
      rpcSource: getRpcSourceLabel(),
    },
    operationalWallet,
    pool: publicPool,
    checks,
    verdict: verdict.verdict,
    reason: verdict.reason,
  };
}
