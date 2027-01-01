import type { NextRequest } from "next/server";
import { activate, handle } from "@/lib/server/demo-http";

export const POST = (request: NextRequest) => handle(() => activate(request));
