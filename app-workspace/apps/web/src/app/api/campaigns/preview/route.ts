import type { NextRequest } from "next/server";
import { handle, preview } from "@/lib/server/demo-http";

export const POST = (request: NextRequest) => handle(() => preview(request));
