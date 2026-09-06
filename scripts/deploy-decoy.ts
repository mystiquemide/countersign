import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  type Abi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

const CONFIRMATION = "I_UNDERSTAND_MAINNET_WRITE";
const DEFAULT_OUTPUT = "evidence/decoy-deployment.json";
const ZERO_SUPPLY_ABI = [
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const satisfies Abi;

type FoundryArtifact = {
  abi: Abi;
  bytecode?: { object?: string };
};

function sanitizedError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s]+/g, "[rpc]").replace(/\s+/g, " ").trim().slice(0, 240);
}

function deployerPrivateKey(): Hex {
  const value = process.env.DECOY_DEPLOYER_PRIVATE_KEY?.trim();
  if (!value || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("DECOY_DEPLOYER_PRIVATE_KEY is missing or invalid.");
  }
  return value as Hex;
}

function artifact(): FoundryArtifact {
  const artifactPath = resolve("out/CountersignDecoy.sol/CountersignDecoy.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(artifactPath, "utf8")) as unknown;
  } catch {
    throw new Error("Decoy artifact is missing. Run forge build first.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Decoy artifact is invalid.");
  const candidate = parsed as FoundryArtifact;
  if (!Array.isArray(candidate.abi) || !candidate.bytecode?.object || !/^0x[0-9a-fA-F]+$/.test(candidate.bytecode.object)) {
    throw new Error("Decoy artifact does not contain deployable bytecode.");
  }
  return candidate;
}

async function main(): Promise<void> {
  if (process.env.CONFIRM_MAINNET_WRITE !== CONFIRMATION) {
    throw new Error(`Set CONFIRM_MAINNET_WRITE=${CONFIRMATION} to authorize this Base mainnet deployment.`);
  }
  const rpcUrl = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";
  const account = privateKeyToAccount(deployerPrivateKey());
  const publicClient = createPublicClient({ chain: base, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: base, transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  if (chainId !== 8453) throw new Error(`Refusing deployment on chain ${chainId}. Expected Base mainnet 8453.`);
  const balance = await publicClient.getBalance({ address: account.address });
  if (balance <= BigInt(0)) throw new Error(`Deployer ${account.address} has no ETH for deployment gas.`);

  const compiled = artifact();
  const hash = await walletClient.deployContract({
    abi: compiled.abi,
    bytecode: compiled.bytecode?.object as Hex,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) {
    throw new Error(`Decoy deployment did not confirm successfully. Transaction: ${hash}`);
  }
  const decoyAddress = getAddress(receipt.contractAddress);
  const totalSupply = await publicClient.readContract({
    address: decoyAddress,
    abi: ZERO_SUPPLY_ABI,
    functionName: "totalSupply",
  });
  if (totalSupply !== BigInt(0)) throw new Error("Decoy deployment minted a non-zero supply.");

  const outputPath = resolve(process.env.DECOY_DEPLOYMENT_OUTPUT ?? DEFAULT_OUTPUT);
  const proof = {
    schemaVersion: 1,
    chainId,
    token: {
      address: decoyAddress,
      name: "NVIDIA Corporation",
      symbol: "NVDAc",
      decimals: 8,
      totalSupply: totalSupply.toString(),
      disclosure: "decoy imposter deployed for the registry check demonstration, no liquidity",
    },
    deployer: account.address,
    transactionHash: hash,
    blockNumber: receipt.blockNumber.toString(),
  };
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(proof, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output: outputPath, ...proof }));
}

main().catch((error: unknown) => {
  console.error(`Decoy deployment failed: ${sanitizedError(error)}`);
  process.exitCode = 1;
});
