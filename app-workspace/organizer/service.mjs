import { Keypair, Networks, StrKey } from "@stellar/stellar-sdk/base";

import { campaignRoute } from "./campaigns.mjs";

const prefix = "/api/organizer/";
const campaignReads = ["campaigns", "campaign"];
const campaignWrites = ["attach-campaign", "refresh-campaign"];
const sessionCookie = "recall_organizer";
const challengeCookie = "recall_organizer_challenge";
const challengeLifetime = 180;
const sessionLifetime = 8 * 3600;
const utf = (s) => new TextEncoder().encode(s);
const hex = (bytes) => Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (token) => hex(await crypto.subtle.digest("SHA-256", utf(token)));
const tokenPattern = /^[0-9a-f]{64}$/;

function reply(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function cookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === name && tokenPattern.test(value ?? "")) return value;
  }
  return null;
}

function setCookie(response, url, name, value, seconds) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  response.headers.append("Set-Cookie", name + "=" + value + "; Path=" + prefix + "; HttpOnly; SameSite=Strict; Max-Age=" + seconds + secure);
}

function challengeMessage(id, { wallet, origin, expires }) {
  return [
    "Recall organizer sign-in",
    "Purpose: verify control of a wallet for an organizer session",
    "Origin: " + origin,
    "Network: " + Networks.TESTNET,
    "Wallet: " + wallet,
    "Expires: " + new Date(expires * 1000).toISOString(),
    "Challenge: " + id,
  ].join("\n");
}

async function json(request) {
  if (!request.body) throw reply({ error: "Expected a JSON object." }, 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 2048) {
      await reader.cancel().catch(() => {});
      throw reply({ error: "Request is too large." }, 413);
    }
    try {
      text += decoder.decode(value, { stream: true });
    } catch {
      throw reply({ error: "Expected UTF-8 JSON." }, 400);
    }
  }
  try {
    const body = JSON.parse(text + decoder.decode());
    if (!body || Array.isArray(body) || typeof body !== "object") throw Error();
    return body;
  } catch {
    throw reply({ error: "Expected a JSON object." }, 400);
  }
}

async function rateKey(request, env) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip || !env.RECALL_MAIL_SECRET) return "shared";
  const key = await crypto.subtle.importKey(
    "raw", Uint8Array.from(atob(env.RECALL_MAIL_SECRET), (c) => c.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, utf("recall-organizer-rate:" + ip)));
}

const profile = ({ wallet, name, expires }) => ({ wallet, name, expires });

export async function handleOrganizer(request, env) {
  try {
    const url = new URL(request.url);
    const route = url.pathname.slice(prefix.length);
    const origin = request.headers.get("origin");
    const byFetchSite = request.headers.get("sec-fetch-site");
    const post = request.method === "POST";
    const local = url.protocol === "http:" && url.hostname === "127.0.0.1";
    if (!env.DB || !env.RECALL_PUBLIC_ORIGIN) return reply({ error: "Organizer accounts are unavailable." }, 503);
    if (url.origin !== env.RECALL_PUBLIC_ORIGIN || (url.protocol !== "https:" && !local) ||
        (origin !== null && origin !== url.origin) ||
        (byFetchSite && !["same-origin", "none"].includes(byFetchSite))) {
      return reply({ error: "Open Recall directly to manage your organizer account." }, 403);
    }
    if (post && (origin !== url.origin || request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")) {
      return reply({ error: "Expected a same-origin JSON request." }, 403);
    }
    if (!(post ? ["challenge", "verify", "profile", "logout", ...campaignWrites].includes(route) : request.method === "GET" && ["session", ...campaignReads].includes(route))) {
      return reply({ error: "Organizer endpoint unavailable." }, 404);
    }

    const now = Math.floor(Date.now() / 1000);
    const stmt = (sql, ...values) => env.DB.prepare(sql).bind(...values);
    const session = cookie(request, sessionCookie);
    const sessionId = session ? await digest(session) : "";
    const current = () => stmt(
      "SELECT o.wallet, o.name, s.expires FROM recall_organizer_sessions s JOIN recall_organizers o ON o.wallet=s.wallet WHERE s.digest=? AND s.expires>?",
      sessionId, Math.floor(Date.now() / 1000),
    ).first();
    if (campaignReads.includes(route)) return await campaignRoute({ route, url, stmt, current, sessionId, reply });
    if (!post) {
      const row = await current();
      return reply({ profile: row ? profile(row) : null });
    }

    const rate = await stmt(
      `INSERT INTO recall_organizer_limits (id, expires, attempts) VALUES (?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
         expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
       RETURNING attempts`,
      route + ":" + await rateKey(request, env), now + 60, now, now,
    ).first();
    if (rate.attempts > 30) {
      const response = reply({ error: "Too many requests. Try again in a minute." }, 429);
      response.headers.set("Retry-After", "60");
      return response;
    }
    const body = await json(request);
    if (campaignWrites.includes(route)) return await campaignRoute({ route, body, url, stmt, current, sessionId, reply });

    if (route === "challenge") {
      if (typeof body.wallet !== "string" || !StrKey.isValidEd25519PublicKey(body.wallet) || body.network !== Networks.TESTNET) {
        return reply({ error: "Connect a Stellar Testnet wallet." }, 400);
      }
      const id = random();
      const browserToken = random();
      const expires = now + challengeLifetime;
      const record = { wallet: body.wallet, origin: url.origin, expires };
      await env.DB.batch([
        stmt("DELETE FROM recall_organizer_challenges WHERE id IN (SELECT id FROM recall_organizer_challenges WHERE expires<=? LIMIT 100)", now),
        stmt("DELETE FROM recall_organizer_sessions WHERE digest IN (SELECT digest FROM recall_organizer_sessions WHERE expires<=? LIMIT 100)", now),
        stmt("DELETE FROM recall_organizer_limits WHERE id IN (SELECT id FROM recall_organizer_limits WHERE expires<=? LIMIT 100)", now),
        stmt("INSERT INTO recall_organizer_challenges (id, wallet, origin, expires) VALUES (?, ?, ?, ?)", await digest(id + browserToken), record.wallet, record.origin, expires),
      ]);
      const response = reply({ id, message: challengeMessage(id, record), expires });
      setCookie(response, url, challengeCookie, browserToken, challengeLifetime);
      return response;
    }

    if (route === "verify") {
      const denied = () => reply({ error: "Signature or challenge is invalid or expired. Start sign-in again." }, 401);
      const browserToken = cookie(request, challengeCookie);
      if (!browserToken || typeof body.id !== "string" || !tokenPattern.test(body.id) ||
          body.network !== Networks.TESTNET || typeof body.signature !== "string" ||
          !/^[A-Za-z0-9+/]{86}==$/.test(body.signature)) return denied();
      const id = await digest(body.id + browserToken);
      const record = await stmt("SELECT wallet, origin, expires FROM recall_organizer_challenges WHERE id=? AND expires>?", id, now).first();
      if (!record || record.wallet !== body.wallet || record.origin !== url.origin) return denied();
      const signature = Uint8Array.from(atob(body.signature), (c) => c.charCodeAt(0));
      if (!Keypair.fromPublicKey(record.wallet).verifyMessage(challengeMessage(body.id, record), signature)) return denied();
      const checkedAt = Math.floor(Date.now() / 1000);
      const consumed = await stmt("DELETE FROM recall_organizer_challenges WHERE id=? AND expires>? RETURNING id", id, checkedAt).first();
      if (!consumed) return denied();
      const sessionToken = random();
      const expires = checkedAt + sessionLifetime;
      await env.DB.batch([
        stmt("INSERT INTO recall_organizers (wallet, created_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO NOTHING", record.wallet, checkedAt, checkedAt),
        stmt("DELETE FROM recall_organizer_sessions WHERE digest=?", sessionId),
        stmt("INSERT INTO recall_organizer_sessions (digest, wallet, expires) VALUES (?, ?, ?)", await digest(sessionToken), record.wallet, expires),
      ]);
      const row = await stmt("SELECT name FROM recall_organizers WHERE wallet=?", record.wallet).first();
      const response = reply({ profile: profile({ wallet: record.wallet, name: row.name, expires }) });
      setCookie(response, url, challengeCookie, "", 0);
      setCookie(response, url, sessionCookie, sessionToken, sessionLifetime);
      return response;
    }

    if (route === "logout") {
      if (session) await stmt("DELETE FROM recall_organizer_sessions WHERE digest=?", sessionId).run();
      const response = reply({ profile: null });
      setCookie(response, url, sessionCookie, "", 0);
      setCookie(response, url, challengeCookie, "", 0);
      return response;
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (Object.hasOwn(body, "wallet") || !name || Array.from(name).length > 80 || /[\p{Cc}\p{Cf}]/u.test(name)) {
      return reply({ error: "Enter an organization name of 1–80 characters." }, 400);
    }
    const row = await stmt(
      `UPDATE recall_organizers SET name=?, updated_at=?
       WHERE wallet=(SELECT wallet FROM recall_organizer_sessions WHERE digest=? AND expires>?)
       RETURNING wallet, name, (SELECT expires FROM recall_organizer_sessions WHERE digest=?) AS expires`,
      name, now, sessionId, now, sessionId,
    ).first();
    return row ? reply({ profile: profile(row) }) : reply({ error: "Your organizer session expired. Sign in again." }, 401);
  } catch (error) {
    return error instanceof Response ? error : reply({ error: "Organizer accounts are temporarily unavailable." }, 503);
  }
}
