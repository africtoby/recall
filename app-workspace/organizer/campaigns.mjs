import { Address, Asset, Networks, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk/base";

const endpoint = "https://soroban-testnet.stellar.org";
const contract = "CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5";
const wasm = "e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0";
const idPattern = /^[0-9a-f]{64}$/;
const symbol = (name) => xdr.ScVal.scvSymbol(name);
const address = (value) => new Address(value).toScVal();
const bytes = (id) => xdr.ScVal.scvBytes(Uint8Array.from(id.match(/../g), (byte) => parseInt(byte, 16)));
const hex = (value) => Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");
const seconds = () => Math.floor(Date.now() / 1000);
const pageSize = 20;

async function rpc(method, params = {}) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Testnet RPC unavailable");
  const { result, error } = await response.json();
  if (error || !result) throw Error("Invalid Testnet RPC response");
  return result;
}

function key(value) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contract).toScAddress(),
    key: value,
    durability: xdr.ContractDataDurability.persistent,
  })).toXdr("base64");
}

function entryValue(entries, encodedKey) {
  const found = entries.find((entry) => entry.key === encodedKey);
  if (!found) return null;
  const data = xdr.LedgerEntryData.fromXdr(found.xdr, "base64").contractData;
  const expected = xdr.LedgerKey.fromXdr(encodedKey, "base64").contractData;
  if (data.contract.toXdr("base64") !== expected.contract.toXdr("base64") ||
      data.key.toXdr("base64") !== expected.key.toXdr("base64") ||
      data.durability.name !== expected.durability.name) throw Error("Ledger key mismatch");
  return data.val;
}

async function readLedger(wallet, id, hash) {
  const instanceKey = key(xdr.ScVal.scvLedgerKeyContractInstance());
  const campaignKey = key(xdr.ScVal.scvVec([symbol("Campaign"), address(wallet), bytes(id)]));
  const [network, latest] = await Promise.all([rpc("getNetwork"), rpc("getLatestLedger")]);
  if (network.passphrase !== Networks.TESTNET) throw Error("Unexpected network");
  const [{ entries = [], latestLedger }, tx] = await Promise.all([
    rpc("getLedgerEntries", { keys: [instanceKey, campaignKey] }),
    hash ? rpc("getTransaction", { hash }) : null,
  ]);
  const ledgerTime = Number(latest.closeTime);
  if (!Number.isSafeInteger(ledgerTime) || !Number.isSafeInteger(latest.sequence) ||
      !Number.isSafeInteger(latestLedger) || latestLedger < latest.sequence ||
      latestLedger > latest.sequence + 2 || seconds() - ledgerTime > 60 ||
      ledgerTime - seconds() > 30) throw Error("Ledger timestamp unavailable");

  const deployment = entryValue(entries, instanceKey)?.value;
  const assetKey = xdr.ScVal.scvVec([symbol("Asset")]).toXdr("base64");
  const asset = deployment?.storage?.find((field) => field.key.toXdr("base64") === assetKey);
  if (deployment?.executable.type !== "contractExecutableWasm" ||
      hex(deployment.executable.value.value) !== wasm ||
      !asset || scValToNative(asset.val) !== Asset.native().contractId(Networks.TESTNET)) {
    throw Error("Unexpected deployment");
  }

  let fundedAt = null;
  if (tx) {
    if (tx.status === "FAILED") return { status: "failed" };
    if (tx.status === "SUCCESS") {
      const envelope = TransactionBuilder.fromXDR(tx.envelopeXdr, Networks.TESTNET);
      const [operation] = envelope.operations ?? [];
      if (hex(envelope.hash()) !== hash || envelope.operations?.length !== 1 ||
          operation?.type !== "invokeHostFunction" ||
          operation.func.type !== "hostFunctionTypeInvokeContract") return { status: "invalid" };
      const call = operation.func.value;
      const args = call.args;
      if (Address.fromScAddress(call.contractAddress).toString() !== contract ||
          call.functionName.toString() !== "create" ||
          args.length !== 4 || args[0].toXdr("base64") !== address(wallet).toXdr("base64") ||
          args[1].toXdr("base64") !== bytes(id).toXdr("base64")) return { status: "invalid" };
      fundedAt = Number(tx.createdAt);
      if (!Number.isSafeInteger(fundedAt) || fundedAt <= 0) throw Error("Invalid funding timestamp");
    } else if (tx.status !== "NOT_FOUND") {
      throw Error("Unexpected transaction status");
    }
  }

  const value = entryValue(entries, campaignKey);
  // This sponsor- and campaign-keyed entry is committed atomically with create and its transfer.
  if (tx?.status === "NOT_FOUND") return { status: "pending" };
  if (!value) return { status: "unknown" };
  const { funded, paid, remaining, returned, expires_at } = scValToNative(value);
  const allocations = value.map.find((field) => scValToNative(field.key) === "allocations")?.val.map;
  const deadline = Number(expires_at);
  if (!Number.isSafeInteger(deadline) || deadline <= 0 || !allocations?.length ||
      ![funded, paid, remaining, returned].every((n) => typeof n === "bigint" && n >= 0n) ||
      funded !== paid + remaining + returned) throw Error("Invalid campaign totals");

  let allocated = 0n;
  let claimed = 0n;
  const rows = allocations.map((field) => {
    const { amount, paid: complete } = scValToNative(field.val);
    const allocationId = hex(scValToNative(field.key));
    if (!idPattern.test(allocationId) || typeof amount !== "bigint" || amount <= 0n ||
        typeof complete !== "boolean") throw Error("Invalid allocation");
    allocated += amount;
    if (complete) claimed += amount;
    return { id: allocationId, amount: amount.toString(), paid: complete };
  });
  if (allocated !== funded || claimed !== paid || (returned > 0n && remaining > 0n)) {
    throw Error("Campaign totals do not reconcile");
  }
  return {
    status: "confirmed", ledgerTime, fundedAt, fundingHash: fundedAt ? hash : null,
    snapshot: {
      funded: funded.toString(), paid: paid.toString(), remaining: remaining.toString(),
      returned: returned.toString(), deadline, rows, ledger: latestLedger,
    },
  };
}

function present(row) {
  const snapshot = row.snapshot && JSON.parse(row.snapshot);
  const now = seconds();
  const crossedDeadline = snapshot && row.ledger_close_time < snapshot.deadline && now >= snapshot.deadline;
  const freshness = now - row.synced_at <= 60 && !crossedDeadline && !row.sync_failed ? "fresh" : "stale";
  const result = {
    id: row.campaign_id, network: row.network, code: row.owner_wallet + "." + row.campaign_id,
    title: row.title, attachedAt: row.attached_at, fundedAt: row.funded_at,
    fundingHash: row.funding_hash, lastSync: row.synced_at, ledgerTime: row.ledger_close_time,
    status: snapshot ? freshness : "unknown",
    ledger: null,
  };
  if (!snapshot) return result;
  const { rows, ...totals } = snapshot;
  const expired = row.ledger_close_time >= totals.deadline;
  const hasRemaining = totals.remaining !== "0";
  const state = totals.returned !== "0" ? "returned" :
    !hasRemaining ? "paid" : expired ? "expired" : "claimable";
  result.ledger = {
    ...totals, state,
    claimable: result.status === "fresh" ? (state === "claimable" ? totals.remaining : "0") : null,
    recoverable: result.status === "fresh" ? (state === "expired" ? totals.remaining : "0") : null,
    allocations: rows.map(({ paid, ...allocation }) => ({
      ...allocation, status: paid ? "paid" :
        state === "returned" ? "returned" : expired ? "expired" : "claimable",
    })),
  };
  return result;
}

async function saveSnapshot(stmt, owner, id, proof, sessionId, title) {
  const now = seconds();
  await stmt(
    "INSERT INTO recall_organizer_campaigns " +
    "(owner_wallet, campaign_id, title, updated_at, network, attached_at, " +
    "funding_hash, funded_at, snapshot, synced_at, ledger_close_time) " +
    "SELECT wallet, ?, ?, ?, 'testnet', ?, ?, ?, ?, ?, ? FROM recall_organizer_sessions " +
    "WHERE digest=? AND wallet=? AND expires>? " +
    "ON CONFLICT(owner_wallet, campaign_id) DO UPDATE SET " +
    "funding_hash=COALESCE(funding_hash, excluded.funding_hash), " +
    "funded_at=COALESCE(funded_at, excluded.funded_at), " +
    "snapshot=excluded.snapshot, synced_at=excluded.synced_at, ledger_close_time=excluded.ledger_close_time, sync_failed=0 " +
    "WHERE network='testnet' AND (snapshot IS NULL OR " +
    "(json_extract(snapshot, '$.ledger')<=? AND ledger_close_time<=excluded.ledger_close_time))",
    id, title, now, now, proof.fundingHash, proof.fundedAt, JSON.stringify(proof.snapshot),
    now, proof.ledgerTime, sessionId, owner, now, proof.snapshot.ledger,
  ).run();
}

export async function campaignRoute({ route, body, url, stmt, current, sessionId, reply }) {
  const denied = () => reply({ error: "Sign in to manage your Testnet campaigns." }, 401);
  const account = await current();
  if (!account) return denied();
  const owner = account.wallet;
  const select = "SELECT * FROM recall_organizer_campaigns WHERE owner_wallet=? AND network='testnet'";
  const get = (id) => stmt(select + " AND campaign_id=?", owner, id).first();

  if (route === "campaigns") {
    const cursor = url.searchParams.get("after") ?? "";
    if (cursor && !idPattern.test(cursor)) return reply({ error: "Invalid campaign cursor." }, 400);
    const { results } = await stmt(select + " AND campaign_id>? ORDER BY campaign_id LIMIT ?", owner, cursor, pageSize + 1).all();
    return reply({
      campaigns: results.slice(0, pageSize).map((row) => present(row)),
      next: results.length > pageSize ? results[pageSize - 1].campaign_id : null,
    });
  }

  if (route === "campaign") {
    const id = url.searchParams.get("id") ?? "";
    const row = idPattern.test(id) && await get(id);
    return row ? reply({ campaign: present(row) }) : reply({ error: "Campaign unavailable." }, 404);
  }

  const attach = route === "attach-campaign";
  const [sponsor, id, ...extra] = attach && typeof body.code === "string"
    ? body.code.split(".") : [owner, body.id];
  const hash = attach ? body.hash : undefined;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (typeof id !== "string" || !idPattern.test(id) || extra.length ||
      (hash !== undefined && (typeof hash !== "string" || !idPattern.test(hash))) ||
      body.network !== "testnet" || Array.from(title).length > 80 ||
      /[\p{Cc}\p{Cf}@]/u.test(title) || /^PASS-/i.test(title)) {
    return reply({ error: "Enter a Testnet campaign code and an optional title without contact details." }, 400);
  }
  if (sponsor !== owner) return reply({ error: "Use the sponsor wallet that funded this campaign." }, 403);
  const previous = await get(id);
  if (!attach && !previous) return reply({ error: "Campaign unavailable." }, 404);
  async function unavailable(status) {
    if (previous?.snapshot) {
      await stmt("UPDATE recall_organizer_campaigns SET sync_failed=1 WHERE owner_wallet=? AND network='testnet'" +
        " AND campaign_id=? AND synced_at=? AND ledger_close_time=? AND " +
        "EXISTS(SELECT 1 FROM recall_organizer_sessions WHERE digest=? AND wallet=? AND expires>?)",
        owner, id, previous.synced_at, previous.ledger_close_time, sessionId, owner, seconds()).run();
      if (!(await current())) return denied();
      return reply({ campaign: present(await get(id)) });
    }
    return status ? reply({ status }, 202) :
      reply({ status: "unknown", error: "Testnet is unavailable. Keep the recovery code and retry." }, 503);
  }
  let proof;
  try {
    proof = await readLedger(owner, id, hash);
  } catch {
    return unavailable();
  }
  if (proof.status === "invalid") return reply({ error: "Transaction does not match this campaign." }, 422);
  if (proof.status === "failed") return reply({ status: "failed", error: "The funding transaction failed on Testnet." }, 422);
  if (proof.status !== "confirmed") {
    return unavailable(proof.status);
  }
  await saveSnapshot(stmt, owner, id, proof, sessionId, title);
  if (!(await current())) return denied();
  const updated = await get(id);
  return updated?.snapshot ? reply({ campaign: present(updated) }) :
    reply({ status: "unknown", error: "The campaign could not be saved. Retry with the same code." }, 503);
}
