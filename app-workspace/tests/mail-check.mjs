import assert from "node:assert/strict";
import { api, db, inbox, env } from "./mail-local.mjs";
const email = "test+ax@example.invalid";
const [created, { ids }] = await api("prepare", {
  emails: [email, email, "other@example.invalid"],
});
assert.equal(created, 200);
assert.equal(new Set(ids).size, 3);
const [sent, { challenge }] = await api("start", { email });
assert.equal(sent, 200);
assert.equal((await api("start", { email }))[0], 429);
const code = inbox.get(email);
assert(code);
const check = (input) => api("verify", { email, challenge, code: input });
assert.equal(
  (await check(code === "00000000" ? "00000001" : "00000000"))[0],
  401,
);
const responses = await Promise.all([check(code), check(code)]);
assert.deepEqual(responses.map((r) => r[0]).sort(), [200, 401]);
const { session } = responses.find((r) => r[0] === 200)[1];
const [, list] = await api("list", { session });
assert.deepEqual(list.ids.sort(), ids.slice(0, 2).sort());
assert.equal((await api("list", { session: "a".repeat(43) }))[0], 401);
assert.equal(
  (
    await api("proof", {
      session,
      rid: ids[2],
      sponsor: ids[0].slice(4),
      destination: ids[1].slice(4),
      campaign: "0".repeat(64),
    })
  )[0],
  403,
);
assert(
  !JSON.stringify(db.prepare("SELECT * FROM recall_ephemeral").all()).includes(
    email,
  ),
);
db.exec("UPDATE recall_ephemeral SET expires=1");
assert.equal((await api("list", { session }))[0], 401);
const challenge2 = (await api("start", { email }))[1].challenge;
const correct = inbox.get(email);
for (let i = 0; i < 5; i++)
  await api("verify", {
    email,
    challenge: challenge2,
    code: correct === "11111111" ? "22222222" : "11111111",
  });
assert.equal(
  (await api("verify", { email, challenge: challenge2, code: correct }))[0],
  401,
);
db.exec("UPDATE recall_ephemeral SET expires=1");
const challenge3 = (await api("start", { email }))[1].challenge;
db.exec("UPDATE recall_ephemeral SET expires=1");
assert.equal(
  (
    await api("verify", {
      email,
      challenge: challenge3,
      code: inbox.get(email),
    })
  )[0],
  401,
);
delete env.RESEND_API_KEY;
assert.equal((await api("prepare", { emails: [email] }))[0], 503);
console.log(
  "PASS: per-row IDs, address isolation, rate limit, wrong/expired/consumed codes, concurrent replay, attempt cap, expired session, no plaintext email, missing sender lockout.",
);
