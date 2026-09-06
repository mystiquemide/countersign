import { createPublicClient, fallback, http } from "viem";
import { base } from "viem/chains";

export function getBaseClient() {
  const primary = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";
  const secondary = process.env.BASE_RPC_FALLBACK_URL ?? "https://base-rpc.publicnode.com";
  const urls = primary === secondary ? [primary] : [primary, secondary];
  return createPublicClient({
    chain: base,
    transport: fallback(urls.map((url) => http(url, { retryCount: 1, timeout: 12_000 }))),
  });
}

export function getRpcSourceLabel(): string {
  return process.env.BASE_RPC_URL ? "Configured Base RPC" : "Base public RPC";
}
