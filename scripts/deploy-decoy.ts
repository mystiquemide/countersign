import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

const CONFIRMATION = "I_UNDERSTAND_MAINNET_WRITE";
const DEFAULT_OUTPUT = "evidence/decoy-deployment.json";
const DECOY_READ_ABI = [
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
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

function transactionHash(value: string): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error("DECOY_DEPLOYMENT_TX_HASH is invalid.");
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
  const rpcUrl = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";
  const publicClient = createPublicClient({ chain: base, transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  if (chainId !== 8453) throw new Error(`Refusing deployment on chain ${chainId}. Expected Base mainnet 8453.`);

  const readDecoyMetadata = async (address: Address) => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const code = await publicClient.getBytecode({ address });
        if (!code || code === "0x") throw new Error("deployed bytecode is not visible yet");
        const [name, symbol, decimals, totalSupply] = await Promise.all([
          publicClient.readContract({ address, abi: DECOY_READ_ABI, functionName: "name" }),
          publicClient.readContract({ address, abi: DECOY_READ_ABI, functionName: "symbol" }),
          publicClient.readContract({ address, abi: DECOY_READ_ABI, functionName: "decimals" }),
          publicClient.readContract({ address, abi: DECOY_READ_ABI, functionName: "totalSupply" }),
        ]);
        return { codePresent: true, name, symbol, decimals, totalSupply };
      } catch (error) {
        lastError = error;
        if (attempt < 5) await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
      }
    }
    throw new Error(`Decoy metadata was not readable after deployment: ${sanitizedError(lastError)}`);
  };

  const compiled = artifact();
  const existingAddress = process.env.DECOY_EXISTING_ADDRESS?.trim();
  const existingHash = process.env.DECOY_DEPLOYMENT_TX_HASH?.trim();
  let deploymentMode: "submitted" | "recovered";
  let decoyAddress: Address;
  let hash: Hex;
  let blockNumber: bigint;
  let deployer: Address;

  if (existingAddress || existingHash) {
    if (!existingAddress || !existingHash) throw new Error("Recovery requires both DECOY_EXISTING_ADDRESS and DECOY_DEPLOYMENT_TX_HASH.");
    decoyAddress = getAddress(existingAddress);
    hash = transactionHash(existingHash);
    const [receipt, transaction] = await Promise.all([
      publicClient.getTransactionReceipt({ hash }),
      publicClient.getTransaction({ hash }),
    ]);
    if (receipt.status !== "success" || !receipt.contractAddress || getAddress(receipt.contractAddress) !== decoyAddress || transaction.to !== null) {
      throw new Error("The supplied transaction is not a successful deployment of the supplied decoy address.");
    }
    deploymentMode = "recovered";
    blockNumber = receipt.blockNumber;
    deployer = getAddress(transaction.from);
  } else {
    if (process.env.CONFIRM_MAINNET_WRITE !== CONFIRMATION) {
      throw new Error(`Set CONFIRM_MAINNET_WRITE=${CONFIRMATION} to authorize this Base mainnet deployment.`);
    }
    const account = privateKeyToAccount(deployerPrivateKey());
    const walletClient = createWalletClient({ account, chain: base, transport: http(rpcUrl) });
    const balance = await publicClient.getBalance({ address: account.address });
    if (balance <= BigInt(0)) throw new Error(`Deployer ${account.address} has no ETH for deployment gas.`);
    hash = await walletClient.deployContract({
      abi: compiled.abi,
      bytecode: compiled.bytecode?.object as Hex,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success" || !receipt.contractAddress) {
      throw new Error(`Decoy deployment did not confirm successfully. Transaction: ${hash}`);
    }
    deploymentMode = "submitted";
    decoyAddress = getAddress(receipt.contractAddress);
    blockNumber = receipt.blockNumber;
    deployer = account.address;
  }

  const metadata = await readDecoyMetadata(decoyAddress);
  if (metadata.name !== "NVIDIA Corporation" || metadata.symbol !== "NVDAc" || metadata.decimals !== 8) {
    throw new Error("Decoy metadata does not match the disclosed NVDAc imposter.");
  }
  if (metadata.totalSupply !== BigInt(0)) throw new Error("Decoy deployment minted a non-zero supply.");

  const outputPath = resolve(process.env.DECOY_DEPLOYMENT_OUTPUT ?? DEFAULT_OUTPUT);
  const proof = {
    schemaVersion: 1,
    chainId,
    token: {
      address: decoyAddress,
      name: metadata.name,
      symbol: metadata.symbol,
      decimals: metadata.decimals,
      totalSupply: metadata.totalSupply.toString(),
      disclosure: "decoy imposter deployed for the registry check demonstration, no liquidity",
    },
    deployer,
    transactionHash: hash,
    blockNumber: blockNumber.toString(),
    deploymentMode,
  };
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(proof, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output: outputPath, ...proof }));
}

main().catch((error: unknown) => {
  console.error(`Decoy deployment failed: ${sanitizedError(error)}`);
  process.exitCode = 1;
});
