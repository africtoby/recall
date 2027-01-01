import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import pg from "pg";

// Use an empty, disposable Postgres database with demo-schema.sql applied.
assert.ok(process.env.RECALL_DATABASE_URL, "Set RECALL_DATABASE_URL to a disposable demo database");
const dir = await mkdtemp(join(tmpdir(), "recall-s06-"));
const port = process.env.RECALL_SMOKE_PORT ?? "3016";
const base = "http://127.0.0.1:" + port;
const require = createRequire(import.meta.url);
const contractId = "CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5";
const keys = ["SPONSOR", "ADA", "JIN", "SOL", "FEE_PAYER"].map((role) => [role, Keypair.random()]);
const database = new pg.Client({ connectionString: process.env.RECALL_DATABASE_URL });
let child;

function start(live) {
  child = spawn(process.execPath, [
    "--import", pathToFileURL(fileURLToPath(new URL("./test-rpc.mjs", import.meta.url))).href,
    require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", port,
  ], {
    env: {
      ...process.env, RECALL_ORIGIN: base, RECALL_LOCAL_TESTNET: live ? "1" : "0",
      RECALL_TEST_RPC_DIR: dir, RECALL_CONTRACT_ID: contractId,
      ...Object.fromEntries(keys.map(([role, key]) => ["RECALL_" + role + "_SECRET", key.secret()])),
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
}

async function stop() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}

async function api(path, { cookie, body, status = 200, origin = base } = {}) {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { Origin: origin, "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  assert.equal(response.status, status, path + " " + JSON.stringify(data));
  assert.match(response.headers.get("cache-control"), /no-store/);
  return { ...data, setCookie: response.headers.get("set-cookie") };
}

async function ready() {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error("Next process exited");
    const result = await api("/api/demo").catch(() => null);
    if (result) return result;
    await delay(200);
  }
  throw new Error("Next start timed out");
}

async function open(mode) {
  const result = await api("/api/demo", { body: { mode }, status: 201 });
  assert.match(result.setCookie, /HttpOnly/i);
  assert.match(result.setCookie, /SameSite=strict/i);
  return { cookie: result.setCookie.split(";")[0], campaignId: result.campaignId };
}

try {
  await database.connect();
  assert.equal((await database.query("SELECT 1 FROM recall_sessions LIMIT 1")).rowCount, 0, "Use an empty demo database");
  start(false);
  assert.equal((await ready()).localTestnet, false);
  assert.equal((await api("/api/demo", { body: { mode: "testnet" }, status: 503 })).history.transactions.length, 3);
  await api("/api/demo", { body: { mode: "fixture" }, origin: "https://other.example", status: 403 });
  const [a, b] = await Promise.all([open("fixture"), open("fixture")]);
  assert.notEqual(a.campaignId, b.campaignId);
  const campaignPath = "/api/campaigns/" + a.campaignId;
  await api(campaignPath, { status: 401 });
  await api(campaignPath, { cookie: b.cookie, status: 404 });
  const preview = await api("/api/campaigns/preview", { cookie: a.cookie, body: { fixture: "northlight" } });
  assert.equal(preview.totalStroops, "1700000000");
  const input = { seller_id: "Seller", order_id: "one", recipient_address: keys[1][1].publicKey(), amount_xlm: "50" };
  const custom = await api("/api/campaigns/preview", { cookie: a.cookie, body: { rows: [input, { ...input, order_id: "two" }] } });
  assert.equal(custom.totalStroops, "1000000000");
  assert.equal(custom.canActivate, false);
  await api("/api/campaigns/preview", { cookie: a.cookie, body: { rows: [input, input] }, status: 422 });
  await api("/api/campaigns/preview", { cookie: a.cookie, body: { rows: [{ ...input, amount_xlm: "xyz" }] }, status: 422 });
  const activationInput = { campaignId: a.campaignId, fixture: "northlight" };
  const activate = "/api/campaigns/activate";
  await api(activate, { cookie: a.cookie, body: { ...activationInput, amount: "1" }, status: 400 });
  await api(activate, { cookie: b.cookie, body: activationInput, status: 404 });
  const activations = await Promise.all([1, 2].map(() => api(activate, { cookie: a.cookie, body: activationInput })));
  assert.equal(activations[0].id, activations[1].id);
  assert.equal(activations[0].state, "illustrative");
  assert.equal(activations[0].transactionHash, null);
  await api("/api/operations/" + activations[0].id, { cookie: b.cookie, status: 404 });
  const claim = "/api/claims/" + preview.allocations[1].id;
  await api(claim, { cookie: a.cookie, body: {}, status: 403 });
  await api("/api/demo", { cookie: a.cookie, body: { fixtureRole: "jin" } });
  const claims = await Promise.all([1, 2].map(() => api(claim, { cookie: a.cookie, body: {} })));
  assert.equal(claims[0].id, claims[1].id);
  let refresh = await api(campaignPath, { cookie: a.cookie });
  assert.equal(refresh.paidStroops, "500000000");
  assert.equal(refresh.heldStroops, "1200000000");
  assert.equal((await api("/api/campaigns/" + b.campaignId, { cookie: b.cookie })).state, "draft");
  console.log("Fixture API checks passed.");
  await stop();

  const now = Math.floor(Date.now() / 1000);
  const setRpc = (mode, time, campaign) => writeFile(dir + "/rpc.json", JSON.stringify({
    mode, time, campaign, feeKey: keys[4][1].xdrPublicKey().toXdr("base64"),
  }));
  await setRpc("unknown", now);
  start(true);
  assert.equal((await ready()).localTestnet, true);
  refresh = await api(campaignPath, { cookie: a.cookie });
  assert.equal(refresh.heldStroops, "1200000000");
  assert.equal(refresh.operations.length, 2);
  const live = await open("testnet");
  await api("/api/demo", { cookie: live.cookie, body: { fixtureRole: "jin" }, status: 403 });
  const liveInput = { campaignId: live.campaignId, fixture: "northlight" };
  await setRpc("outage", now);
  const outage = await api(activate, { cookie: live.cookie, body: liveInput, status: 503 });
  assert.equal(outage.error, "network_unavailable");
  assert.equal((await api("/api/campaigns/" + live.campaignId, { cookie: live.cookie })).state, "draft");
  await setRpc("unknown", now);
  const pending = await Promise.all([1, 2].map(() => api(activate, { cookie: live.cookie, body: liveInput, status: 202 })));
  assert.equal(pending[0].id, pending[1].id);
  assert.match(pending[0].transactionHash, /^[a-f0-9]{64}$/);
  const broadcasts = (await readFile(dir + "/broadcasts", "utf8")).trim().split("\n").map((row) => JSON.parse(row));
  assert.deepEqual(broadcasts, [{ hash: pending[0].transactionHash, persisted: true }]);
  const operationPath = "/api/operations/" + pending[0].id;
  await api(operationPath, { cookie: b.cookie, status: 404 });
  assert.equal((await api(operationPath, { cookie: live.cookie })).state, "pending");
  await setRpc("outage", now + 130);
  assert.equal((await api(operationPath, { cookie: live.cookie })).state, "pending");
  await setRpc("aged", now + 130);
  assert.equal((await api(operationPath, { cookie: live.cookie })).state, "pending");
  await setRpc("unknown", now + 130);
  const expired = await api(operationPath, { cookie: live.cookie });
  assert.equal(expired.state, "failed");
  assert.equal(expired.error, "envelope_expired");
  const retried = await api(activate, { cookie: live.cookie, body: liveInput, status: 202 });
  assert.notEqual(retried.transactionHash, pending[0].transactionHash);
  const livePreview = await api("/api/campaigns/preview", { cookie: live.cookie, body: { fixture: "northlight" } });
  const livePath = "/api/campaigns/" + live.campaignId;
  await setRpc("confirmed", now + 135, livePreview);
  const active = await api(livePath, { cookie: live.cookie });
  assert.equal(active.state, "active");
  assert.equal(active.fundedStroops, "1700000000");
  assert.equal(active.operations.find((row) => row.id === retried.id).state, "confirmed");
  const jin = livePreview.allocations[1];
  const liveClaim = await api("/api/claims/" + jin.id, { cookie: live.cookie, body: {}, status: 202 });
  await setRpc("confirmed", now + 140, {
    ...livePreview,
    allocations: livePreview.allocations.map((row) => row.id === jin.id ? { ...row, status: "paid" } : row),
  });
  const paid = await api(livePath, { cookie: live.cookie });
  assert.equal(paid.paidStroops, "500000000");
  assert.equal(paid.heldStroops, "1200000000");
  assert.equal(paid.operations.find((row) => row.id === liveClaim.id).state, "confirmed");
  await setRpc("outage", now + 145);
  assert.equal((await api(livePath, { cookie: live.cookie, status: 503 })).error, "network_unavailable");
  await database.query(
    "UPDATE recall_sessions SET rate_minute = date_trunc('minute', now()), rate_count = 60 WHERE campaign_id = $1",
    [a.campaignId],
  );
  await api(campaignPath, { cookie: a.cookie, status: 429 });
  await database.query("UPDATE recall_sessions SET expires_at = now() WHERE campaign_id = $1", [a.campaignId]);
  await api(campaignPath, { cookie: a.cookie, status: 401 });
  assert.equal((await api("/api/campaigns/" + b.campaignId, { cookie: b.cookie })).state, "draft");

  // Seed synthetic rolling usage in the disposable database to reach both signing limits.
  const seedUsage = (action, count) => database.query(
    `INSERT INTO recall_operations (id, campaign_id, action, state, tx_hash, tx_expires, first_ledger)
     SELECT id, $1, $2, 'failed', replace(id::text, '-', ''), $3, 6420420
     FROM (SELECT gen_random_uuid() AS id FROM generate_series(1, $4::int)) AS samples`,
    [live.campaignId, action, now, count],
  );
  const extra = await open("testnet");
  await seedUsage("activate", 1);
  const cappedActivation = await api(activate, {
    cookie: extra.cookie, body: { campaignId: extra.campaignId, fixture: "northlight" }, status: 429,
  });
  assert.equal(cappedActivation.error, "daily_limit");
  assert.equal((await api("/api/demo")).capped, true);
  await seedUsage("historical-claim", 20);
  const cappedClaim = await api("/api/claims/" + livePreview.allocations[0].id, {
    cookie: live.cookie, body: {}, status: 429,
  });
  assert.equal(cappedClaim.error, "daily_limit");
  console.log("Durable restart, simulated Testnet outage, safe retry, ledger reconciliation and both signing limits passed.");
} finally {
  await stop();
  await database.end();
  await rm(dir, { recursive: true, force: true });
}
