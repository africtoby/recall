// Private local test only. Runs the built Worker with SQLite and captures delivery in memory.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
const db = new DatabaseSync(":memory:");
db.exec(readFileSync("mail/0000_mail.sql", "utf8"));
db.prepare("INSERT INTO recall_ephemeral (id, value, expires) VALUES (?, ?, ?)")
  .run("organizer-upgrade-fixture", "preserved", 1);
db.exec(readFileSync("../build/recall-public/drizzle/0001_organizer.sql", "utf8"));
db.exec(readFileSync("../build/recall-public/drizzle/0002_campaign_reconciliation.sql", "utf8"));
const DB = {
  prepare(q) {
    return {
      bind(...args) {
        const stmt = db.prepare(q);
        return {
          run: () => stmt.run(...args),
          first: () => stmt.get(...args),
          all: () => ({ results: stmt.all(...args) }),
        };
      },
    };
  },
  batch(statements) {
    db.exec("BEGIN");
    try {
      const results = statements.map((s) => s.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};
const origin = "http://127.0.0.1:3485";
const env = {
  DB,
  RECALL_MAIL_SECRET: randomBytes(32).toString("base64"),
  RECALL_PUBLIC_ORIGIN: origin,
  RESEND_API_KEY: "fake",
  RECALL_FROM: "test@example.invalid",
};
const inbox = new Map();

globalThis.fetch = async (url, opts) => {
  if (url !== "https://api.resend.com/emails")
    throw Error("unexpected transport");
  const mail = JSON.parse(opts.body);
  if (!mail.to[0].endsWith("@example.invalid"))
    throw Error("Use fictional inboxes only");
  inbox.set(mail.to[0], mail.text.match(/\d{8}/)[0]);
  return Response.json({ id: crypto.randomUUID() });
};
const source = readFileSync(
  "../build/recall-public/dist/server/index.js",
  "utf8",
).replace(
  /import\{env as (\w+)\}from"cloudflare:workers";/,
  "const $1=undefined;",
);
if (source.includes("cloudflare:workers")) throw Error("Missing test binding");
const worker = (
  await import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  ).catch((e) => {
    throw Error(e.message.slice(0, 90));
  })
).default;
export async function api(route, data) {
  const q = new Request(origin + "/api/mail/" + route, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const r = await worker.fetch(q, env);
  return [r.status, await r.json()];
}
export { origin, inbox, db, env, worker };
export function serveFixture(extra) {
  createServer(async (req, res) => {
    try {
      if (
        req.url === "/test-only/mail" &&
        req.headers["x-fixture"] === "otp" &&
        req.headers.host === "127.0.0.1:3485" &&
        !req.headers.origin
      ) {
        res.end(inbox.get("trip@example.invalid"));
        return;
      }
      if (await extra?.(req, res)) return;
      const data = [];
      for await (const chunk of req) data.push(chunk);
      const response = await worker.fetch(
        new Request(origin + req.url, {
          method: req.method,
          headers: req.headers,
          body: req.method === "POST" ? Buffer.concat(data) : undefined,
        }),
        env,
      );
      const headers = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers["set-cookie"] = cookies;
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e.message.slice(0, 95));
      res.writeHead(500);
      res.end();
    }
  }).listen(3485, "127.0.0.1", () => console.log("Test-only Worker ready"));
}
if (process.argv.includes("--serve")) serveFixture();
