import "server-only";
import {
  Account, Address, Asset, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { DemoError, type Draft, type SettlementAdapter } from "./settlement";

const reviewedHash = "e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0";
const address = (value: string) => new Address(value).toScVal();
const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
const symbol = (value: string) => xdr.ScVal.scvSymbol(value);
const field = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: symbol(key), val });
const unavailable = () => new DemoError("network_unavailable", 503);

export function localTestnet() {
  if (process.env.RECALL_LOCAL_TESTNET !== "1") throw new DemoError("live_demo_unavailable", 503);
  const names = ["SPONSOR", "ADA", "JIN", "SOL", "FEE_PAYER"];
  let keys: Keypair[];
  let contract: Contract;
  try {
    keys = names.map((name) => Keypair.fromSecret(process.env["RECALL_" + name + "_SECRET"] ?? ""));
    if (new Set(keys.map((key) => key.publicKey())).size !== names.length) throw Error();
    contract = new Contract(process.env.RECALL_CONTRACT_ID ?? "");
  } catch {
    throw new DemoError("live_demo_unavailable", 503);
  }
  const [sponsor, ada, jin, sol, feePayer] = keys;
  const recipients = [ada, jin, sol];
  const deployment = { contractId: contract.contractId(), sponsor: sponsor.publicKey(), feePayer: feePayer.publicKey() };
  const server = new rpc.Server("https://soroban-testnet.stellar.org", { timeout: 5_000 });

  function verifyActors(draft: Draft) {
    if (draft.testnet?.contractId !== deployment.contractId || draft.testnet.sponsor !== deployment.sponsor ||
        draft.testnet.feePayer !== deployment.feePayer ||
        draft.allocations.some((row, index) => row.recipientAddress !== recipients[index]?.publicKey())) {
      throw new DemoError("actor_unavailable", 503);
    }
  }

  async function verifyDeployment() {
    const network = await server.getNetwork();
    if (network.passphrase !== Networks.TESTNET) throw unavailable();
    const entry = await server.getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance());
    if (entry.val.type !== "contractData") throw unavailable();
    const value = entry.val.contractData.val;
    if (value.type !== "scvContractInstance") throw unavailable();
    const executable = value.value.executable;
    const assetKey = xdr.ScVal.scvVec([symbol("Asset")]).toXdr("base64");
    const asset = value.value.storage?.find((item) => item.key.toXdr("base64") === assetKey);
    if (executable.type !== "contractExecutableWasm" ||
        Buffer.from(executable.value.value).toString("hex") !== reviewedHash ||
        !asset || scValToNative(asset.val) !== Asset.native().contractId(Networks.TESTNET)) {
      throw unavailable();
    }
  }

  async function limitedAccount(key: Keypair) {
    const publicKey = key.publicKey();
    const entry = await server.getAccountEntry(publicKey);
    const cap = key === sponsor ? 600n : key === feePayer ? 100n : 500n;
    if (entry.balance > cap * 10_000_000n) throw new DemoError("signer_balance_limit", 409);
    return new Account(publicKey, entry.seqNum.toString());
  }

  const adapter: SettlementAdapter = {
    async prepare(draft, action) {
      try {
        verifyActors(draft);
        await verifyDeployment();
        const activation = action === "activate";
        const allocation = draft.allocations.find((row) => row.id === action);
        const signer = activation ? sponsor : recipients.find((key) => key.publicKey() === allocation?.recipientAddress);
        if (!signer) throw new DemoError("actor_unavailable", 503);
        const args = [address(sponsor.publicKey()), bytes(draft.id)];
        const op = activation
          ? contract.call("create", ...args, nativeToScVal(draft.deadline, { type: "u64" }),
            xdr.ScVal.scvVec(draft.allocations.map((row) => xdr.ScVal.scvMap([
              field("amount", nativeToScVal(BigInt(row.amountStroops), { type: "i128" })),
              field("id", bytes(row.id)),
              field("recipient", address(row.recipientAddress)),
            ]))))
          : contract.call("claim", ...args, bytes(action));
        const [ledger, account] = await Promise.all([
          server.getLatestLedger(), limitedAccount(signer), limitedAccount(feePayer),
          ...(activation ? recipients.map(limitedAccount) : []),
        ]);
        const ledgerTime = Number(ledger.closeTime);
        const expires = Math.min(ledgerTime + 120, draft.deadline - 1);
        if (ledgerTime >= expires) throw new DemoError("campaign_expired", 409);
        const unsigned = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
          .addOperation(op).setTimebounds(ledgerTime, expires).build();
        const simulation = await server.simulateTransaction(unsigned);
        if (!rpc.Api.isSimulationSuccess(simulation) || rpc.Api.isSimulationRestore(simulation)) {
          throw new DemoError("simulation_rejected", 409);
        }
        const inner = rpc.assembleTransaction(unsigned, simulation).build();
        inner.sign(signer);
        const signed = TransactionBuilder.buildFeeBumpTransaction(feePayer.publicKey(), "200", inner, Networks.TESTNET);
        if (BigInt(signed.fee) > 30_000_000n) throw new DemoError("fee_limit", 409);
        signed.sign(feePayer);
        return {
          state: "pending",
          transaction: { hash: Buffer.from(signed.hash()).toString("hex"), expires, firstLedger: ledger.sequence },
          async submit() { await server.sendTransaction(signed); },
        };
      } catch (error) {
        if (error instanceof DemoError) throw error;
        throw unavailable();
      }
    },
    async lookup(transaction) {
      const result = await server.getTransaction(transaction.hash);
      if (result.txHash && result.txHash !== transaction.hash) throw unavailable();
      if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { state: "confirmed", ledger: result.ledger, confirmedAt: new Date(result.createdAt * 1000).toISOString() };
      }
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        return { state: "failed", ledger: result.ledger, error: "ledger_rejected" };
      }
      // A missing hash is final only after its time bounds have closed within retained history.
      if (result.latestLedgerCloseTime > transaction.expires && result.oldestLedger <= transaction.firstLedger) {
        return { state: "failed", error: "envelope_expired" };
      }
      return { state: "pending" };
    },
    async read(draft, minLedger) {
      try {
        verifyActors(draft);
        const key = xdr.ScVal.scvVec([symbol("Campaign"), address(sponsor.publicKey()), bytes(draft.id)]);
        const ledger = await server.getLatestLedger();
        const entry = await server.getContractData(contract, key);
        if (entry.val.type !== "contractData" || (entry.lastModifiedLedgerSeq ?? 0) < minLedger) throw unavailable();
        const stored = entry.val.contractData.val;
        if (stored.type !== "scvMap" || !stored.map) throw unavailable();
        const totals = scValToNative(stored);
        const allocations = stored.map.find((item) => scValToNative(item.key) === "allocations")?.val;
        if (allocations?.type !== "scvMap" || allocations.map?.length !== draft.allocations.length) throw unavailable();
        const rows = new Map(allocations.map.map((item) => [
          Buffer.from(scValToNative(item.key)).toString("hex"), scValToNative(item.val),
        ]));
        let funded = 0n;
        let paid = 0n;
        const paidIds: string[] = [];
        for (const expected of draft.allocations) {
          const row = rows.get(expected.id);
          const amount = BigInt(expected.amountStroops);
          if (!row || row.amount !== amount || row.recipient !== expected.recipientAddress ||
              typeof row.paid !== "boolean") throw unavailable();
          funded += amount;
          if (row.paid) {
            paid += amount;
            paidIds.push(expected.id);
          }
        }
        if (totals.funded !== funded || totals.paid !== paid || totals.expires_at !== BigInt(draft.deadline) ||
            totals.remaining < 0n || totals.returned < 0n || funded !== paid + totals.remaining + totals.returned) {
          throw unavailable();
        }
        return {
          paid: paidIds,
          fundedStroops: String(totals.funded),
          paidStroops: String(totals.paid),
          heldStroops: String(totals.remaining),
          returnedStroops: String(totals.returned),
          ledgerTime: Number(ledger.closeTime),
        };
      } catch {
        throw unavailable();
      }
    },
  };
  async function checkReplay(draft: Draft, id: string) {
    verifyActors(draft);
    const row = draft.allocations.find(item => item.id === id);
    if (!row) throw new DemoError("not_found", 404);
    try {
      await verifyDeployment();
      const account = await server.getAccount(row.recipientAddress);
      const tx = new TransactionBuilder(account, {fee: BASE_FEE, networkPassphrase: Networks.TESTNET})
        .addOperation(contract.call("claim", address(sponsor.publicKey()), bytes(draft.id), bytes(id)))
        .setTimeout(60).build();
      const result = await server.simulateTransaction(tx);
      if (!rpc.Api.isSimulationError(result) || !/Error\(Contract, #10\)/.test(result.error)) {
        throw new DemoError("replay_unverified", 409);
      }
      return result.latestLedger;
    } catch (error) {
      if (error instanceof DemoError) throw error;
      throw unavailable();
    }
  }
  async function health() {
    await verifyDeployment();
    return (await server.getHealth()).status === "healthy";
  }
  return { adapter, deployment, checkReplay, health, recipients: recipients.map((key) => key.publicKey()) };
}
