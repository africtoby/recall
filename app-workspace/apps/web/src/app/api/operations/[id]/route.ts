import type { NextRequest } from "next/server";
import { handle, operation } from "@/lib/server/demo-http";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handle(() => operation(request, id));
}
