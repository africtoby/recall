import type { NextRequest } from "next/server";
import { campaign, handle } from "@/lib/server/demo-http";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handle(() => campaign(request, id));
}
