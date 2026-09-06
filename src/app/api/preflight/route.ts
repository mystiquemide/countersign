import { InputValidationError, parsePreflightRequest } from "@/server/validation";
import { runPreflight } from "@/server/preflight";
import { createReceipt } from "@/server/receipt";
import { ReceiptConfigurationError } from "@/server/receipt-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 16 * 1024;

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s]+/g, "[rpc]").replace(/\s+/g, " ").trim().slice(0, 240);
}

export async function POST(request: Request): Promise<Response> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json({ error: "Request body is too large." }, { status: 413 });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) {
      return Response.json({ error: "Request body is too large." }, { status: 413 });
    }
    body = JSON.parse(raw) as unknown;
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  try {
    const input = parsePreflightRequest(body);
    const result = await runPreflight(input);
    let receipt;
    try {
      receipt = await createReceipt(result, input.amountRaw);
    } catch (error) {
      if (error instanceof ReceiptConfigurationError) {
        console.error("Preflight receipt signer is not configured on the server.");
      } else {
        console.error(`Preflight receipt creation failed: ${errorMessage(error)}`);
      }
      return Response.json(
        { error: "Preflight ran, but the signed receipt service is unavailable." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json({
      ...result,
      receipt: {
        id: receipt.id,
        path: `/receipt/${receipt.id}`,
        apiPath: `/api/receipts/${receipt.id}`,
        verifyPath: `/api/receipts/${receipt.id}/verify`,
        validUntil: receipt.validUntil,
        signer: receipt.signer,
        signature: receipt.signature,
      },
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof InputValidationError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error(`Preflight request failed: ${errorMessage(error)}`);
    return Response.json(
      { error: "Preflight could not complete because the Base read service failed." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
