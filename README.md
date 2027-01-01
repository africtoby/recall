<div align="center">

<h1>Recall</h1>

Refunds, reimbursements and other group payouts on Stellar Testnet.

[![Recall splits a funded 420 XLM into individual claims of 120, 200 and 100 XLM](docs/judges/recall-payouts.png)](https://recall-payouts.glowingbook256.chatgpt.site/)

[![Recall CI](https://github.com/africtoby/recall/actions/workflows/ci.yml/badge.svg)](https://github.com/africtoby/recall/actions/workflows/ci.yml)
[![Watch the two-minute demo on YouTube](https://img.shields.io/badge/YouTube-2_min_demo-D62020?style=flat&logo=youtube&logoColor=white&labelColor=171831)](https://www.youtube.com/watch?v=tbQLy1V_ico)
[![Live demo](https://img.shields.io/badge/open-Recall-544aff?style=flat&labelColor=171831)](https://recall-payouts.glowingbook256.chatgpt.site/)
[![Organizer](https://img.shields.io/badge/organizer-dashboard-2d65c4?style=flat&labelColor=171831)](https://recall-payouts.glowingbook256.chatgpt.site/organizer)
[![Stellar Testnet receipt](https://img.shields.io/badge/Stellar-Testnet-f1be49?style=flat&labelColor=171831)](#follow-one-payout)
[![MIT license](https://img.shields.io/badge/license-MIT-21856d?style=flat&labelColor=171831)](LICENSE)

[How to run](#how-to-run) · [Contracts](#what-the-contracts-do) · [Tests](#tests) · [Pilot limits](#pilot-limits)

</div>

**Recall helps organizations pay people what they’re owed.** A team can approve a list of refunds, reimbursements or compensation payments before it knows everyone’s wallet address. It funds the total once and shares one claim link.

Each person can claim only the amount assigned to them. If the team used their email, they can verify that address to find outstanding payouts across campaigns before connecting a wallet. The organizer can see what’s been paid, follow up on open claims and recover unclaimed funds after the deadline.

> Built for Stellar Hacks: Full Orbit. Testnet XLM has no cash value. Use fictional records and disposable Testnet accounts.

## Try it

[Watch the two-minute demo on YouTube](https://www.youtube.com/watch?v=tbQLy1V_ico). See how an organizer funds three payouts and how a recipient claims by email and wallet. The animated example ends with receipts from a separate Stellar Testnet run.

| What you have | What to try | What to look for |
| --- | --- | --- |
| A browser | Open [Recall](https://recall-payouts.glowingbook256.chatgpt.site/), pick Flights, Presale, Expenses or Events and select **Try example**. | The example shows how a list becomes individual allocations. The amounts are simulated. |
| A minute to verify settlement | Open the [completed campaign](https://recall-payouts.glowingbook256.chatgpt.site/?payout=GDALJDXIA5X4PQLEAVPF25PIRLWREAAM3YLKBAXPPMV4ES2WAJJURO2Z.28dc4cfe378fa4bc65a1126cdb1acc0959971370185cd2c64b48aa98ed3dc579) and compare the [export](docs/judges/reconciled.csv) with the two ledger entries below. | A funded allocation was collected once. The balance reached zero. This example is already paid. |
| Two funded Testnet accounts | Follow the [live walkthrough](#run-a-live-testnet-payout) in separate browser profiles. | A signed funding transaction, an independent claim, a receipt and an updated organizer report. |

## Follow one payout

On January 1, 2027, I tested a reimbursement of 0.0100001 XLM. That last digit matters. It’s one stroop, the smallest unit of XLM. A recipient in a separate browser session claimed the payout 30 seconds after funding. When the organizer signed back in, the exported report accounted for every stroop.

| Event | UTC | Stellar Testnet | Evidence |
| --- | --- | --- | --- |
| Organizer funded 100,001 stroops | 10:22:33 | [Ledger 6555058](https://horizon-testnet.stellar.org/transactions/55e2ee466807bfffaf5d7f13d0b19d5bc97520787fc194a1cbcd13d59a3a8030) | [Funded dashboard](docs/judges/funded-1440.png) |
| Recipient claimed 100,001 stroops | 10:23:03 | [Ledger 6555064](https://horizon-testnet.stellar.org/transactions/6fbe9e9a3ce9059e8e64378d21065ffe2ebcc9e3e08c94846819931b561742fa) | [Recipient receipt](docs/judges/recipient-paid.png) |
| Organizer reconciled the balance | 10:23:12 | Ledger 6555065 | [Mobile report](docs/judges/reconciled-320.png) · [CSV](docs/judges/reconciled.csv) |

`0.0100001 funded = 0.0100001 claimed + 0 outstanding + 0 returned`

[![Funded organizer dashboard](docs/judges/funded-1440.png)](docs/judges/funded-1440.png)

The run used real Testnet calls, hosted APIs and disposable accounts through an automated wallet adapter. The [saved Horizon summary](docs/judges/horizon.json) preserves the transaction IDs and times if Testnet history resets. Native wallet prompts and physical touch were outside this run.

### What if someone loses the link?

On December 31, I tested two payouts to the same email address. [Campaign A](https://horizon-testnet.stellar.org/transactions/65639fe92dc7a9a0f6aa1e68da7c3b99fa7d1fb39e09a36173f3da2e69f8f46e) and [campaign B](https://horizon-testnet.stellar.org/transactions/2f9c6e8bf3ea06c2ee895be0e4056e36547219750b79c22d13f797147b6389c3) each set aside 0.01 XLM. Entering the code from a real inbox revealed both payments before I connected a wallet. After [one claim](https://horizon-testnet.stellar.org/transactions/9c2aa6a90a79c985004f7a48953f9c370ee5f89b879e9d2436a9af2b1c97c103), only 0.01 XLM remained.

One code landed in spam. I haven’t repeated the live delivery test since the dashboard release.

## When would someone use Recall?

If you can reverse a charge to the original payment method, that’s usually the simplest way to refund a customer. Recall handles **separate payouts**. For example, a team may owe people money even though they never paid the team in the first place.

| Situation | What the organizer checks before funding |
| --- | --- |
| Expense reimbursement | Which receipts did finance approve, and how much should each person get back? |
| Cancelled event | Which ticket holders still need a refund after the sellers process theirs? |
| Presale refund | Which contributors qualify for a full or partial return? |
| Travel disruption | Which customers qualify for compensation beyond the ticket refund? |

## How does Recall know who qualifies?

The organization decides who qualifies and how much each person gets. Recall uses the records it supplies. It can’t check an outside purchase, approve a receipt or discover a refund that the organization hasn’t funded.

1. **Bring the records.** Paste spreadsheet rows or upload a CSV with a source, a unique reference within that source, a recipient identifier and an XLM amount. Include a status if the list still contains pending or excluded records.
2. **Choose the eligible status in Recall.** For example, select `approved` to leave out `pending` rows. If the list is already approved, omit the status column. Review the count and total before signing.
3. **Fund and share.** The organizer funds the selected payouts and tells recipients where to claim. Having the link alone gives nobody permission to withdraw.
4. **Reconcile.** Download a campaign CSV for funded, paid, outstanding and returned totals, or an allocation CSV for individual amounts and claim statuses. These reports show what happened after funding.

The template calls the source `seller_id` and the reference `order_id`. For reimbursements, those can be a department and an expense report ID. The `booking_email` column accepts the recipient’s email for any use case.

### How does someone prove the payout is theirs?

| Recipient route | How eligibility is established | Who authorizes collection |
| --- | --- | --- |
| Direct wallet | Organizer lists a Stellar public address | The recorded wallet |
| Recall pass | Organizer lists the recipient’s public Recall ID | The pass holder authorizes a destination and the receiving wallet signs |
| Email | Organizer supplies an approved email row and the service creates a separate identifier for it | The email service verifies the code and signs a destination-bound proof, then the receiving wallet signs |

Email lookup only finds active Recall payouts funded for that address. Wallet and pass allocations require their own identifiers.

## How to run

### Quick local demo

Use Node.js 24 and npm. From a fresh checkout, no database server, wallet, API key or environment file is required to explore the examples.

```sh
git clone https://github.com/africtoby/recall.git
cd recall/app-workspace
npm ci
npm run demo
```

Open [127.0.0.1:3485](http://127.0.0.1:3485) and choose **Try example**. Stop with Ctrl+C. The command builds the public browser and Worker code and starts a loopback-only test harness. It uses in-memory SQLite, intercepts outbound Worker requests and accepts only fictional mailboxes ending in `@example.invalid`. Restarting clears its data. Never deploy the harness. Use the hosted app for the complete network flow.

### Run a live Testnet payout

1. Prepare two disposable, funded Stellar Testnet accounts and a compatible Varial wallet. Keep signing keys in the wallet. Open [Organizer](https://recall-payouts.glowingbook256.chatgpt.site/organizer) and sign the login challenge with the sponsor account.
2. Create a payout. Paste the CSV below, replacing the first placeholder with the **recipient’s public Testnet address** and the second with a different valid public Testnet address. Choose the status `approved`. Review one eligible row totaling 0.01 XLM.
3. Sign funding, wait for confirmation and copy the claim link. Share it privately with the test recipient.
4. Open the link in a separate browser profile. Connect the eligible recipient account, verify the amount and sign the claim. Save the transaction link. Refresh to confirm there is no second claim action.
5. Return to the organizer dashboard, refresh the ledger and export the campaign CSV. Check that claimed equals funded and outstanding is zero.

```csv
seller_id,order_id,recipient_address,amount_xlm,status
Finance,EXP-101,REPLACE_WITH_RECIPIENT_PUBLIC_ADDRESS,0.01,approved
Finance,EXP-102,REPLACE_WITH_OTHER_PUBLIC_ADDRESS,0.02,pending
```

To try email discovery, use `booking_email` instead of `recipient_address` and a test inbox you control. Fund an approved row, then open **Find my claim** in another browser and request a code. Each code expires after ten minutes. A wallet is only required at collection. The organizer must notify recipients separately.

## What the contracts do

```mermaid
flowchart LR
    A[Organizer wallet] -->|Sign and fund| B[Recall escrow]
    B -->|Direct allocation| C[Recorded wallet]
    D[Recall pass or verified email] -->|Authorize destination| E[Inbox router]
    E -->|Claim fixed allocation| B
    B -->|Inbox allocation| E
    E -->|Transfer XLM| F[Receiving wallet]
    B -->|Return unclaimed balance after expiry| A
    G[Organizer dashboard] -->|Read ledger and reconcile| B
```

| Contract | Stellar Testnet ID |
| --- | --- |
| [Recall escrow](app-workspace/contracts/recall/src/lib.rs) | `CCDZTEQRXTWMXSAKS4FSD2RMYKEAVNR7K6JJI2CJZHAL5LEZQIO3JIE5` |
| [Inbox router](app-workspace/contracts/inbox/src/lib.rs) | `CBJ5NA4DFCNXQBPTQ7IWG5MDJF2RCLJJQGHFYBGIWLTRPEGOJTWTECEW` |

- **Escrow** fixes the allocations at funding, checks authorization and rejects duplicate claims. The original sponsor can recover the unpaid balance once the deadline passes.
- **Inbox** verifies a signed authorization for the destination before routing the allocation. A private pass or server-side email credential is distinct from the public claim URL.
- **Accounting** uses integer stroops. The ledger determines settlement. The database holds organizer metadata and operational records.

## Source and configuration

| Path under [app-workspace](app-workspace) | Responsibility |
| --- | --- |
| [apps/web/src/app](app-workspace/apps/web/src/app) | React interface, wallet integration, organizer views and Next.js routes |
| [packages/domain](app-workspace/packages/domain) | Money parsing and list validation |
| [contracts](app-workspace/contracts) | Rust and Soroban contracts |
| [organizer](app-workspace/organizer) | Wallet challenges, sessions, campaign ownership and reconciliation |
| [mail](app-workspace/mail) | Email verification, expiring lookup records and claim authorization |
| [scripts/build-public.mjs](app-workspace/scripts/build-public.mjs) | Browser bundle, Worker routes, assets and database migrations |
| [tests](app-workspace/tests) | Worker checks and browser scenarios |

The hosted app uses a Worker and a D1 binding named `DB`. Apply the numbered migrations in order from `mail/` and `organizer/`. Set `RECALL_PUBLIC_ORIGIN` to the exact HTTPS origin, `RECALL_MAIL_SECRET` to a stable random server secret, `RESEND_API_KEY` to a restricted sending key and `RECALL_FROM` to a verified sender. Keep all secrets out of the browser and Git. Changing the mail secret can make active email allocations inaccessible.

The separate Next.js fixture at `/demo` uses PostgreSQL 16. To run it from `app-workspace`, copy [the example environment file](app-workspace/apps/web/.env.example) to `apps/web/.env.local`, set `RECALL_DATABASE_URL` to a disposable local database and `RECALL_ORIGIN` to `http://localhost:3000`. Leave signer secrets blank. Run `npm run db:demo:init --workspace @recall/web`, then `npm run dev`. Open [the local fixture](http://localhost:3000/demo).

## Tests

Run from `app-workspace` after `npm ci`.

```sh
npm test
npm run test:worker
npm run typecheck
npm run lint
npm run build
```

The Worker checks cover code replay, expiry, session isolation, wallet challenges, unauthorized campaign imports and reconciliation. They use controlled data. [CI](.github/workflows/ci.yml) also checks the PostgreSQL fixture and the settlement contract.

For Rust, use the [pinned toolchain](app-workspace/rust-toolchain.toml) and Stellar CLI 30.1.0. Run `cargo test --locked` in [contracts/recall](app-workspace/contracts/recall). From each contract directory on Linux or WSL, run `CARGO_TARGET_DIR=target/wasm-build stellar contract build --locked --out-dir target/wasm32v1-none/release`. This keeps the compiler output separate from the optimized Wasm.

## Pilot limits

- Up to 10 eligible entries per campaign, a 24-hour claim window and Testnet XLM only. Signing accounts cover fees. No automatic bank, airline or ticketing integration.
- A verified wallet proves control of a key. A verified inbox proves access to that inbox. Neither establishes a legal identity. Shared mailboxes, leaked passes and incorrect source records need an organizer-led resolution process.
- Email claims trust the service to protect signing material. The application keeps raw email addresses off the ledger. Wallet addresses and amounts are public.
- Live expiry recovery, real-device wallet prompts and independent production security review remain outstanding. The hosted walkthrough logged an inline-script content security warning. The tested flows completed.
- Next priorities are larger batches, reliable recipient notifications and lower-friction wallet onboarding.

## License

[MIT](LICENSE) for Recall’s original code. Bundled fonts retain their own licenses under [public](app-workspace/apps/web/public). Third-party packages remain under their respective licenses.
