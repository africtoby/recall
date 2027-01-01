import assert from "node:assert/strict";
import {
  Account, Address, Asset, Contract, Keypair, Networks, SorobanDataBuilder, TransactionBuilder, nativeToScVal, scValToNative, xdr,
} from "@stellar/stellar-sdk/base";
import { db, env, origin, worker, serveFixture } from "./mail-local.mjs";

const sponsor = Keypair.random();
const stranger = Keypair.random();
const contract = new Contract("CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5");
const address = (value) => new Address(value).toScVal();
const bytes = (id) => xdr.ScVal.scvBytes(Buffer.from(id, "hex"));
const number = (value) => nativeToScVal(BigInt(value), { type: "i128" });
const entry = (key, val) => new xdr.ScMapEntry({ key, val });
const symbol = (name) => xdr.ScVal.scvSymbol(name);
const map = (fields) => xdr.ScVal.scvMap(Object.entries(fields).map(([key, val]) => entry(symbol(key), val)));
const id = (value) => value.toString(16).padStart(64, "0");
const network = Networks.TESTNET;
const networkSlug = "testnet";
const makeCode = (key, value) => key.publicKey() + "." + id(value);
const stored = new Map();
const transactions = new Map();
let ledgerTime = Math.floor(Date.now() / 1000) - 5;
let sequence = 101;
let passphrase = network;
let wasm = "e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0";
let offline = false;
let source = "192.0.2.1";
let returnSubmission;
let returnReads = 0;
const fixtureMail = globalThis.fetch;

function ledgerEntry(key, val) {
  const fields = {
    contract: new Address(contract.contractId()).toScAddress(),
    key,
    durability: xdr.ContractDataDurability.persistent,
  };
  const encoded = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData(fields)).toXdr("base64");
  const data = new xdr.ContractDataEntry({ ...fields, ext: xdr.ExtensionPoint.v0(), val });
  return { key: encoded, xdr: xdr.LedgerEntryData.contractData(data).toXdr("base64") };
}

function campaign(key, index, { claimed = 0, returned = 0n, deadline = ledgerTime + 1000, invalid = false } = {}) {
  const total = 9007199254740993n;
  const amounts = [total - 20n, 20n];
  const paid = amounts.slice(0, claimed).reduce((sum, amount) => sum + amount, 0n);
  const allocation = xdr.ScVal.scvMap(amounts.map((amount, i) => entry(bytes(id(i)), map({
    amount: number(amount),
    paid: xdr.ScVal.scvBool(i < claimed),
    recipient: address(stranger.publicKey()),
  }))));
  const ledgerKey = xdr.ScVal.scvVec([symbol("Campaign"), address(key.publicKey()), bytes(id(index))]);
  const row = ledgerEntry(ledgerKey, map({
    allocations: allocation,
    expires_at: nativeToScVal(BigInt(deadline), { type: "u64" }),
    funded: number(total),
    paid: number(paid),
    remaining: number(total - paid - returned + (invalid ? 1n : 0n)),
    returned: number(returned),
  }));
  stored.set(row.key, row);
}

function transaction(key, index, status = "SUCCESS", target = contract, method = "create", pass = network) {
  const tx = new TransactionBuilder(new Account(key.publicKey(), "100"), { fee: "100", networkPassphrase: pass })
    .addOperation(target.call(method, address(key.publicKey()), bytes(id(index)),
      nativeToScVal(BigInt(ledgerTime + 1000), { type: "u64" }), xdr.ScVal.scvVec([])))
    .setTimebounds(ledgerTime - 30, ledgerTime + 30).build();
  tx.sign(key);
  const hash = Buffer.from(tx.hash()).toString("hex");
  transactions.set(hash, { status, envelopeXdr: tx.toXDR(), createdAt: String(ledgerTime), ledger: sequence });
  return hash;
}

function latestLedger() {
  const zero = Buffer.alloc(32);
  const header = new xdr.LedgerHeader({
    ledgerVersion: 26, previousLedgerHash: zero, txSetResultHash: zero, bucketListHash: zero,
    ledgerSeq: sequence, totalCoins: 0n, feePool: 0n, inflationSeq: 0, idPool: 0n,
    baseFee: 100, baseReserve: 5000000, maxTxSetSize: 100, skipList: [zero, zero, zero, zero],
    ext: xdr.LedgerHeaderExt.v0(),
    scpValue: new xdr.StellarValue({
      txSetHash: zero, closeTime: BigInt(ledgerTime), upgrades: [], ext: xdr.StellarValueExt.stellarValueBasic(),
    }),
  });
  const meta = xdr.LedgerCloseMeta.v0(new xdr.LedgerCloseMetaV0({
    ledgerHeader: new xdr.LedgerHeaderHistoryEntry({ hash: zero, header, ext: xdr.LedgerHeaderHistoryEntryExt.v0() }),
    txSet: new xdr.TransactionSet({ previousLedgerHash: zero, txs: [] }),
    txProcessing: [], upgradesProcessing: [], scpInfo: [],
  }));
  return { sequence, closeTime: String(ledgerTime), headerXdr: header.toXdr("base64"), metadataXdr: meta.toXdr("base64") };
}

function browserRpc(method, params) {
  if (method === "getLatestLedger") return latestLedger();
  if (method === "getLedgerEntries" && xdr.LedgerKey.fromXdr(params.keys[0], "base64").type === "account") {
    const account = new xdr.AccountEntry({
      accountId: sponsor.xdrPublicKey(), balance: 100000000n, seqNum: 100n, numSubEntries: 0,
      inflationDest: null, flags: 0, homeDomain: "", thresholds: Buffer.from([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0(),
    });
    return { latestLedger: sequence, entries: [{ key: params.keys[0], xdr: xdr.LedgerEntryData.account(account).toXdr("base64") }] };
  }
  if (method === "simulateTransaction" || method === "sendTransaction") {
    const tx = TransactionBuilder.fromXDR(params.transaction, network);
    const [invoke] = tx.operations;
    assert.equal(tx.operations.length, 1);
    assert.equal(invoke.func.type, "hostFunctionTypeInvokeContract");
    const operation = invoke.func.value;
    assert.equal(Address.fromScAddress(operation.contractAddress).toString(), contract.contractId());
    assert.equal(tx.source, sponsor.publicKey());
    assert.equal(operation.functionName.toString(), "close_expired");
    assert.equal(scValToNative(operation.args[0]), sponsor.publicKey());
    assert.equal(Buffer.from(scValToNative(operation.args[1])).toString("hex"), id(1));
    if (method === "simulateTransaction") {
      return { latestLedger: sequence, minResourceFee: "100", results: [{ auth: [] }],
        transactionData: new SorobanDataBuilder().build().toXdr("base64") };
    }
    assert.equal(returnSubmission, undefined, "Duplicate return submission");
    assert.equal(tx.signatures.length, 1);
    assert.ok(sponsor.verify(tx.hash(), tx.signatures[0].signature));
    returnSubmission = { hash: Buffer.from(tx.hash()).toString("hex"), envelopeXdr: params.transaction };
    return { status: "PENDING", hash: returnSubmission.hash };
  }
  if (method === "getTransaction" && returnSubmission?.hash === params.hash && ++returnReads > 1) {
    if (returnReads === 2) {
      sequence++;
      campaign(sponsor, 1, { claimed: 1, deadline: ledgerTime - 10, returned: 20n });
    }
    const result = new xdr.TransactionResult({
      feeCharged: 100n, result: xdr.TransactionResultResult.txSuccess([]), ext: xdr.TransactionResultExt.v0(),
    });
    return { ...returnSubmission, status: "SUCCESS", ledger: sequence, createdAt: String(ledgerTime),
      resultXdr: result.toXdr("base64"), resultMetaXdr: xdr.TransactionMeta.operations([]).toXdr("base64") };
  }
}

globalThis.fetch = async (url, opts) => {
  if (url === "https://api.resend.com/emails") return fixtureMail(url, opts);
  assert.equal(url, "https://soroban-testnet.stellar.org");
  const { id: requestId, method, params } = JSON.parse(opts.body);
  if (offline) return Response.json({}, { status: 502 });
  let result;
  if (method === "getNetwork") result = { passphrase };
  if (method === "getLatestLedger") result = { sequence, closeTime: String(ledgerTime) };
  if (method === "getTransaction") result = transactions.get(params.hash) ?? { status: "NOT_FOUND" };
  if (method === "getLedgerEntries") {
    const deployment = ledgerEntry(xdr.ScVal.scvLedgerKeyContractInstance(),
      xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({
        executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasm, "hex")),
        storage: [entry(xdr.ScVal.scvVec([symbol("Asset")]), address(Asset.native().contractId(network)))],
      })));
    result = {
      latestLedger: sequence,
      entries: params.keys.flatMap((key) => key === deployment.key ? [deployment] : stored.has(key) ? [stored.get(key)] : []),
    };
  }
  assert.ok(result, method);
  return Response.json({ jsonrpc: "2.0", id: requestId, result });
};

function serveWalkthrough() {
  const accounts = new Map([sponsor, stranger].map((key) => [key.publicKey(), key]));
  const payouts = new Map();
  const ledgerKey = (owner, campaignId) => xdr.ScVal.scvVec([symbol("Campaign"), address(owner), bytes(campaignId)]);
  function save(owner, campaignId, payout) {
    const rows = [...payout.rows].sort((a, b) => a.id.localeCompare(b.id));
    const funded = rows.reduce((sum, row) => sum + row.amount, 0n);
    const paid = rows.reduce((sum, row) => sum + (row.paid ? row.amount : 0n), 0n);
    const record = ledgerEntry(ledgerKey(owner, campaignId), map({
      allocations: xdr.ScVal.scvMap(rows.map((row) => entry(bytes(row.id), map({
        amount: number(row.amount), paid: xdr.ScVal.scvBool(row.paid), recipient: address(row.recipient),
      })))),
      expires_at: nativeToScVal(payout.deadline, { type: "u64" }),
      funded: number(funded), paid: number(paid), remaining: number(funded - paid), returned: number(0),
    }));
    stored.set(record.key, record);
  }
  async function rpc(body) {
    const { method, params } = body;
    if (method === "getLatestLedger") return latestLedger();
    if (method === "getHealth") return {
      status: "healthy", oldestLedger: 1, latestLedger: sequence,
      oldestLedgerCloseTime: ledgerTime - 90000, ledgerRetentionWindow: 120,
    };
    if (method === "getEvents") return { events: [], latestLedger: sequence };
    if (method === "getLedgerEntries") {
      const key = xdr.LedgerKey.fromXdr(params.keys[0], "base64");
      if (key.type === "account") {
        const account = [...accounts.values()].find((signer) =>
          signer.xdrPublicKey().toXdr("base64") === key.account.accountId.toXdr("base64"));
        assert.ok(account);
        const data = new xdr.AccountEntry({
          accountId: account.xdrPublicKey(), balance: 100000000n, seqNum: BigInt(sequence), numSubEntries: 0,
          inflationDest: null, flags: 0, homeDomain: "", thresholds: Buffer.from([1, 0, 0, 0]), signers: [],
          ext: xdr.AccountEntryExt.v0(),
        });
        return { latestLedger: sequence, entries: [{
          key: params.keys[0], xdr: xdr.LedgerEntryData.account(data).toXdr("base64"),
        }] };
      }
    }
    if (method === "simulateTransaction") return {
      latestLedger: sequence, minResourceFee: "100", results: [{ auth: [] }],
      transactionData: new SorobanDataBuilder().build().toXdr("base64"),
    };
    if (method === "sendTransaction") {
      const tx = TransactionBuilder.fromXDR(params.transaction, network);
      const hash = Buffer.from(tx.hash()).toString("hex");
      const signer = accounts.get(tx.source);
      assert.ok(signer?.verify(tx.hash(), tx.signatures[0].signature));
      assert.equal(tx.operations.length, 1);
      const call = tx.operations[0].func.value;
      assert.equal(Address.fromScAddress(call.contractAddress).toString(), contract.contractId());
      const [owner, campaignBytes, third, allocations] = call.args.map(scValToNative);
      const campaignId = Buffer.from(campaignBytes).toString("hex");
      const code = owner + "." + campaignId;
      if (call.functionName.toString() === "create") {
        assert.equal(owner, tx.source);
        assert.ok(!payouts.has(code));
        payouts.set(code, {
          deadline: third,
          rows: allocations.map(({ amount, id: allocation, recipient }) => ({
            amount, id: Buffer.from(allocation).toString("hex"), recipient, paid: false,
          })),
        });
      } else {
        assert.equal(call.functionName.toString(), "claim");
        const payout = payouts.get(code);
        const row = payout.rows.find((item) => item.id === Buffer.from(third).toString("hex"));
        assert.equal(row.recipient, tx.source);
        assert.equal(row.paid, false);
        row.paid = true;
      }
      sequence++;
      save(owner, campaignId, payouts.get(code));
      const result = new xdr.TransactionResult({
        feeCharged: 100n, result: xdr.TransactionResultResult.txSuccess([]), ext: xdr.TransactionResultExt.v0(),
      });
      transactions.set(hash, {
        hash, envelopeXdr: params.transaction, status: "SUCCESS", ledger: sequence, createdAt: String(ledgerTime),
        resultXdr: result.toXdr("base64"), resultMetaXdr: xdr.TransactionMeta.operations([]).toXdr("base64"),
      });
      return { status: "PENDING", hash };
    }
    const response = await globalThis.fetch("https://soroban-testnet.stellar.org", { body: JSON.stringify(body) });
    return (await response.json()).result;
  }
  serveFixture(async (req, res) => {
    if (req.url !== "/test-only/walkthrough" || req.headers["x-fixture"] !== "walkthrough" ||
        req.headers.host !== "127.0.0.1:3485") return false;
    let result = { sponsor: sponsor.publicKey(), recipient: stranger.publicKey() };
    if (req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      ledgerTime = Math.floor(Date.now() / 1000) - 2;
      const key = accounts.get(body.params?.wallet);
      if (body.method === "signMessage") {
        assert.match(body.params.message, /^Recall organizer sign-in\n/);
        result = { signedBlob: Buffer.from(key.signMessage(body.params.message)).toString("base64") };
      } else if (body.method === "signTransaction") {
        const tx = TransactionBuilder.fromXDR(body.params.transaction, network);
        assert.equal(tx.source, key.publicKey());
        tx.sign(key);
        result = { signedTransaction: tx.toXDR() };
      } else {
        result = await rpc(body);
      }
      result = { jsonrpc: "2.0", id: body.id, result };
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(result));
    return true;
  });
}

async function request(route, session, body, bindings = env) {
  const headers = new Headers({ "cf-connecting-ip": source });
  if (session) headers.set("cookie", session);
  if (body) {
    headers.set("origin", origin);
    headers.set("content-type", "application/json");
  }
  const response = await worker.fetch(new Request(origin + "/api/organizer/" + route, {
    method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined,
  }), bindings);
  const result = await response.json();
  return { status: response.status, result, cookies: response.headers.getSetCookie() };
}

async function login(key) {
  const wallet = key.publicKey();
  const challenge = await request("challenge", null, { wallet, network });
  assert.equal(challenge.status, 200);
  const { id, message } = challenge.result;
  const response = await request("verify", challenge.cookies[0].split(";")[0], {
    id, wallet, network, signature: Buffer.from(key.signMessage(message)).toString("base64"),
  });
  assert.equal(response.status, 200);
  return response.cookies.find((cookie) => cookie.startsWith("recall_organizer=")).split(";")[0];
}

function attach(session, code, data = {}, bindings = env) {
  return request("attach-campaign", session, { code, network: networkSlug, ...data }, bindings);
}
function refresh(session, campaignId) {
  return request("refresh-campaign", session, { id: campaignId, network: networkSlug });
}
function assertStatus(response, status) {
  assert.equal(response.status, status, JSON.stringify(response.result));
  return response.result;
}

async function serveOrganizerBrowser() {
  const session = await login(sponsor);
  const name = "Northlight Community Reimbursements for the Winter Volunteer Travel Program";
  for (let n = 1; n <= 25; n++) {
    source = "192.0.2." + (10 + Math.floor(n / 10));
    campaign(sponsor, n, { claimed: n === 1 ? 1 : 0 });
    assertStatus(await attach(session, makeCode(sponsor, n), {
      hash: transaction(sponsor, n),
      title: n === 1 ? name : n === 24 ? '=HYPERLINK("https://example.invalid","Travel payout")'
        : n === 23 ? "Payout " + stranger.publicKey() : "Travel payout " + n,
    }), 200);
  }
  db.prepare("UPDATE recall_organizer_campaigns SET sync_failed=1 WHERE campaign_id=?").run(id(1));
  sequence++;
  campaign(sponsor, 26);
  serveFixture(async (req, res) => {
    if (req.method === "POST" && req.headers["x-fixture"] === "return" && req.url === "/test-only/return" &&
        req.headers.host === "127.0.0.1:3485") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      let result;
      if (body.method === "expire") {
        ledgerTime = Math.floor(Date.now() / 1000) - 2;
        sequence++;
        campaign(sponsor, 1, { claimed: 1, deadline: ledgerTime - 10 });
        result = true;
      } else if (body.method === "sign") {
        const tx = TransactionBuilder.fromXDR(body.params.transaction, network);
        assert.equal(tx.source, sponsor.publicKey());
        tx.sign(sponsor);
        result = { signedTransaction: tx.toXDR(), signerAddress: sponsor.publicKey() };
      } else {
        result = browserRpc(body.method, body.params);
        if (!result) {
          const response = await globalThis.fetch("https://soroban-testnet.stellar.org", { body: JSON.stringify(body) });
          result = (await response.json()).result;
        }
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      return true;
    }
    if (req.method !== "GET" || req.headers["x-fixture"] !== "organizer" ||
        req.headers.host !== "127.0.0.1:3485" || req.headers.origin) return false;
    const empty = req.url === "/test-only/empty-organizer";
    if (!empty && req.url !== "/test-only/organizer") return false;
    ledgerTime = Math.floor(Date.now() / 1000) - 5;
    const browserSession = await login(empty ? stranger : sponsor);
    res.writeHead(200, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "set-cookie": browserSession + "; HttpOnly; SameSite=Strict; Path=/api/organizer",
    });
    res.end(JSON.stringify({
      wallet: empty ? stranger.publicKey() : sponsor.publicKey(),
      otherWallet: stranger.publicKey(), id: id(1), importCode: makeCode(sponsor, 26), name,
    }));
    return true;
  });
}

async function verifyCampaigns() {
  const a = await login(sponsor);
  const a2 = await login(sponsor);
  const b = await login(stranger);
  const code = makeCode(sponsor, 1);
  const hash = transaction(sponsor, 1);
  assertStatus(await attach(null, code), 401);
  assertStatus(await request("campaigns", null), 401);
  assert.deepEqual(assertStatus(await request("campaigns", a), 200), { campaigns: [], next: null });
  assertStatus(await attach(b, code, { hash }), 403);
  assertStatus(await attach(a, code, { network: "mainnet" }), 400);
  assertStatus(await attach(a, code, { title: "trip@example.invalid" }), 400);
  assert.equal(assertStatus(await attach(a, code, { hash: id(999) }), 202).status, "pending");
  assert.equal(assertStatus(await attach(a, code, { hash: transaction(sponsor, 1, "FAILED") }), 422).status, "failed");
  assert.equal(assertStatus(await attach(a, code), 202).status, "unknown");
  campaign(sponsor, 1);
  assert.equal(assertStatus(await attach(a, code, { hash: id(999) }), 202).status, "pending");
  assertStatus(await attach(a, code, { hash: transaction(stranger, 1) }), 422);
  assertStatus(await attach(a, code, { hash: transaction(sponsor, 5) }), 422);
  assertStatus(await attach(a, code, { hash: transaction(sponsor, 1, "SUCCESS", contract, "claim") }), 422);
  const otherContract = new Contract(Address.contract(Buffer.alloc(32, 8)).toString());
  assertStatus(await attach(a, code, { hash: transaction(sponsor, 1, "SUCCESS", otherContract) }), 422);
  assertStatus(await attach(a, code, { hash: transaction(sponsor, 1, "SUCCESS", contract, "create", Networks.PUBLIC) }), 422);
  assert.equal(assertStatus(await attach(a, code, { hash }), 422).status, "failed");
  transactions.get(hash).status = "SUCCESS";

  passphrase = Networks.PUBLIC;
  assertStatus(await attach(a, code, { hash }), 503);
  passphrase = network;
  const originalWasm = wasm;
  wasm = id(0);
  assertStatus(await attach(a, code, { hash }), 503);
  wasm = originalWasm;

  const broken = { ...env, DB: { ...env.DB, prepare(sql) {
    if (sql.startsWith("INSERT INTO recall_organizer_campaigns")) throw Error("D1 write interrupted");
    return env.DB.prepare(sql);
  } } };
  assertStatus(await attach(a, code, { hash }, broken), 503);
  assert.deepEqual(assertStatus(await request("campaigns", a2), 200).campaigns, []);
  const lostResponse = { ...env, DB: { ...env.DB, prepare(sql) {
    const prepared = env.DB.prepare(sql);
    if (!sql.startsWith("INSERT INTO recall_organizer_campaigns")) return prepared;
    return { bind(...args) {
      const statement = prepared.bind(...args);
      return { run() {
        statement.run();
        throw Error("Confirmation response lost after commit");
      } };
    } };
  } } };
  assertStatus(await attach(a, code, { hash, title: "Demo payout" }, lostResponse), 503);
  assert.equal(assertStatus(await request("campaigns", a2), 200).campaigns.length, 1);
  const attached = assertStatus(await attach(a2, code, { hash, title: "Demo payout" }), 200).campaign;
  assert.equal(attached.fundingHash, hash);
  assert.equal(attached.ledger.funded, "9007199254740993");
  assert.equal(attached.ledger.claimable, attached.ledger.funded);
  assert.equal(attached.ledger.recoverable, "0");
  assert.equal(attached.fundedAt, ledgerTime);
  assert.ok(attached.attachedAt && attached.lastSync);
  const [duplicate, concurrent] = (await Promise.all([
    attach(a, code, { hash, title: "Imported title" }), attach(a2, code, { hash }),
  ])).map((response) => assertStatus(response, 200).campaign);
  assert.equal(concurrent.id, duplicate.id);
  assert.equal(duplicate.title, "Demo payout");
  assert.equal(duplicate.attachedAt, attached.attachedAt);
  assertStatus(await request("campaign?id=" + id(1), b), 404);
  assertStatus(await refresh(b, id(1)), 404);
  assert.deepEqual(assertStatus(await request("campaigns", b), 200).campaigns, []);
  assert.equal(assertStatus(await request("campaign?id=" + id(1), a), 200).campaign.id, id(1));

  sequence++;
  campaign(sponsor, 1, { claimed: 1 });
  let detail = assertStatus(await refresh(a, id(1)), 200).campaign;
  assert.equal(detail.ledger.paid, "9007199254740973");
  assert.equal(detail.ledger.claimable, "20");
  assert.deepEqual(detail.ledger.allocations.map((row) => row.status), ["paid", "claimable"]);

  const bCode = makeCode(stranger, 1);
  campaign(stranger, 1, { claimed: 2 });
  detail = assertStatus(await attach(b, bCode), 200).campaign;
  assert.equal(detail.ledger.state, "paid");
  assert.equal(detail.fundingHash, null);
  assert.equal(detail.fundedAt, null);
  assert.equal(detail.ledger.claimable, "0");
  assert.deepEqual(detail.ledger.allocations.map((row) => row.status), ["paid", "paid"]);

  sequence++;
  campaign(sponsor, 1, { claimed: 1, deadline: ledgerTime });
  detail = assertStatus(await refresh(a2, id(1)), 200).campaign;
  assert.equal(detail.ledger.state, "expired");
  assert.equal(detail.ledger.claimable, "0");
  assert.equal(detail.ledger.recoverable, "20");
  assert.deepEqual(detail.ledger.allocations.map((row) => row.status), ["paid", "expired"]);

  sequence++;
  campaign(sponsor, 1, { claimed: 1, deadline: ledgerTime, returned: 20n });
  detail = assertStatus(await refresh(a2, id(1)), 200).campaign;
  assert.equal(detail.ledger.state, "returned");
  assert.equal(detail.ledger.returned, "20");
  assert.equal(detail.ledger.recoverable, "0");
  assert.deepEqual(detail.ledger.allocations.map((row) => row.status), ["paid", "returned"]);

  offline = true;
  detail = assertStatus(await refresh(a, id(1)), 200).campaign;
  assert.equal(detail.status, "stale");
  assert.equal(detail.ledger.claimable, null);
  assert.equal(detail.ledger.recoverable, null);
  assert.equal(assertStatus(await request("campaign?id=" + id(1), a2), 200).campaign.status, "stale");
  assert.equal(assertStatus(await attach(a, makeCode(sponsor, 2)), 503).status, "unknown");
  offline = false;

  sequence++;
  campaign(sponsor, 2, { invalid: true });
  assertStatus(await attach(a, makeCode(sponsor, 2)), 503);
  for (let n = 2; n <= 45; n++) {
    source = "192.0.2." + (2 + Math.floor(n / 20));
    campaign(sponsor, n);
    assertStatus(await attach(a, makeCode(sponsor, n)), 200);
  }
  const page1 = assertStatus(await request("campaigns", a), 200);
  const page2 = assertStatus(await request("campaigns?after=" + page1.next, a2), 200);
  const page3 = assertStatus(await request("campaigns?after=" + page2.next, a), 200);
  assert.deepEqual([page1, page2, page3].map((page) => page.campaigns.length), [20, 20, 5]);
  assert.equal(page3.next, null);
  assert.equal(new Set([page1, page2, page3].flatMap((page) => page.campaigns.map((row) => row.id))).size, 45);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recall_organizer_campaigns").get().n, 46);

  assertStatus(await request("logout", a, {}), 200);
  assertStatus(await request("campaigns", a), 401);
  assertStatus(await request("campaigns", a2), 200);
  console.log("Organizer campaign checks passed (two owners, two sessions, Stellar XDR, recovery and 45-campaign pagination).");
}

if (process.argv.includes("--walkthrough")) serveWalkthrough();
else if (process.argv.includes("--browser")) await serveOrganizerBrowser();
else await verifyCampaigns();
