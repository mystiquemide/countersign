import { verifyReceiptSignature } from "@/lib/receipt";
import { readReceipt } from "@/server/receipt-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  try {
    const receipt = await readReceipt(id);
    if (!receipt) return Response.json({ error: "Receipt not found." }, { status: 404 });
    const valid = await verifyReceiptSignature(receipt);
    return Response.json({
      receiptId: receipt.id,
      valid,
      signer: receipt.signer,
      signature: receipt.signature,
      blockNumber: receipt.blockNumber,
      validUntil: receipt.validUntil,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Receipt signature could not be verified." }, { status: 500 });
  }
}
