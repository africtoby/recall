import { Address, Networks, StrKey, xdr } from "@stellar/stellar-sdk/base";
const router = "CBJ5NA4DFCNXQBPTQ7IWG5MDJF2RCLJJQGHFYBGIWLTRPEGOJTWTECEW";
const utf = (s) => new TextEncoder().encode(s);
const b64 = (arr) => btoa(String.fromCharCode(...new Uint8Array(arr)));
const read = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const token = () =>
  b64(random(32)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const hex = (a) =>
  Array.from(new Uint8Array(a), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
const reply = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
function reject(status = 400) {
  throw reply({ error: "Request unavailable" }, status);
}
const email = (value) => {
  if (typeof value !== "string") reject();
  const address = value.trim().toLowerCase();
  if (
    address.length > 80 ||
    !/^[a-z0-9_+.-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(address) ||
    address.includes("..")
  )
    reject();
  return address;
};
export async function handle(request, env) {
  try {
    const action = new URL(request.url).pathname.split("/").at(-1);
    const ready = !!(
      env.DB &&
      env.RECALL_MAIL_SECRET &&
      env.RESEND_API_KEY &&
      env.RECALL_FROM
    );
    if (request.method === "GET" && action === "status")
      return reply({ ready });
    if (
      request.method !== "POST" ||
      request.headers.get("origin") !== env.RECALL_PUBLIC_ORIGIN ||
      request.headers.get("content-type") !== "application/json"
    )
      reject(403);
    if (!ready) reject(503);
    if (Number(request.headers.get("content-length") || 0) > 6000) reject(413);
    const text = await request.text();
    if (text.length > 6000) reject(413);
    const body = JSON.parse(text);
    const now = Math.floor(Date.now() / 1000);
    const stmt = (sql, ...v) => env.DB.prepare(sql).bind(...v);
    const hmac = await crypto.subtle.importKey(
      "raw",
      read(env.RECALL_MAIL_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = async (s) =>
      hex(await crypto.subtle.sign("HMAC", hmac, utf(s)));
    const aes = async () =>
      crypto.subtle.importKey(
        "raw",
        await crypto.subtle.sign("HMAC", hmac, utf("recall-mail-keys-v1")),
        "AES-GCM",
        false,
        ["encrypt", "decrypt"],
      );
    const put = async (k, val, ttl) =>
      stmt(
        "INSERT INTO recall_ephemeral(id,value,expires) VALUES(?,?,?)",
        k,
        val,
        now + ttl,
      ).run();
    const limit = async (id, count, ttl) => {
      const row = await stmt(
        "INSERT INTO recall_ephemeral(id,value,expires,uses) VALUES(?, '', ?,1) ON CONFLICT(id) DO UPDATE SET uses=CASE WHEN expires<=? THEN 1 ELSE uses+1 END, expires=CASE WHEN expires<=? THEN ? ELSE expires END RETURNING uses",
        "limit:" + id,
        now + ttl,
        now,
        now,
        now + ttl,
      ).first();
      if (row.uses > count) reject(429);
    };
    const ip = await mac(
      "ip:" + (request.headers.get("cf-connecting-ip") || "shared"),
    );
    await limit(ip, 90, 300);
    await stmt(
      "DELETE FROM recall_ephemeral WHERE id IN (SELECT id FROM recall_ephemeral WHERE expires<=? LIMIT 100)",
      now,
    ).run();
    const owner = (addr) => mac("email:" + email(addr));
    if (action === "prepare") {
      const list = body.emails;
      if (!Array.isArray(list) || list.length < 1 || list.length > 10) reject();
      await limit("prepare" + ip, 20, 300);
      const rows = await Promise.all(
        list.map(async (address) => {
          const addressKey = await owner(address);
          const pair = await crypto.subtle.generateKey(
            { name: "Ed25519" },
            true,
            ["sign", "verify"],
          );
          const rid =
            "RID-" +
            StrKey.encodeEd25519PublicKey(
              new Uint8Array(
                await crypto.subtle.exportKey("raw", pair.publicKey),
              ),
            );
          const name = "inbox:" + addressKey + ":" + rid;
          const iv = random(12);
          const encrypted = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: utf(name) },
            await aes(),
            await crypto.subtle.exportKey("pkcs8", pair.privateKey),
          );
          return {
            rid,
            stmt: stmt(
              "INSERT INTO recall_ephemeral(id,value,expires) VALUES(?,?,?)",
              name,
              b64(iv) + "." + b64(encrypted),
              now + 36 * 3600,
            ),
          };
        }),
      );
      await env.DB.batch(rows.map((r) => r.stmt));
      return reply({ ids: rows.map((r) => r.rid) });
    }
    if (action === "start") {
      const address = email(body.email),
        who = await owner(address);
      await limit("email" + who, 1, 60);
      await limit("daily" + who, 8, 86400);
      await limit("send" + ip, 10, 900);
      await limit("total", 75, 86400);
      const challenge = token();
      let number;
      do {
        number = crypto.getRandomValues(new Uint32Array(1))[0];
      } while (number >= 4200000000);
      const code = String(number % 100000000).padStart(8, "0");
      const key = "otp:" + who + ":" + challenge;
      await put(key, await mac(key + ":" + code), 600);
      const sent = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.RESEND_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.RECALL_FROM,
          to: [address],
          subject: "Verify your email for Recall",
          text:
            "Your Recall Testnet code is " +
            code +
            ". It expires in 10 minutes. Enter it only at " +
            env.RECALL_PUBLIC_ORIGIN +
            ". Never share it, including with an organizer. Anyone with access to this mailbox can claim its Testnet payouts. If you did not ask for this, ignore this email.",
        }),
      });
      if (!sent.ok) {
        await stmt("DELETE FROM recall_ephemeral WHERE id=?", key).run();
        reject(503);
      }
      return reply({ challenge });
    }
    if (action === "verify") {
      const who = await owner(body.email);
      if (
        !/^[A-Za-z0-9_-]{43}$/.test(body.challenge) ||
        !/^\d{8}$/.test(body.code)
      )
        reject(401);
      const key = "otp:" + who + ":" + body.challenge;
      const digest = await mac(key + ":" + body.code);
      const ok = await stmt(
        "UPDATE recall_ephemeral SET uses=uses+1, expires=CASE WHEN value=? THEN 0 ELSE expires END WHERE id=? AND expires>? AND uses<5 RETURNING expires",
        digest,
        key,
        now,
      ).first();
      if (!ok || ok.expires !== 0) reject(401);
      const session = token();
      await put("verified:" + (await mac(session)), who, 900);
      return reply({ session });
    }
    if (action === "logout" || action === "list" || action === "proof") {
      if (
        typeof body.session !== "string" ||
        !/^[a-zA-Z0-9_-]{43}$/.test(body.session)
      )
        reject(401);
      const result = await stmt(
        "SELECT value FROM recall_ephemeral WHERE id=? AND expires>?",
        "verified:" + (await mac(body.session)),
        now,
      ).first();
      if (!result) reject(401);
      if (action === "logout") {
        await stmt(
          "DELETE FROM recall_ephemeral WHERE id=?",
          "verified:" + (await mac(body.session)),
        ).run();
        return reply({ ok: true });
      }
      const prefix = "inbox:" + result.value + ":";
      if (action === "list") {
        const rows = await stmt(
          "SELECT id FROM recall_ephemeral WHERE id>=? AND id<? AND expires>?",
          prefix,
          prefix + "~",
          now,
        ).all();
        return reply({
          ids: rows.results.map((r) => r.id.slice(prefix.length)),
        });
      }
      const { rid, sponsor, campaign, destination } = body;
      if (
        typeof rid !== "string" ||
        !rid.startsWith("RID-") ||
        !StrKey.isValidEd25519PublicKey(rid.slice(4)) ||
        !StrKey.isValidEd25519PublicKey(sponsor) ||
        !StrKey.isValidEd25519PublicKey(destination) ||
        !/^[a-f0-9]{64}$/.test(campaign)
      )
        reject();
      const name = prefix + rid;
      const row = await stmt(
        "SELECT value FROM recall_ephemeral WHERE id=? AND expires>?",
        name,
        now,
      ).first();
      if (!row) reject(403);
      const [iv, cipher] = row.value.split(".");
      const raw = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: read(iv), additionalData: utf(name) },
        await aes(),
        read(cipher),
      );
      const signer = await crypto.subtle.importKey(
        "pkcs8",
        raw,
        "Ed25519",
        false,
        ["sign"],
      );
      const address = (s) => new Address(s).toScVal(),
        bytes = (b) => xdr.ScVal.scvBytes(b);
      const msg = xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("RecallV1"),
        bytes(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", utf(Networks.TESTNET)),
          ),
        ),
        address(router),
        address(sponsor),
        bytes(Uint8Array.from(campaign.match(/../g), (v) => parseInt(v, 16))),
        bytes(StrKey.decodeEd25519PublicKey(rid.slice(4))),
        address(destination),
      ]);
      return reply({
        proof: b64(await crypto.subtle.sign("Ed25519", signer, msg.toXdr())),
      });
    }
    reject(404);
  } catch (error) {
    if (error instanceof Response) return error;
    return reply({ error: "Temporarily unavailable" }, 503);
  }
}
