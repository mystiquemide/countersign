import type { Address } from "viem";

export const BASE_CHAIN_ID = 8453;

export const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address;
export const COINBASE_ORACLE_REGISTRY = "0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD" as Address;
export const B20_POLICY_REGISTRY = "0x8453000000000000000000000000000000000002" as Address;
export const AERODROME_CL_QUOTER = "0x514c8B5f54112481E28028F1166Bd78501089259" as Address;
export const AERODROME_CL_ROUTER = "0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F" as Address;

export const B20_POLICY_SCOPES = {
  transferSender: "0xb81736c875ab819dd97f59f2a6542cfb731ad52b4ae15a6f24df2fb02b0327f5",
  transferReceiver: "0x8a4b3fa2d8b921852bc0089c6ef0958aa6961897be36fd731330fe2cd23f8363",
  transferExecutor: "0x10be5173aff2a44e748bd9acd8b19fe34689581398a9db7ba2fb671e786ff7d8",
} as const;

export type StockConfig = {
  symbol: string;
  name: string;
  tokenAddress: Address;
  feedAddress: Address;
};

export const CANONICAL_STOCKS: readonly StockConfig[] = [
  {
    symbol: "AAPLc",
    name: "Apple",
    tokenAddress: "0xb200000000000000000000C2e324d24d7eEcd1fb" as Address,
    feedAddress: "0x787f13dEa48Db0897CbCDD985de77809D837F988" as Address,
  },
  {
    symbol: "AMZNc",
    name: "Amazon",
    tokenAddress: "0xb200000000000000000000d9192b6B456483C2E8" as Address,
    feedAddress: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295" as Address,
  },
  {
    symbol: "COINc",
    name: "Coinbase",
    tokenAddress: "0xb200000000000000000000c85a31389D71F3ecfb" as Address,
    feedAddress: "0x408e44f504A7371a345F03a73dDC96A4b48e8aa7" as Address,
  },
  {
    symbol: "CRCLc",
    name: "Circle",
    tokenAddress: "0xB20000000000000000000019f6E7C675b73C2e4D" as Address,
    feedAddress: "0x0231cF2635D1E17bB5c2462cc7504Ba1fBd61f33" as Address,
  },
  {
    symbol: "GOOGLc",
    name: "Alphabet",
    tokenAddress: "0xb2000000000000000000002D0BA3164cc74f58B7" as Address,
    feedAddress: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2" as Address,
  },
  {
    symbol: "INTCc",
    name: "Intel",
    tokenAddress: "0xB2000000000000000000004AFF16039bA04bdFBc" as Address,
    feedAddress: "0xAB657C39bac0D5886250D70849e2E3E008F2EECB" as Address,
  },
  {
    symbol: "METAc",
    name: "Meta",
    tokenAddress: "0xb2000000000000000000008bC8786B856E61707C" as Address,
    feedAddress: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D" as Address,
  },
  {
    symbol: "MSFTc",
    name: "Microsoft",
    tokenAddress: "0xB200000000000000000000Ab99cFa739E253872B" as Address,
    feedAddress: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c" as Address,
  },
  {
    symbol: "MSTRc",
    name: "MicroStrategy",
    tokenAddress: "0xb2000000000000000000004884b426556b92883d" as Address,
    feedAddress: "0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a" as Address,
  },
  {
    symbol: "NVDAc",
    name: "NVIDIA",
    tokenAddress: "0xb20000000000000000000078ee7ce2fE4908108C" as Address,
    feedAddress: "0x04689a41629776563E6822F76f2e57D148d28513" as Address,
  },
  {
    symbol: "SNDKc",
    name: "SanDisk",
    tokenAddress: "0xb200000000000000000000397293Cb8cda9a10c5" as Address,
    feedAddress: "0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA" as Address,
  },
  {
    symbol: "SPCXc",
    name: "SpaceX",
    tokenAddress: "0xb2000000000000000000007b9fcbd005511aCBd5" as Address,
    feedAddress: "0x6A634B235903C4ad6376892180d6fF8612e3Fa68" as Address,
  },
  {
    symbol: "TSLAc",
    name: "Tesla",
    tokenAddress: "0xb2000000000000000000001e800a7f5189430cD0" as Address,
    feedAddress: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4" as Address,
  },
] as const;

export const AERODROME_CL_FACTORIES: readonly { label: string; address: Address }[] = [
  {
    label: "Slipstream CLFactory v2",
    address: "0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef" as Address,
  },
  {
    label: "Slipstream CLFactory v1",
    address: "0xaDe65c38CD4849aDBA595a4323a8C7DdfE89716a" as Address,
  },
  {
    label: "Slipstream legacy CLFactory",
    address: "0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A" as Address,
  },
] as const;

export const OFFICIAL_SOURCES = {
  tokenizedStocks: "https://docs.base.org/specifications/b20/tokenized-stocks-on-base",
  b20Specification: "https://docs.base.org/specifications/b20/specification-overview",
  aerodromeSlipstream: "https://github.com/aerodrome-finance/slipstream",
} as const;
