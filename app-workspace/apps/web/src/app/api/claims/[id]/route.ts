import type { NextRequest } from "next/server";
import { campaign, claim, handle } from "@/lib/server/demo-http";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handle(() => claim(request, id));
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handle(() => campaign(request, id, true));
}
