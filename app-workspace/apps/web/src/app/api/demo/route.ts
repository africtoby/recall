import type { NextRequest } from "next/server";
import { demoInfo, handle, openDemo } from "@/lib/server/demo-http";

export const GET = demoInfo;
export const POST = (request: NextRequest) => handle(() => openDemo(request));
