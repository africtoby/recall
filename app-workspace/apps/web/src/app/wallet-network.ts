import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import * as wallet from "@stellar/varial-sdk";

export const contractId =
  "CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5";
const contract = new Contract(contractId);
const wasm = "e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0";
const network = Networks.TESTNET;
const server = new rpc.Server("https://soroban-testnet.stellar.org", {
  timeout: 15000,
});
const symbol = (v: string) => xdr.ScVal.scvSymbol(v);
const addr = (v: string) => new Address(v).toScVal();
const bytes = (v: string) => xdr.ScVal.scvBytes(Buffer.from(v, "hex"));
const field = (k: string, v: xdr.ScVal) =>
  new xdr.ScMapEntry({ key: symbol(k), val: v });
const randomId = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
export type Payment = { recipient: string; amount: bigint };
export type Entry = Payment & { id: string; paid: boolean };
export type Campaign = {
  sponsor: string;
  id: string;
  rows: Entry[];
  funded: bigint;
  paid: bigint;
  remaining: bigint;
  returned: bigint;
  deadline: number;
  now: number;
};
export type Action =
  | { kind: "create"; payments: Payment[] }
  | { kind: "claim"; allocation: string; code: string; inbox?: Inbox }
  | { kind: "return"; code: string };
export type Report = { hash: string; code: string; action: Action["kind"]; validUntil?: number };
export function checkPayments(rows: Payment[]) {
  if (rows.length < 1 || rows.length > 10)
    throw Error("Select 1–10 eligible rows for Stellar Testnet.");
  for (const [i, r] of rows.entries()) {
    if (
      isInbox(r.recipient) &&
      rows.slice(0, i).some((x) => x.recipient === r.recipient)
    )
      throw Error(
        "Combine multiple payments to the same Recall ID into one row per payout.",
      );
    if (
      !isEmail(r.recipient) &&
      !isInbox(r.recipient) &&
      !StrKey.isValidEd25519PublicKey(r.recipient)
    )
      throw Error(
        "Eligible row " +
          (i + 1) +
          " needs a booking email, G… address or public Recall ID.",
      );
    if (r.amount <= 0n) throw Error("Amounts must be positive.");
  }
  if (rows.reduce((n, r) => n + r.amount, 0n) > 9223372036854775807n)
    throw Error("The total exceeds the native asset limit.");
}
export function decodeCode(code: string) {
  const [sponsor, id] = code.split(".");
  if (
    !/^G[A-Z2-7]{55}\.[a-f0-9]{64}$/.test(code) ||
    !StrKey.isValidEd25519PublicKey(sponsor)
  )
    throw Error("Enter the complete Recall Testnet payout code or link.");
  return { sponsor, id };
}
export async function connect() {
  if (!(await wallet.isConnected()).isConnected)
    throw Error(
      "Open Recall in a browser with the Varial wallet extension installed and unlocked.",
    );
  const result = await wallet.requestAccess();
  if (result.error || !StrKey.isValidEd25519PublicKey(result.address))
    throw Error("Wallet access was declined or unavailable.");
  await verifyWallet(result.address);
  return result.address;
}
async function verifyWallet(expected: string) {
  const [net, account] = await Promise.all([
    wallet.getNetwork(),
    wallet.getAddress(),
  ]);
  if (net.error || net.networkPassphrase !== network)
    throw Error("Switch the wallet to Stellar Testnet and reconnect.");
  if (account.error || account.address !== expected)
    throw Error("The wallet account changed. Reconnect before signing.");
}
export const organizerNetwork = network;

// Varial exposes a read API for the active address and network.
export async function organizerWalletChanged(expected: string) {
  if (!(await wallet.isConnected()).isConnected) return false;
  const [account, currentNetwork] = await Promise.all([wallet.getAddress(), wallet.getNetwork()]);
  return (!account.error && !!account.address && account.address !== expected) ||
    (!currentNetwork.error && !!currentNetwork.networkPassphrase && currentNetwork.networkPassphrase !== network);
}

export async function signOrganizerMessage(account: string, message: string) {
  await verifyWallet(account);
  const result = await wallet.signMessage(message, {
    address: account,
    networkPassphrase: network,
  });
  if (result.error || !result.signedMessage || result.signerAddress !== account)
    throw Error("Varial did not sign with the requested Testnet wallet.");
  await verifyWallet(account);
  return typeof result.signedMessage === "string"
    ? result.signedMessage
    : Buffer.from(result.signedMessage).toString("base64");
}

async function verifyContract() {
  const [net, entry, ledger] = await Promise.all([
    server.getNetwork(),
    server.getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance()),
    server.getLatestLedger(),
  ]);
  if (net.passphrase !== network || entry.val.type !== "contractData")
    throw Error("Testnet deployment unavailable.");
  const val = entry.val.contractData.val;
  if (val.type !== "scvContractInstance")
    throw Error("Cannot verify the Recall deployment.");
  const executable = val.value.executable;
  const asset = val.value.storage?.find(
    (item) =>
      item.key.toXdr("base64") ===
      xdr.ScVal.scvVec([symbol("Asset")]).toXdr("base64"),
  );
  if (
    executable.type !== "contractExecutableWasm" ||
    Buffer.from(executable.value.value).toString("hex") !== wasm ||
    !asset ||
    scValToNative(asset.val) !== Asset.native().contractId(network)
  )
    throw Error("Contract version or asset mismatch. Signing disabled.");
  return Number(ledger.closeTime);
}
export async function readCampaign(
  code: string,
  snapshot?: number,
): Promise<Campaign> {
  const { sponsor, id } = decodeCode(code);
  const now = snapshot ?? (await verifyContract());
  const key = xdr.ScVal.scvVec([symbol("Campaign"), addr(sponsor), bytes(id)]);
  const entry = await server.getContractData(contract, key).catch(() => {
    throw Error(
      "Payout unavailable. Check the code or refresh once the funding transaction confirms.",
    );
  });
  if (entry.val.type !== "contractData") throw Error("Campaign not found.");
  const stored = entry.val.contractData.val;
  if (stored.type !== "scvMap") throw Error("Unexpected payout record.");
  const allocations = stored.map?.find(
    (e) => scValToNative(e.key) === "allocations",
  )?.val;
  if (allocations?.type !== "scvMap" || !allocations.map)
    throw Error("Allocation data unavailable.");
  const rows: Entry[] = allocations.map.map((e) => {
    const row = scValToNative(e.val);
    return {
      id: Buffer.from(scValToNative(e.key)).toString("hex"),
      recipient:
        row.recipient === routerId
          ? publicId(scValToNative(e.key))
          : row.recipient,
      amount: row.amount,
      paid: row.paid,
    };
  });
  const { funded, remaining, paid, returned, expires_at } =
    scValToNative(stored);
  if (
    rows.reduce((n, r) => n + r.amount, 0n) !== funded ||
    rows.reduce((n, r) => n + (r.paid ? r.amount : 0n), 0n) !== paid ||
    paid + remaining + returned !== funded
  )
    throw Error("Ledger totals do not match. Refresh before continuing.");
  return {
    sponsor,
    id,
    rows,
    funded,
    paid,
    remaining,
    returned,
    deadline: Number(expires_at),
    now,
  };
}

export async function submit(
  account: string,
  action: Action,
  status: (s: string) => void,
  pending: (r: Report) => void,
  returnApproval?: { amount: bigint; signal: AbortSignal; beforeSend: (report: Report) => Promise<void> },
) {
  status("Checking Testnet and wallet…");
  await verifyWallet(account);
  if (action.kind === "create") {
    checkPayments(action.payments);
    const emails = action.payments.map((p) => p.recipient).filter(isEmail);
    if (emails.length) {
      status("Preparing private email allocations…");
      const { ids } = await mailApi<{ ids: string[] }>("prepare", { emails });
      if (ids.length !== emails.length || !ids.every(isInbox))
        throw Error("Email allocation failed.");
      let idx = 0;
      action = {
        kind: "create",
        payments: action.payments.map((p) =>
          isEmail(p.recipient) ? { ...p, recipient: ids[idx++] } : p,
        ),
      };
      checkPayments(action.payments);
    }
    if (action.payments.some((p) => isInbox(p.recipient))) await verifyRouter();
  }
  const code =
    action.kind === "create" ? account + "." + randomId() : action.code;
  const { sponsor, id } = decodeCode(code);
  const existing = action.kind === "create" ? null : await readCampaign(code);
  const now = existing?.now ?? (await verifyContract());
  const deadline = existing?.deadline ?? now + 86400;
  const args = [addr(sponsor), bytes(id)];
  if (action.kind === "claim") {
    const row = existing?.rows.find((r) => r.id === action.allocation);
    if (
      !row ||
      row.recipient !== (action.inbox?.id ?? account) ||
      row.paid ||
      now >= deadline
    )
      throw Error(
        "This allocation is unavailable, paid or expired. Refresh the ledger.",
      );
  }
  if (
    action.kind === "return" &&
    (sponsor !== account || now < deadline || !existing?.remaining)
  )
    throw Error("Only the organizer can return unclaimed funds after expiry.");
  if (returnApproval && existing?.remaining !== returnApproval.amount)
    throw Error("The return amount changed. Refresh the ledger and review it again.");
  const op =
    action.kind === "create"
      ? contract.call(
          "create",
          ...args,
          nativeToScVal(deadline, { type: "u64" }),
          xdr.ScVal.scvVec(
            action.payments.map((r) =>
              xdr.ScVal.scvMap([
                field("amount", nativeToScVal(r.amount, { type: "i128" })),
                field(
                  "id",
                  bytes(isInbox(r.recipient) ? keyId(r.recipient) : randomId()),
                ),
                field(
                  "recipient",
                  addr(isInbox(r.recipient) ? routerId : r.recipient),
                ),
              ]),
            ),
          ),
        )
      : action.kind === "claim"
        ? action.inbox
          ? await redeem(account, sponsor, id, action.allocation, action.inbox)
          : contract.call("claim", ...args, bytes(action.allocation))
        : contract.call("close_expired", ...args);
  const entry = await server.getAccountEntry(account).catch(() => {
    throw Error(
      "Testnet account unavailable. Check the network and fund your test wallet for fees.",
    );
  });
  const tx = new TransactionBuilder(
    new Account(account, entry.seqNum.toString()),
    { fee: BASE_FEE, networkPassphrase: network },
  )
    .addOperation(op)
    .setTimebounds(
      now,
      action.kind === "claim" ? Math.min(now + 120, deadline - 1) : now + 120,
    )
    .build();
  status("Simulating the contract call…");
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || rpc.Api.isSimulationRestore(sim))
    throw Error(
      "Simulation failed. Check the wallet balance, deadline and allocation status.",
    );
  const prepared = rpc.assembleTransaction(tx, sim).build();
  if (BigInt(prepared.fee) > 30000000n)
    throw Error("Testnet fee exceeds the 3 XLM safety cap.");
  await verifyWallet(account);
  returnApproval?.signal.throwIfAborted();
  status("Review the transaction in your wallet…");
  const result = await wallet.signTransaction(prepared.toXDR(), {
    address: account,
    networkPassphrase: network,
  });
  if (result.error || !result.signedTxXdr || result.signerAddress !== account)
    throw Error("The wallet did not sign with the requested account.");
  const signed = TransactionBuilder.fromXDR(result.signedTxXdr, network);
  const hash = Buffer.from(prepared.hash()).toString("hex");
  if (
    Buffer.from(signed.hash()).toString("hex") !== hash ||
    !signed.signatures.length
  )
    throw Error("Wallet response did not match the reviewed transaction.");
  const report = { hash, code, action: action.kind, ...(returnApproval && { validUntil: now + 120 }) };
  if (returnApproval) {
    await verifyWallet(account);
    await returnApproval.beforeSend(report);
    returnApproval.signal.throwIfAborted();
  }
  status("Waiting for Stellar confirmation…");
  const sent = await server.sendTransaction(signed).catch((err) => {
    pending(report);
    throw err;
  });
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
    throw Error(
      "Testnet did not accept this submission. Check the transaction before trying again.",
    );
  pending(report);
  return report;
}
export async function confirm(hash: string) {
  for (let i = 0; i < 14; i++) {
    const tx = await server.getTransaction(hash);
    if (tx.status === "SUCCESS") return "confirmed";
    if (tx.status === "FAILED") return "failed";
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }
  return "pending";
}

export async function confirmReturn(report: Report) {
  const tx = await server.getTransaction(report.hash);
  if (tx.status === "SUCCESS") return "confirmed";
  if (tx.status === "FAILED") return "failed";
  const ledger = await server.getLatestLedger();
  if (!report.validUntil || Number(ledger.closeTime) <= report.validUntil) return "pending";
  const latest = await server.getTransaction(report.hash);
  return latest.status === "SUCCESS" ? "confirmed" : latest.status === "FAILED" ? "failed" : "expired";
}

// The pass is a separate, disposable Web Crypto signing credential. It never
// leaves the device. Only a public verification ID appears on the ledger.
export const routerId =
  "CBJ5NA4DFCNXQBPTQ7IWG5MDJF2RCLJJQGHFYBGIWLTRPEGOJTWTECEW";
const router = new Contract(routerId);
const routerHash =
  "1814ff74af1ddcc4ec21b2e791c2fc42fb7e52d38f56086985edfd6e29e07368";
const publicId = (bytes: Uint8Array) =>
  "RID-" + StrKey.encodeEd25519PublicKey(bytes);
const keyId = (rid: string) =>
  Buffer.from(StrKey.decodeEd25519PublicKey(rid.slice(4))).toString("hex");
export const isInbox = (s: string) =>
  s.startsWith("RID-") && StrKey.isValidEd25519PublicKey(s.slice(4));
export type Inbox =
  | { id: string; signer: CryptoKey; session?: never }
  | { id: string; session: string; signer?: never };
export const isEmail = (v: string) =>
  v.length <= 80 &&
  !v.includes("..") &&
  /^[a-z0-9_+.-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(v);
export async function mailApi<T>(action: string, body?: object): Promise<T> {
  const resp = await fetch(
    "/api/mail/" + action,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
        }
      : { cache: "no-store" },
  );
  if (!resp.ok)
    throw Error(
      resp.status === 429
        ? "Email requests are limited. Wait a minute and try again."
        : resp.status === 401
          ? "Email code or session expired or incorrect. Request a new code if needed."
          : "Email verification is unavailable. No funds have moved.",
    );
  return resp.json();
}
export async function newPass() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pass =
    "PASS-" +
    Buffer.from(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey),
    ).toString("base64");
  return {
    pass,
    id: publicId(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
  };
}
export async function unlock(pass: string): Promise<Inbox> {
  if (!/^PASS-[a-zA-Z0-9+/]{64}$/.test(pass.trim()))
    throw Error("Invalid Recall pass");
  const raw = new Uint8Array(Buffer.from(pass.trim().slice(5), "base64"));
  const key = await crypto.subtle.importKey("pkcs8", raw, "Ed25519", true, [
    "sign",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", key);
  if (!jwk.x) throw Error("Unsupported pass");
  const signer = await crypto.subtle.importKey("pkcs8", raw, "Ed25519", false, [
    "sign",
  ]);
  return {
    id: publicId(
      Buffer.from(jwk.x.replace(/-/g, "+").replace(/_/g, "/"), "base64"),
    ),
    signer,
  };
}
async function verifyRouter() {
  const entry = await server.getContractData(
    router,
    xdr.ScVal.scvLedgerKeyContractInstance(),
  );
  if (entry.val.type !== "contractData") throw Error("Contract unavailable.");
  const val = entry.val.contractData.val;
  if (
    val.type !== "scvContractInstance" ||
    val.value.executable.type !== "contractExecutableWasm" ||
    Buffer.from(val.value.executable.value.value).toString("hex") !== routerHash
  )
    throw Error("Contract mismatch. Signing disabled.");
}
async function redeem(
  account: string,
  sponsor: string,
  id: string,
  allocation: string,
  inbox: Inbox,
) {
  await verifyRouter();
  const networkId = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(network),
  );
  const msg = xdr.ScVal.scvVec([
    symbol("RecallV1"),
    xdr.ScVal.scvBytes(new Uint8Array(networkId)),
    addr(routerId),
    addr(sponsor),
    bytes(id),
    bytes(allocation),
    addr(account),
  ]);
  const proof =
    inbox.session !== undefined
      ? Buffer.from(
          (
            await mailApi<{ proof: string }>("proof", {
              session: inbox.session,
              rid: inbox.id,
              campaign: id,
              sponsor,
              destination: account,
            })
          ).proof,
          "base64",
        )
      : await crypto.subtle.sign(
          "Ed25519",
          inbox.signer,
          new Uint8Array(msg.toXdr()),
        );
  return router.call(
    "redeem",
    addr(sponsor),
    bytes(id),
    bytes(allocation),
    addr(account),
    xdr.ScVal.scvBytes(new Uint8Array(proof)),
  );
}
export type Hit = { code: string; campaign: Campaign; rows: Entry[] };
export async function discover(identity: string | string[]): Promise<Hit[]> {
  const identities = new Set(Array.isArray(identity) ? identity : [identity]);
  if (!identities.size) return [];
  if ([...identities].some((i) => !isInbox(i) && !validWallet(i)))
    throw Error("Enter a valid public Stellar address.");
  const [now, h] = await Promise.all([verifyContract(), server.getHealth()]);
  if (
    !h.oldestLedger ||
    !("oldestLedgerCloseTime" in h) ||
    !(Number(h.oldestLedgerCloseTime) <= now - 86400)
  )
    throw Error("Incomplete Testnet history");
  const codes = new Set<string>();
  // Ledger close times strictly increase in seconds. A 24-hour campaign
  // cannot span more than 86,400 ledgers. Keep ranges under the RPC page cap.
  const last = h.latestLedger;
  async function scan(startLedger: number, endLedger: number): Promise<void> {
    const page = await server.getEvents({
      startLedger,
      endLedger,
      limit: 500,
      filters: [
        {
          type: "contract",
          contractIds: [contractId],
          topics: [[symbol("campaign_created").toXdr("base64"), "*", "*"]],
        },
      ],
    });
    if (page.events.length >= 500) {
      if (endLedger - startLedger <= 1) throw Error("Too many results");
      const mid = Math.floor((startLedger + endLedger) / 2);
      await scan(startLedger, mid);
      await scan(mid, endLedger);
      return;
    }
    for (const e of page.events) {
      const data = scValToNative(e.value);
      if (Number(data[1]) <= now) continue;
      codes.add(
        scValToNative(e.topic[1]) +
          "." +
          Buffer.from(scValToNative(e.topic[2])).toString("hex"),
      );
    }
  }
  const start = Math.max(h.oldestLedger, last - 86402);
  for (let i = start; i <= last; i += 27000) {
    await Promise.all(
      [i, i + 9000, i + 18000]
        .filter((j) => j <= last)
        .map((j) => scan(j, Math.min(last + 1, j + 9000))),
    );
  }
  const result: Hit[] = [];
  const list = Array.from(codes);
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(
      list.slice(i, i + 4).map(async (code) => {
        const campaign = await readCampaign(code, now);
        const rows = campaign.rows.filter(
          (r) => !r.paid && identities.has(r.recipient),
        );
        if (rows.length && campaign.remaining > 0n && campaign.deadline > now) {
          for (const id of new Set(rows.map((r) => r.recipient)))
            result.push({
              campaign,
              rows: rows.filter((r) => r.recipient === id),
              code,
            });
        }
      }),
    );
  }
  return result.sort((a, b) => a.campaign.deadline - b.campaign.deadline);
}

export const validWallet = (s: string) => StrKey.isValidEd25519PublicKey(s);
