// Preloaded only by the API smoke test. Every Stellar RPC write is intercepted.
import { appendFile, readFile } from "node:fs/promises";
import { Address, Asset, Networks, nativeToScVal, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import pg from "pg";

const url = "https://soroban-testnet.stellar.org";
const files = process.env.RECALL_TEST_RPC_DIR;
const nativeFetch = globalThis.fetch;
const field = (name, val) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
const stroops = (value) => nativeToScVal(value, { type: "i128" });
const reviewedHash = "e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0";
const envelopes = new Map();
const hashPlaceholder = Buffer.alloc(32);
const ledger = { id: hashPlaceholder.toString("hex"), sequence: 6_420_420, protocolVersion: 30 };
const header = new xdr.LedgerHeader({
  ledgerVersion: ledger.protocolVersion, ledgerSeq: ledger.sequence, previousLedgerHash: hashPlaceholder,
  scpValue: new xdr.StellarValue({
    txSetHash: hashPlaceholder, closeTime: 0n, upgrades: [], ext: xdr.StellarValueExt.stellarValueBasic(),
  }),
  txSetResultHash: hashPlaceholder, bucketListHash: hashPlaceholder,
  totalCoins: 0n, feePool: 0n, inflationSeq: 0, idPool: 0n,
  baseFee: 100, baseReserve: 5_000_000, maxTxSetSize: 100, skipList: Array(4).fill(hashPlaceholder),
  ext: xdr.LedgerHeaderExt.v0(),
});
const metadata = xdr.LedgerCloseMeta.v0(new xdr.LedgerCloseMetaV0({
  ledgerHeader: new xdr.LedgerHeaderHistoryEntry({ hash: hashPlaceholder, header, ext: xdr.LedgerHeaderHistoryEntryExt.v0() }),
  txSet: new xdr.TransactionSet({ previousLedgerHash: hashPlaceholder, txs: [] }),
  txProcessing: [], upgradesProcessing: [], scpInfo: [],
}));
const success = new xdr.TransactionResult({
  feeCharged: 100n, result: xdr.TransactionResultResult.txSuccess([]), ext: xdr.TransactionResultExt.v0(),
});

if (files) globalThis.fetch = async function (input, options) {
  const target = typeof input === "string" ? input : (input.url ?? input.href);
  if (new URL(target).origin !== url) return nativeFetch(input, options);
  const { id, method, params } = JSON.parse(typeof options?.body === "string" ? options.body : await input.text());
  const mock = JSON.parse(await readFile(files + "/rpc.json", "utf8"));
  if (mock.mode === "outage") return new Response(null, { status: 503 });
  let result;
  switch (method) {
    case "getNetwork":
      result = { passphrase: Networks.TESTNET, protocolVersion: 30 };
      break;
    case "getHealth":
      result = { status: "healthy" };
      break;
    case "getLatestLedger":
      result = {
        ...ledger, closeTime: String(mock.time),
        headerXdr: header.toXdr("base64"), metadataXdr: metadata.toXdr("base64"),
      };
      break;
    case "getLedgerEntries": {
      const key = xdr.LedgerKey.fromXdr(params.keys[0], "base64");
      if (key.type === "account") {
        const account = new xdr.AccountEntry({
          accountId: key.account.accountId, balance: 5_000_000_000n, seqNum: 100n,
          numSubEntries: 0, inflationDest: null, flags: 0, homeDomain: "",
          thresholds: new Uint8Array([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0(),
        });
        // The synthetic fee account has a separate, lower balance.
        const balance = key.account.accountId.toXdr("base64") === mock.feeKey ? 200_000_000n : account.balance;
        const val = xdr.LedgerEntryData.account(new xdr.AccountEntry({ ...account, balance }));
        result = { latestLedger: ledger.sequence, entries: [{ key: params.keys[0], xdr: val.toXdr("base64"), lastModifiedLedgerSeq: ledger.sequence }] };
      } else if (key.type === "contractData" && key.contractData.key.type === "scvVec" && mock.campaign) {
        const { allocations, deadline } = mock.campaign;
        let paid = 0n;
        const rows = allocations.toSorted((a, b) => a.id.localeCompare(b.id)).map((row) => {
          const isPaid = row.status === "paid";
          const amount = BigInt(row.amountStroops);
          if (isPaid) paid += amount;
          return new xdr.ScMapEntry({
            key: xdr.ScVal.scvBytes(Buffer.from(row.id, "hex")),
            val: xdr.ScVal.scvMap([
              field("amount", stroops(amount)), field("paid", xdr.ScVal.scvBool(isPaid)),
              field("recipient", new Address(row.recipientAddress).toScVal()),
            ]),
          });
        });
        const funded = 1_700_000_000n;
        const val = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
          ...key.contractData, ext: xdr.ExtensionPoint.v0(),
          val: xdr.ScVal.scvMap([
            field("allocations", xdr.ScVal.scvMap(rows)),
            field("expires_at", nativeToScVal(deadline, { type: "u64" })),
            field("funded", stroops(funded)), field("paid", stroops(paid)),
            field("remaining", stroops(funded - paid)), field("returned", stroops(0n)),
          ]),
        }));
        result = {
          latestLedger: ledger.sequence + 20,
          entries: [{ key: params.keys[0], xdr: val.toXdr("base64"), lastModifiedLedgerSeq: ledger.sequence + 20 }],
        };
      } else if (key.type === "contractData" && key.contractData.key.type === "scvLedgerKeyContractInstance") {
        const instance = new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(reviewedHash, "hex")),
          storage: [new xdr.ScMapEntry({
            key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Asset")]),
            val: new Address(Asset.native().contractId(Networks.TESTNET)).toScVal(),
          })],
        });
        const val = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
          ...key.contractData, ext: xdr.ExtensionPoint.v0(), val: xdr.ScVal.scvContractInstance(instance),
        }));
        result = {
          latestLedger: ledger.sequence,
          entries: [{ key: params.keys[0], xdr: val.toXdr("base64"), lastModifiedLedgerSeq: ledger.sequence }],
        };
      } else {
        result = { latestLedger: ledger.sequence, entries: [] };
      }
      break;
    }
    case "simulateTransaction":
      result = {
        latestLedger: ledger.sequence, minResourceFee: "10000", results: [{ auth: [] }],
        transactionData: new SorobanDataBuilder().build().toXdr("base64"),
      };
      break;
    case "sendTransaction": {
      const envelope = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET);
      const hash = Buffer.from(envelope.hash()).toString("hex");
      envelopes.set(hash, params.transaction);
      const client = new pg.Client({ connectionString: process.env.RECALL_DATABASE_URL });
      await client.connect();
      try {
        const { rowCount } = await client.query("SELECT 1 FROM recall_operations WHERE tx_hash = $1 AND state = 'pending'", [hash]);
        await appendFile(files + "/broadcasts", JSON.stringify({ hash, persisted: rowCount === 1 }) + "\n");
      } finally {
        await client.end();
      }
      // Simulate connection loss immediately after the RPC received the envelope.
      throw new Error("Test RPC disconnected after broadcast");
    }
    case "getTransaction":
      result = mock.mode === "confirmed" && envelopes.has(params.hash) ? {
        status: "SUCCESS", txHash: params.hash, ledger: ledger.sequence + 20, createdAt: mock.time,
        envelopeXdr: envelopes.get(params.hash), resultXdr: success.toXdr("base64"),
        resultMetaXdr: xdr.TransactionMeta.operations([]).toXdr("base64"),
      } : {
        status: "NOT_FOUND", txHash: params.hash, latestLedger: ledger.sequence + 20,
        latestLedgerCloseTime: mock.time, oldestLedger: mock.mode === "aged" ? ledger.sequence + 1 : ledger.sequence - 20,
      };
      break;
    default:
      throw new Error("Unexpected RPC method in smoke test");
  }
  return Response.json({ jsonrpc: "2.0", id, result });
};
