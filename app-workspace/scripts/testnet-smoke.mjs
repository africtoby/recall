import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
  Address, Asset, BASE_FEE, Contract, Keypair, Networks, Operation,
  TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';

const rpcUrl = 'https://soroban-testnet.stellar.org';
const friendbot = 'https://friendbot.stellar.org/';
const networkPassphrase = Networks.TESTNET;
const nativeSac = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const reviewedHash = 'e89324b7f21d57fcc90f73bfc79f52ea33d1fc202d251137f038aaeb40799ae0';
const server = new rpc.Server(rpcUrl, { timeout: 20_000 });
const instanceKey = xdr.ScVal.scvLedgerKeyContractInstance();
const symbol = (value) => xdr.ScVal.scvSymbol(value);
const address = (value) => new Address(value).toScVal();
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const report = (step, fields) => console.log(JSON.stringify({ step, ...fields },
  (_, value) => typeof value === 'bigint' ? value.toString() : value));

async function transaction(signer, operation) {
  const account = await server.getAccount(signer.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(operation).setTimeout(120).build();
}

async function settle(step, signer, feePayer, operation) {
  const unsigned = await transaction(signer, operation);
  const simulation = await server.simulateTransaction(unsigned);
  assert.ok(rpc.Api.isSimulationSuccess(simulation), `${step} simulation: ${simulation.error}`);
  assert.ok(!rpc.Api.isSimulationRestore(simulation), `${step} requires archival restoration`);
  const inner = rpc.assembleTransaction(unsigned, simulation).build();
  inner.sign(signer);
  const envelope = TransactionBuilder.buildFeeBumpTransaction(feePayer.publicKey(), '200', inner, networkPassphrase);
  envelope.sign(feePayer);
  const hash = hex(envelope.hash());
  report('submitting', { operation: step, hash });
  const sent = await server.sendTransaction(envelope);
  assert.ok(['PENDING', 'DUPLICATE'].includes(sent.status),
    `${step} submission ${sent.status}: ${sent.errorResult?.toXdr('base64') ?? ''}`);
  assert.equal(sent.hash, hash);
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await server.getTransaction(hash);
    if (result.status !== 'NOT_FOUND') {
      report(step, { status: result.status, hash, ledger: result.ledger, createdAt: result.createdAt,
        feeCharged: result.resultXdr?.feeCharged,
        resultCode: result.resultXdr?.result.type });
      assert.equal(result.status, 'SUCCESS', `${step} ledger result for ${hash}`);
      assert.ok(result.returnValue, `${step} missing return value`);
      return { value: scValToNative(result.returnValue), ledger: result.ledger };
    }
    await delay(1500);
  }
  throw new Error(`${step} still NOT_FOUND for ${hash}. Check it before any retry.`);
}

async function fund(signer) {
  const account = signer.publicKey();
  const response = await fetch(`${friendbot}?addr=${account}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Friendbot ${account}: HTTP ${response.status} ${(await response.text()).slice(0, 1000)}`);
  await response.body?.cancel();
  await server.getAccount(account);
  report('friendbot', { account });
}

async function main() {
  const mode = process.argv[2];
  assert.ok(['--check', '--run'].includes(mode) && process.argv.length === 3,
    'Use --check for read-only preflight or --run for a fresh Testnet deployment and smoke test.');
  const wasm = await readFile(new URL('../contracts/recall/target/wasm32v1-none/release/recall.wasm', import.meta.url));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), reviewedHash);
  const network = await server.getNetwork();
  assert.equal(network.passphrase, networkPassphrase);
  assert.equal(network.friendbotUrl, friendbot);
  assert.equal(Asset.native().contractId(networkPassphrase), nativeSac);
  const token = new Contract(nativeSac);
  const nativeEntry = await server.getContractData(token, instanceKey);
  assert.equal(nativeEntry.val.value.val.value.executable.type,
    'contractExecutableStellarAsset');
  report('preflight', { rpcUrl, ...network, nativeSac, nativeSacLiveUntil: nativeEntry.liveUntilLedgerSeq, reviewedHash });
  if (mode === '--check') return;

  // Disposable Testnet signers stay in process memory and are never serialized.
  const sponsor = Keypair.random();
  const feePayer = Keypair.random();
  const recipients = [Keypair.random(), Keypair.random(), Keypair.random()];
  for (const signer of [sponsor, feePayer, ...recipients]) await fund(signer);
  const sponsorAddress = address(sponsor.publicKey());
  const uploaded = await settle('upload', sponsor, feePayer, Operation.uploadContractWasm({ wasm }));
  assert.equal(hex(uploaded.value), reviewedHash);
  const deployed = await settle('deploy', sponsor, feePayer, Operation.createCustomContract({
    address: new Address(sponsor.publicKey()), wasmHash: Buffer.from(reviewedHash, 'hex'),
    constructorArgs: [address(nativeSac)],
  }));
  const contract = new Contract(deployed.value);
  const deployedEntry = await server.getContractData(contract, instanceKey);
  const instance = deployedEntry.val.value.val.value;
  assert.equal(hex(instance.executable.value.value), reviewedHash);
  const configuredAsset = instance.storage.find((entry) => entry.key.toXdr('base64') ===
    xdr.ScVal.scvVec([symbol('Asset')]).toXdr('base64'));
  assert.equal(scValToNative(configuredAsset?.val), nativeSac);

  const id = () => xdr.ScVal.scvBytes(randomBytes(32));
  const campaignId = id();
  const allocations = [200_000_000n, 500_000_000n, 1_000_000_000n].map((amount, index) => ({
    id: id(), recipient: recipients[index].publicKey(), amount,
  }));
  const inputs = xdr.ScVal.scvVec(allocations.map((allocation) => xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: symbol('amount'), val: nativeToScVal(allocation.amount, { type: 'i128' }) }),
    new xdr.ScMapEntry({ key: symbol('id'), val: allocation.id }),
    new xdr.ScMapEntry({ key: symbol('recipient'), val: address(allocation.recipient) }),
  ])));
  const expiresAt = BigInt((await server.getLatestLedger()).closeTime) + 7200n;
  const campaignKey = xdr.ScVal.scvVec([symbol('Campaign'), sponsorAddress, campaignId]);
  report('campaign', { contract: deployed.value, sponsor: sponsor.publicKey(), feePayer: feePayer.publicKey(),
    campaignId: hex(campaignId.bytes.value), expiresAt,
    allocations: allocations.map((row) => ({ ...row, id: hex(row.id.bytes.value) })) });

  const wallets = [sponsor, ...recipients].map((signer) => signer.publicKey());
  const balance = async (holder) => {
    const tx = await transaction(sponsor, token.call('balance', address(holder)));
    const response = await server.simulateTransaction(tx);
    assert.ok(rpc.Api.isSimulationSuccess(response), `balance ${holder}: ${response.error}`);
    return scValToNative(response.result.retval);
  };
  const balances = async () => Promise.all([deployed.value, ...wallets].map(balance));
  const before = await balances();
  assert.equal(before[0], 0n);
  report('baseline', { balances: before });

  async function reconcile(step, minLedger, paid, held, returned, paidFlags, delta) {
    const entry = await server.getContractData(contract, campaignKey);
    assert.ok(entry.lastModifiedLedgerSeq >= minLedger);
    const stored = entry.val.value.val;
    const totals = scValToNative(stored);
    assert.deepEqual([totals.funded, totals.paid, totals.remaining, totals.returned, totals.expires_at],
      [1_700_000_000n, paid, held, returned, expiresAt]);
    assert.equal(totals.funded, paid + held + returned);
    const entries = stored.map.find((field) => scValToNative(field.key) === 'allocations').val.map;
    assert.equal(entries.length, allocations.length);
    for (const [index, allocation] of allocations.entries()) {
      const row = entries.find((candidate) => hex(candidate.key.bytes.value) === hex(allocation.id.bytes.value));
      assert.deepEqual(scValToNative(row.val), {
        amount: allocation.amount, recipient: allocation.recipient, paid: paidFlags[index],
      });
    }
    const actual = await balances();
    assert.deepEqual(actual, before.map((amount, index) => amount + delta[index]));
    report(step, { ledger: entry.lastModifiedLedgerSeq,
      liveUntil: entry.liveUntilLedgerSeq, funded: totals.funded, paid, held, returned, paidFlags, balances: actual });
  }

  const activation = await settle('activate', sponsor, feePayer, contract.call('create',
    sponsorAddress, campaignId, nativeToScVal(expiresAt, { type: 'u64' }), inputs));
  assert.equal(activation.value, 1_700_000_000n);
  const fundedDelta = [1_700_000_000n, -1_700_000_000n, 0n, 0n, 0n];
  await reconcile('funded', activation.ledger, 0n, 1_700_000_000n, 0n, [false, false, false], fundedDelta);
  const claim = (index) => contract.call('claim', sponsorAddress, campaignId, allocations[index].id);
  const first = await settle('claim-first', recipients[1], feePayer, claim(1));
  assert.equal(first.value, allocations[1].amount);
  const firstDelta = [1_200_000_000n, -1_700_000_000n, 0n, 500_000_000n, 0n];
  await reconcile('after-first', first.ledger, 500_000_000n, 1_200_000_000n, 0n, [false, true, false], firstDelta);

  const replay = await server.simulateTransaction(await transaction(recipients[1], claim(1)));
  assert.ok(rpc.Api.isSimulationError(replay), 'Replay unexpectedly passed simulation');
  report('replay', { phase: 'simulation', latestLedger: replay.latestLedger, error: replay.error });
  assert.match(replay.error, /Error\(Contract, #10\)/);
  await reconcile('after-replay', first.ledger, 500_000_000n, 1_200_000_000n, 0n, [false, true, false], firstDelta);

  const second = await settle('claim-second', recipients[0], feePayer, claim(0));
  assert.equal(second.value, allocations[0].amount);
  await reconcile('final', second.ledger, 700_000_000n, 1_000_000_000n, 0n, [true, true, false],
    [1_000_000_000n, -1_700_000_000n, 200_000_000n, 500_000_000n, 0n]);
  for (const [step, key] of [['instance-ttl', instanceKey], ['campaign-ttl', campaignKey]]) {
    const entry = await server.getContractData(contract, key);
    assert.ok(entry.liveUntilLedgerSeq >= activation.ledger + 400_000);
    report(step, { liveUntil: entry.liveUntilLedgerSeq });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
