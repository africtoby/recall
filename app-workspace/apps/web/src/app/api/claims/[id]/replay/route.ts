import type { NextRequest } from "next/server";
import { replay, handle } from "@/lib/server/demo-http";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handle(() => replay(request, id));
}
