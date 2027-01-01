import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { validateRows, type NetworkMode } from "@recall/domain";
import { DemoError, fixtureAdapter, type Draft, type SettlementAdapter } from "./settlement";
import { localTestnet } from "./stellar";
import fixture from "../../../../../fixtures/northlight-valid.json";

export const sessionSeconds = 4 * 60 * 60;
const campaignSeconds = 2 * 60 * 60;
const hexId = () => randomBytes(32).toString("hex");
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const seconds = () => Math.floor(Date.now() / 1000);

type Session = { draft: Draft; role: number };
type Operation = {
  id: string;
  action: string;
  state: "illustrative" | "pending" | "confirmed" | "failed";
  tx_hash: string | null;
  tx_expires: string | null;
  first_ledger: string | null;
  ledger: string | null;
  confirmed_at: Date | null;
  error: string | null;
};

let pool: Pool | undefined;
function db() {
  if (!process.env.RECALL_DATABASE_URL) throw new DemoError("storage_unavailable", 503);
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.RECALL_DATABASE_URL,
      max: 5, connectionTimeoutMillis: 3000, statement_timeout: 25000,
    });
    pool.on("error", () => console.warn("Recall idle database connection lost"));
  }
  return pool;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const selectAdapter = (draft: Draft) => draft.mode === "fixture" ? fixtureAdapter : localTestnet().adapter;

export async function createSession(mode: NetworkMode) {
  const live = mode === "testnet" ? localTestnet() : null;
  const input = fixture.rows.map((row, index) => ({
    ...row, recipient_address: live?.recipients[index] ?? row.recipient_address,
  }));
  const draft: Draft = {
    id: hexId(), mode, deadline: seconds() + campaignSeconds,
    allocations: validateRows(input).map((row) => ({ ...row, id: hexId() })),
    testnet: live?.deployment,
  };
  const token = hexId();
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(62060, 1)");
    const { rows: [usage] } = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM recall_sessions WHERE created_at > now() - interval '1 minute'",
    );
    if (usage.count >= 30) throw new DemoError("rate_limited", 429);
    await client.query(
      "INSERT INTO recall_sessions (campaign_id, token_hash, draft, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 second')",
      [draft.id, hash(token), draft, sessionSeconds],
    );
  });
  return { token, draft };
}

export async function session(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new DemoError("session_required", 401);
  const { rows: [row] } = await db().query<Session & { rate_count: number }>(
    `UPDATE recall_sessions SET
        rate_count = CASE WHEN rate_minute = date_trunc('minute', statement_timestamp()) THEN rate_count + 1 ELSE 1 END,
        rate_minute = date_trunc('minute', statement_timestamp())
      WHERE token_hash = $1 AND expires_at > statement_timestamp()
      RETURNING draft, role, rate_count`, [hash(token)],
  );
  if (!row) throw new DemoError("session_required", 401);
  if (row.rate_count > 60) throw new DemoError("rate_limited", 429);
  return { draft: row.draft, role: row.role };
}

export async function switchFixtureRole(current: Session, role: number) {
  if (current.draft.mode !== "fixture") throw new DemoError("fixture_roles_only", 403);
  await db().query("UPDATE recall_sessions SET role = $1 WHERE campaign_id = $2", [role, current.draft.id]);
}

function operationView(row: Operation) {
  return {
    id: row.id, action: row.action, state: row.state, transactionHash: row.tx_hash,
    ledger: row.ledger === null ? null : Number(row.ledger),
    confirmedAt: row.confirmed_at,
    error: row.error,
    retry: row.state === "pending" ? "poll_operation" : row.state === "failed" ? "retry_action" : null,
  };
}

async function reconcile(row: Operation, adapter: SettlementAdapter) {
  if (row.state !== "pending" || !row.tx_hash) return row;
  try {
    const result = await adapter.lookup({
      hash: row.tx_hash, expires: Number(row.tx_expires), firstLedger: Number(row.first_ledger),
    });
    if (result.state !== "pending") {
      await db().query(
        "UPDATE recall_operations SET state = $2, ledger = $3, confirmed_at = $4, error = $5 WHERE id = $1 AND state = 'pending'",
        [row.id, result.state, result.ledger ?? null, result.state === "confirmed" ? result.confirmedAt : null,
          result.state === "failed" ? result.error : null],
      );
      const updated = await db().query<Operation>("SELECT * FROM recall_operations WHERE id = $1", [row.id]);
      return updated.rows[0];
    }
  } catch {
    // Preserve the intended hash and pending state through outages or incomplete history.
  }
  return row;
}

export async function submitAction(current: Session, action: string) {
  const { draft } = current;
  const adapter = selectAdapter(draft);
  const live = draft.mode === "testnet";
  if (live) {
    const { rows: [pending] } = await db().query<Operation>("SELECT * FROM recall_operations WHERE state = 'pending'");
    if (pending) await reconcile(pending, adapter);
  }
  const { row, submit } = await transaction(async (client) => {
    const { rows: [locked] } = await client.query<{ role: number }>(
      "SELECT role FROM recall_sessions WHERE campaign_id = $1 AND expires_at > now() FOR UPDATE", [draft.id],
    );
    if (!locked) throw new DemoError("session_required", 401);
    const activation = action === "activate";
    const index = draft.allocations.findIndex((item) => item.id === action);
    if (!activation && index === -1) throw new DemoError("not_found", 404);
    if (!live && (activation ? locked.role !== -1 : locked.role !== index)) {
      throw new DemoError("actor_forbidden", 403);
    }
    const { rows: [existing] } = await client.query<Operation>(
      "SELECT * FROM recall_operations WHERE campaign_id = $1 AND action = $2 AND state <> 'failed'",
      [draft.id, action],
    );
    if (existing) return { row: existing };
    if (seconds() >= draft.deadline) throw new DemoError("campaign_expired", 409);
    if (!activation) {
      const active = await client.query(
        "SELECT 1 FROM recall_operations WHERE campaign_id = $1 AND action = 'activate' AND state IN ('confirmed', 'illustrative')",
        [draft.id],
      );
      if (!active.rowCount) throw new DemoError("campaign_inactive", 409);
    }
    if (live) {
      await client.query("SELECT pg_advisory_xact_lock(62060, 2)");
      const pending = await client.query("SELECT 1 FROM recall_operations WHERE state = 'pending'");
      if (pending.rowCount) throw new DemoError("signer_busy", 409);
      const usage = await signingUsage(client);
      if (usage.total >= 24 || (activation && usage.activations >= 3)) throw new DemoError("daily_limit", 429);
    }
    const prepared = await adapter.prepare(draft, action);
    const tx = prepared.state === "pending" ? prepared.transaction : null;
    const { rows: [row] } = await client.query<Operation>(
      `INSERT INTO recall_operations (id, campaign_id, action, state, tx_hash, tx_expires, first_ledger)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [randomUUID(), draft.id, action, prepared.state, tx?.hash, tx?.expires, tx?.firstLedger],
    );
    return { row, submit: prepared.state === "pending" ? prepared.submit : undefined };
  });
  // Broadcast only after PostgreSQL commits the hash. A lost response leaves a pollable operation.
  if (submit) await submit().catch(() => {});
  return operationView(row);
}

export async function getOperation(draft: Draft, id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new DemoError("not_found", 404);
  const { rows: [row] } = await db().query<Operation>(
    "SELECT * FROM recall_operations WHERE campaign_id = $1 AND id = $2", [draft.id, id],
  );
  if (!row) throw new DemoError("not_found", 404);
  return operationView(row.state === "pending" ? await reconcile(row, selectAdapter(draft)) : row);
}

export async function getCampaign(draft: Draft) {
  const { rows } = await db().query<Operation>(
    "SELECT * FROM recall_operations WHERE campaign_id = $1 ORDER BY created_at, id", [draft.id],
  );
  const adapter = selectAdapter(draft);
  const settled = await Promise.all(rows.map((row) => reconcile(row, adapter)));
  const activation = settled.find((row) => row.action === "activate" && row.state !== "failed");
  const active = activation?.state === "confirmed" || activation?.state === "illustrative";
  const minLedger = Math.max(0, ...settled.filter((row) => row.state === "confirmed").map((row) => Number(row.ledger)));
  const chain = active ? await adapter.read(draft, minLedger) : null;
  const paid = new Set(chain?.paid ?? settled.filter((row) => row.state === "illustrative").map((row) => row.action));
  const sum = (items: Draft["allocations"]) => items.reduce((total, row) => total + BigInt(row.amountStroops), 0n);
  const funded = active ? sum(draft.allocations) : 0n;
  const paidTotal = sum(draft.allocations.filter((row) => paid.has(row.id)));
  const expired = (chain?.ledgerTime ?? seconds()) >= draft.deadline;
  const state = activation?.state === "pending" ? "submitting"
    : !active ? "draft"
    : chain && BigInt(chain.returnedStroops) > 0n ? "closed"
    : paidTotal === funded ? "exhausted"
    : expired ? "expired" : "active";
  return {
    id: draft.id, mode: draft.mode, state, asset: "XLM", deadline: draft.deadline,
    allocations: draft.allocations.map((row) => ({
      ...row, status: paid.has(row.id) ? "paid" : expired ? "expired" : "available",
    })),
    fundedStroops: chain?.fundedStroops ?? funded.toString(),
    paidStroops: chain?.paidStroops ?? paidTotal.toString(),
    heldStroops: chain?.heldStroops ?? (funded - paidTotal).toString(),
    returnedStroops: chain?.returnedStroops ?? "0", operations: settled.map(operationView),
  };
}

export async function storageReady() {
  try {
    await db().query("SELECT 1 FROM recall_sessions LIMIT 1");
    return true;
  } catch { return false; }
}


export async function signingUsage(connection: PoolClient | Pool = db()) {
      const { rows: [usage] } = await connection.query<{ total: number; activations: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE action = 'activate')::int AS activations
          FROM recall_operations WHERE tx_hash IS NOT NULL AND created_at > now() - interval '24 hours'`,
      );
  return usage;
}
