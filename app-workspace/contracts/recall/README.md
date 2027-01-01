# Recall settlement contract

Rust is pinned in the workspace-level `../../rust-toolchain.toml` at 1.91.1 with `wasm32v1-none`, `rustfmt`, and `clippy`. This patch release fixes the Wasm regression for which Stellar CLI 30.1.0 rejects Rust 1.91.0. See the [Rust 1.91.1 release notes](https://blog.rust-lang.org/2025/11/10/Rust-1.91.1/).

The verified Stellar CLI version is recorded in `stellar-cli-version.txt`. Ubuntu 24.04 WSL uses the official release installer with `--user`, which installs to `$HOME/.local/bin`. The checked WSL user profile already adds that directory to PATH in fresh login shells. The official Stellar setup guide requires a CLI major version at least as high as the Soroban SDK major version. S02A verified CLI 30.1.0.

From this directory in Ubuntu 24.04 WSL:

```sh
cargo fmt --check
CARGO_BUILD_JOBS=2 CARGO_PROFILE_DEV_DEBUG=0 cargo test --locked
stellar contract build --locked
```

The build writes `target/wasm32v1-none/release/recall.wasm`. The SDK tests use a locally registered Stellar Asset Contract and check balances directly. The intended Testnet asset is native XLM through its Stellar Asset Contract. Before deploying, derive the native asset's contract ID for the Testnet network passphrase and verify it against the constructor argument. The constructor stores the trusted address for the lifetime of the deployment. Campaign calls never accept an asset address. The prototype assumes the configured asset implements ordinary exact-amount transfers.

## Interface

Campaigns are keyed by sponsor address and a 32-byte opaque campaign ID. Allocation IDs are also 32 opaque bytes, unique within a campaign. Use synthetic wallets and amounts in integer stroops. A published allocation contains only its ID, recipient, amount and payment flag.

| Call | Behavior |
| --- | --- |
| `create(sponsor, campaign_id, expires_at, inputs)` | With sponsor authorization for the call and SAC transfer, stores 1–10 allocations and funds their checked sum in a single transaction. Returns the funded amount. A used key remains reserved for that sponsor. |
| `get_campaign(sponsor, campaign_id)` | Returns the deadline, allocation map and funded, paid, remaining and returned totals. |
| `get_allocation(sponsor, campaign_id, allocation_id)` | Looks up the recipient, amount and payment flag under that campaign key. |
| `claim(sponsor, campaign_id, allocation_id)` | Before the exact Unix-second ledger deadline, requires the recorded recipient's authorization and pays the stored amount to that address. Returns the amount paid. |
| `close_expired(sponsor, campaign_id)` | At or after the deadline, requires the original sponsor's authorization and sends that sponsor the remaining amount once. Returns the amount recovered. A fully paid campaign stays exhausted and reports `Exhausted` at or after the deadline. |

Derive status from confirmed state and ledger time. A positive `returned` means closed. When `returned` is zero, zero `remaining` means exhausted. Otherwise the state is active before `expires_at` and expired starting at `expires_at`. Campaign accounting satisfies `funded = paid + remaining + returned`. Direct token donations sit outside campaign accounting.

A recoverable failure in the asset transfer returns Recall's `TransferFailed` (16). The mutation rolls back and the same campaign action remains available if it still meets the lifecycle rules.

Events are `campaign_created`, `allocation_paid` and `campaign_closed`, indexed by sponsor and campaign ID. Payment events also index allocation ID. Each successful mutation emits one Recall event.

## Lifetime and recovery

The deadline must be in the future and at most 24 hours from the activating ledger's timestamp. Activation requires the network to support a 400,000-ledger extension and extends the Recall instance, Wasm and campaign entry to at least that lifetime. Each bounded campaign entry stores both the totals and all allocation IDs and flags. The contract retains the entry after closing or exhaustion to preserve receipts and prevent key reuse.

Budget seven days after expiry for ordinary recovery operations. Recovery itself remains available after seven days. At five seconds per close, 400,000 ledgers is about 23 days from activation. Check actual Testnet close cadence and live-until ledgers. Storage rent follows ledger count and can expire on a different schedule from the Unix deadline. Monitor and extend the Recall instance, Wasm, active and unsettled campaign entries, and any SAC storage needed to transfer custody. The SAC maintains its own balance and instance lifetimes. See [Stellar's lifetime maintenance guide](https://developers.stellar.org/docs/build/guides/archival/keep-data-alive) and [ledger close times](https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/ledgers).

If access fails because of archival, re-simulate the intended call with current ledger data and include the RPC-provided restore list. Where required, restore the reported entries with `RestoreFootprintOp` and re-simulate. Treat an unresolved archival or RPC error as unavailable state. Resume from the restored entry and its existing payout flags. Never infer that the campaign or entitlement is new. The independent review and live Testnet steps verify the deployment-specific asset, rent and recovery assumptions. See [Stellar's storage and restoration guide](https://developers.stellar.org/docs/build/guides/storage/choosing-the-right-storage).
