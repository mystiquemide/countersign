import { ReceiptConfigurationError, getReceiptSignerAddress } from "@/server/receipt-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    return Response.json({
      chainId: 8453,
      signer: getReceiptSignerAddress(),
      domain: { name: "Countersign", version: "1" },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!(error instanceof ReceiptConfigurationError)) {
      console.error("Receipt public key lookup failed.");
    }
    return Response.json({ error: "Receipt signer is not configured." }, { status: 503 });
  }
}
