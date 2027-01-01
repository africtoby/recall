import "server-only";
import { type NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import { validateRows, type ImportRow } from "@recall/domain";
import { localTestnet } from "./stellar";
import { signingUsage, storageReady, createSession, getCampaign, getOperation, session, sessionSeconds, submitAction, switchFixtureRole } from "./demo-store";
import { DemoError } from "./settlement";

const roles = ["organizer", "ada", "jin", "sol"];
const cookie = "recall_session";
const txBase = "https://horizon-testnet.stellar.org/transactions/";
const history = {
  label: "Verified Stellar Testnet history · no cash value",
  campaignId: "af1f2064a8d806dced6782267ab1f98127859c755f07af6dd8f724d86df40228",
  fundedStroops: "1700000000", paidStroops: "700000000", heldStroops: "1000000000",
  transactions: [
    txBase + "57df159a57ea68e128a63d52c772cef3698c0522bb082de63468604f696f9461",
    txBase + "671d321b76be85d485f311a1ce75ec6ba251b10692f51ee3b39864cc584328dd",
    txBase + "1c7a2f9a782ead84e9a84fe88c50c80393a812f61f1de1a484e009d96ea31d5e",
  ],
};

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handle(work: () => Promise<Response> | Response) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DemoError) {
      const retry = error.status === 429 ? "wait_and_retry" : error.status === 503 ? "retry_later"
        : error.code === "signer_busy" ? "poll_and_retry" : null;
      const response = reply({ error: error.code, retry }, error.status);
      if (error.status === 429) response.headers.set("Retry-After", error.code === "daily_limit" ? "86400" : "60");
      return response;
    }
    return reply({ error: "storage_unavailable", retry: "retry_later" }, 503);
  }
}

function origin() {
  return new URL(process.env.RECALL_ORIGIN ?? "http://localhost:3000");
}

function isLocalTestnet(request: NextRequest) {
  const expected = origin();
  return process.env.RECALL_LOCAL_TESTNET === "1" &&
    expected.protocol === "http:" && expected.hostname === "127.0.0.1" &&
    request.headers.get("host") === expected.host;
}

function validateOrigin(request: NextRequest) {
  const expected = origin();
  if (request.headers.get("origin") !== expected.origin || request.headers.get("host") !== expected.host) {
    throw new DemoError("origin_forbidden", 403);
  }
}

const invalid = () => new DemoError("invalid_input", 400);

async function body(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw invalid();
  const reader = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  if (!reader) throw invalid();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        throw new DemoError("payload_too_large", 413);
      }
      json += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(json + decoder.decode());
    if (!result || typeof result !== "object" || Array.isArray(result)) throw invalid();
    return result;
  } catch (error) {
    if (error instanceof DemoError) throw error;
    throw invalid();
  }
}

async function authenticate(request: NextRequest) {
  const current = await session(request.cookies.get(cookie)?.value);
  if (current.draft.mode === "testnet" && !isLocalTestnet(request)) throw new DemoError("live_demo_unavailable", 503);
  return current;
}

export async function demoInfo(request: NextRequest) {
  const fixture = await storageReady();
  let live = false;
  let capped = false;
  if (fixture && isLocalTestnet(request)) {
    try {
      const usage = await signingUsage();
      capped = usage.total >= 24 || usage.activations >= 3;
      if (!capped) live = await localTestnet().health();
    } catch { live = false; }
  }
  return reply({ fixture, localTestnet: live, capped, history });
}

export async function replay(request: NextRequest, id: string) {
  validateOrigin(request);
  const { draft } = await authenticate(request);
  if (draft.mode !== "testnet" || !isLocalTestnet(request)) throw new DemoError("live_demo_unavailable", 403);
  const before = await getCampaign(draft);
  if (!before.allocations.some(row => row.id === id && row.status === "paid")) {
    throw new DemoError("claim_not_paid", 409);
  }
  const ledger = await localTestnet().checkReplay(draft, id);
  const after = await getCampaign(draft);
  if (before.heldStroops !== after.heldStroops || before.paidStroops !== after.paidStroops) {
    throw new DemoError("balance_changed", 409);
  }
  return reply({ phase: "simulation", code: 10, ledger, heldStroops: after.heldStroops });
}

export async function openDemo(request: NextRequest) {
  validateOrigin(request);
  const input = await body(request);
  if (Object.keys(input).length !== 1) throw invalid();
  if (typeof input.fixtureRole === "string") {
    const role = roles.indexOf(input.fixtureRole);
    if (role < 0) throw invalid();
    await switchFixtureRole(await authenticate(request), role - 1);
    return reply({ role: input.fixtureRole, mode: "fixture" });
  }
  if (input.mode !== "fixture" && input.mode !== "testnet") throw invalid();
  if (input.mode === "testnet" && !isLocalTestnet(request)) {
    return reply({ error: "live_demo_unavailable", history }, 503);
  }
  const { token, draft } = await createSession(input.mode);
  const response = reply({
    campaignId: draft.id, mode: draft.mode, role: draft.mode === "fixture" ? "organizer" : "local_operator",
  }, 201);
  response.cookies.set(cookie, token, { httpOnly: true, secure: origin().protocol === "https:", sameSite: "strict", path: "/api", maxAge: sessionSeconds });
  return response;
}

function isRow(value: unknown): value is ImportRow {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === 4 &&
    typeof row.seller_id === "string" && /^[a-z\d_-]{1,40}$/i.test(row.seller_id.trim()) &&
    typeof row.order_id === "string" && /^[a-z\d_-]{1,40}$/i.test(row.order_id.trim()) &&
    typeof row.recipient_address === "string" && StrKey.isValidEd25519PublicKey(row.recipient_address.trim()) &&
    typeof row.amount_xlm === "string" && row.amount_xlm.length <= 48;
}

export async function preview(request: NextRequest) {
  validateOrigin(request);
  const { draft } = await authenticate(request);
  const input = await body(request);
  if (Object.keys(input).length !== 1) throw invalid();
  let allocations;
  let canActivate;
  if (input.fixture === "northlight") {
    allocations = draft.allocations;
    canActivate = true;
  } else {
    if (!Array.isArray(input.rows) || !input.rows.length || input.rows.length > 10) throw invalid();
    if (!input.rows.every(isRow)) throw new DemoError("invalid_row", 422);
    try {
      allocations = validateRows(input.rows);
    } catch (error) {
      throw new DemoError(error instanceof Error ? error.message : "invalid_row", 422);
    }
    canActivate = false;
  }
  const total = allocations.reduce((sum, row) => sum + BigInt(row.amountStroops), 0n);
  return reply({
    campaignId: draft.id, mode: draft.mode, asset: "XLM", canActivate,
    allocations, totalStroops: total.toString(), deadline: draft.deadline,
  });
}

export async function activate(request: NextRequest) {
  validateOrigin(request);
  const current = await authenticate(request);
  const input = await body(request);
  if (Object.keys(input).length !== 2 || typeof input.campaignId !== "string" || input.fixture !== "northlight") throw invalid();
  if (input.campaignId !== current.draft.id) throw new DemoError("not_found", 404);
  const operation = await submitAction(current, "activate");
  return reply(operation, operation.state === "pending" ? 202 : 200);
}

export async function claim(request: NextRequest, id: string) {
  validateOrigin(request);
  const current = await authenticate(request);
  if (request.body !== null && Object.keys(await body(request)).length) throw invalid();
  if (!/^[a-f0-9]{64}$/.test(id)) throw new DemoError("not_found", 404);
  const operation = await submitAction(current, id);
  return reply(operation, operation.state === "pending" ? 202 : 200);
}

export async function campaign(request: NextRequest, id: string, byAllocation = false) {
  const { draft, role } = await authenticate(request);
  if (byAllocation ? !draft.allocations.some(row => row.id === id) : id !== draft.id) throw new DemoError("not_found", 404);
  const view = await getCampaign(draft);
  return reply({ ...view, role: draft.mode === "fixture" ? roles[role + 1] : "local_operator" });
}

export async function operation(request: NextRequest, id: string) {
  const { draft } = await authenticate(request);
  return reply(await getOperation(draft, id));
}
