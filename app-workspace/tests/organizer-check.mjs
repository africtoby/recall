import assert from "node:assert/strict";
import { Keypair, Networks } from "@stellar/stellar-sdk/base";
import { db, env, origin, worker } from "./mail-local.mjs";

const path = "/api/organizer/";
const network = Networks.TESTNET;
const a = Keypair.random();
const b = Keypair.random();
const payload = (key) => ({ wallet: key.publicKey(), network });
const sign = (key, message) => Buffer.from(key.signMessage(message)).toString("base64");
const cookie = (response, name) => response.headers.getSetCookie().find((v) => v.startsWith(name + "="))?.split(";")[0];
const session = (response) => cookie(response, "recall_organizer");
const browser = (response) => cookie(response, "recall_organizer_challenge");
const mailRow = db.prepare("SELECT value FROM recall_ephemeral WHERE id='organizer-upgrade-fixture'").get();
assert.equal(mailRow?.value, "preserved");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recall_organizer_campaigns").get().n, 0);

async function request(route, data, cookies = [], opts = {}) {
  const headers = new Headers(opts.headers);
  if (cookies.length) headers.set("cookie", cookies.join("; "));
  if (data !== undefined) {
    if (!headers.has("origin")) headers.set("origin", origin);
    headers.set("content-type", "application/json");
  }
  return worker.fetch(new Request((opts.origin ?? origin) + path + route, {
    method: data === undefined ? "GET" : "POST",
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
  }), opts.env ?? env);
}

async function challenge(key) {
  const response = await request("challenge", payload(key));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict; Max-Age=180/);
  const data = await response.json();
  assert.ok(data.message.includes(origin) && data.message.includes(network) && data.message.includes(key.publicKey()));
  return { data, cookie: browser(response) };
}

async function login(key, previous = []) {
  const ch = await challenge(key);
  const response = await request("verify", {
    ...payload(key), id: ch.data.id, signature: sign(key, ch.data.message),
  }, [ch.cookie, ...previous]);
  assert.equal(response.status, 200);
  assert.match(response.headers.getSetCookie().find((v) => v.startsWith("recall_organizer=")), /HttpOnly; SameSite=Strict; Max-Age=28800/);
  return { cookie: session(response), profile: (await response.json()).profile };
}

assert.equal((await request("challenge", { ...payload(a), network: Networks.PUBLIC })).status, 400);
assert.equal((await request("challenge", payload(a), [], { headers: { origin: "https://wrong.example" } })).status, 403);
assert.equal((await request("session", undefined, [], { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
assert.deepEqual(await (await request("session")).json(), { profile: null });
assert.equal((await request("profile", { name: "Anonymous" }, ["recipient_session=fixture"])).status, 401);

const ch = await challenge(a);
const proof = { ...payload(a), id: ch.data.id, signature: sign(a, ch.data.message) };
assert.equal((await request("verify", proof)).status, 401);
assert.equal((await request("verify", { ...proof, network: Networks.PUBLIC }, [ch.cookie])).status, 401);
assert.equal((await request("verify", { ...proof, wallet: b.publicKey() }, [ch.cookie])).status, 401);
assert.equal((await request("verify", { ...proof, signature: sign(b, ch.data.message) }, [ch.cookie])).status, 401);
assert.equal((await request("verify", { ...proof, signature: sign(a, ch.data.message.replace(origin, "https://wrong.example")) }, [ch.cookie])).status, 401);
assert.equal((await request("verify", { ...proof, signature: sign(a, ch.data.message.replace(network, Networks.PUBLIC)) }, [ch.cookie])).status, 401);
const forkOrigin = "https://other.example";
assert.equal((await request("verify", proof, [ch.cookie], {
  origin: forkOrigin, headers: { origin: forkOrigin }, env: { ...env, RECALL_PUBLIC_ORIGIN: forkOrigin },
})).status, 401);
const competing = await Promise.all([request("verify", proof, [ch.cookie]), request("verify", proof, [ch.cookie])]);
assert.deepEqual(competing.map((r) => r.status).sort(), [200, 401]);
assert.equal((await request("verify", proof, [ch.cookie])).status, 401);
const aCookie = session(competing.find((r) => r.ok));
assert.equal((await request("profile", { name: "Fixture A" }, [aCookie])).status, 200);
assert.equal((await request("profile", { name: "   " }, [aCookie])).status, 400);
assert.equal((await request("profile", { name: "a".repeat(2300) }, [aCookie])).status, 413);

const other = await login(b);
assert.equal(other.profile.name, "");
assert.equal((await request("profile", { wallet: a.publicKey(), name: "Wrong owner" }, [other.cookie])).status, 400);
assert.equal((await request("profile", { name: "Fixture B" }, [other.cookie])).status, 200);
assert.equal((await (await request("session", undefined, [aCookie])).json()).profile.name, "Fixture A");
assert.equal((await (await request("session", undefined, [other.cookie])).json()).profile.name, "Fixture B");

const fresh = await login(a, [aCookie]);
assert.equal(fresh.profile.name, "Fixture A");
assert.deepEqual(await (await request("session", undefined, [aCookie])).json(), { profile: null });
assert.equal((await request("logout", {}, [fresh.cookie])).status, 200);
assert.equal((await request("profile", { name: "After logout" }, [fresh.cookie])).status, 401);
assert.equal((await (await request("session", undefined, [other.cookie])).json()).profile.wallet, b.publicKey());

const expired = await challenge(a);
db.exec("UPDATE recall_organizer_challenges SET expires=1");
assert.equal((await request("verify", {
  ...payload(a), id: expired.data.id, signature: sign(a, expired.data.message),
}, [expired.cookie])).status, 401);
db.exec("UPDATE recall_organizer_sessions SET expires=1");
assert.deepEqual(await (await request("session", undefined, [other.cookie])).json(), { profile: null });
assert.equal((await request("profile", { name: "After expiry" }, [other.cookie])).status, 401);

const publicOrigin = "https://recall.example";
const secureResponse = await request("challenge", payload(a), [], {
  origin: publicOrigin, headers: { origin: publicOrigin }, env: { ...env, RECALL_PUBLIC_ORIGIN: publicOrigin },
});
assert.equal(secureResponse.status, 200);
assert.match(secureResponse.headers.get("set-cookie"), /; Secure$/);
db.prepare("UPDATE recall_organizer_limits SET attempts=30 WHERE id='challenge:shared'").run();
assert.equal((await request("challenge", payload(a))).status, 429);
console.log("Organizer integration passed: migration, wallet proof and scopes, concurrent replay, cookies, owner isolation, persistence, expiry, logout, and throttling.");
