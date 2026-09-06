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
    return Response.json(receipt, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Receipt could not be read." }, { status: 500 });
  }
}
