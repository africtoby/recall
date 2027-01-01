"use client";
import { useState, useEffect, useRef } from "react";
import { formatStroops as fmt } from "@recall/domain";
import {
  checkPayments,
  isEmail,
  mailApi,
  discover,
  validWallet,
  unlock,
  newPass,
  isInbox,
  routerId,
  type Inbox,
  type Hit,
  connect,
  readCampaign,
  decodeCode,
  submit,
  confirm,
  contractId,
  type Campaign,
  type Payment,
  type Action,
  type Report,
} from "./wallet-network";

const pretty = (n: bigint) => fmt(n) + " XLM";
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-6);
const link = (code: string) => location.origin + "/?payout=" + code;
const txUrl = (hash: string) =>
  "https://stellar.expert/explorer/testnet/tx/" + hash;
import { historyRows, remember } from "./wallet-history";
import { attachFundedCampaign, organizerApi, type AccountResponse } from "./organizer-api";
export function ClaimCode() {
  const [value, change] = useState(""),
    [error, setError] = useState("");
  return (
    <>
      <Discovery />
      <form
        className="portable"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const raw = value.trim();
            const code = raw.includes("?")
              ? (new URL(raw).searchParams.get("payout") ?? "")
              : raw;
            decodeCode(code);
            location.assign(link(code));
          } catch {
            setError(
              "Use the Testnet claim link or complete payout code from the organizer.",
            );
          }
        }}
      >
        <label>
          Testnet link or payout code from the organizer
          <input
            required
            autoComplete="off"
            placeholder="Paste your link or code"
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <button className="under">Open Testnet payout →</button>
        {error && (
          <p role="alert" className="issue">
            {error}
          </p>
        )}
      </form>
    </>
  );
}
export function WalletPayout({
  fromResults = false,
  initialInbox,
  onHome,
  code = "",
  payments,
  title = "",
  onBusy,
  returnToOrganizer = false,
}: {
  fromResults?: boolean;
  initialInbox?: Inbox;
  onHome?: () => void;
  code?: string;
  payments?: Payment[];
  title?: string;
  onBusy?: (busy: boolean) => void;
  returnToOrganizer?: boolean;
}) {
  const [account, setAccount] = useState("");
  const [ledger, setLedger] = useState<Campaign | null>(null);
  const [progress, status] = useState(code ? "Reading Stellar Testnet…" : "");
  const [error, fail] = useState("");
  const [pending, setPending] = useState<Report | null>(null);
  const [proof, setProof] = useState<Report | null>(null);
  const [share, setShare] = useState("");
  const [localTitle, setLocalTitle] = useState("");
  const [syncRetry, setSyncRetry] = useState(false);
  const locked = useRef(false);
  const [inbox, setInbox] = useState<Inbox | null>(initialInbox ?? null);
  const wantsEmail = !!payments?.some((p) => isEmail(p.recipient));
  const [delivery, setDelivery] = useState<boolean | null>(null);
  useEffect(() => {
    if (wantsEmail)
      void mailApi<{ ready: boolean }>("status")
        .then((r) => setDelivery(r.ready))
        .catch(() => setDelivery(false));
  }, [wantsEmail]);
  const acceptsPass = ledger?.rows.some((r) => isInbox(r.recipient));
  const rows =
    ledger?.rows.filter(
      (r) => r.recipient === account || r.recipient === inbox?.id,
    ) ?? [];
  const owner = !!account && ledger?.sponsor === account;
  const expired = !!ledger && ledger.now >= ledger.deadline;
  const busy = !!progress;
  let invalid = "";
  if (payments)
    try {
      checkPayments(payments);
    } catch (e) {
      invalid = (e as Error).message;
    }
  async function run(job: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    onBusy?.(true);
    fail("");
    try {
      await job();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      fail(
        /^(Email |Open Recall|Wallet |Switch |The wallet|This allocation|Only the|Simulation |Testnet |Contract |Enter the|Payout |Cannot verify|Ledger |Allocation |Unexpected payout)/.test(
          msg,
        )
          ? msg
          : "Stellar Testnet is unavailable. Check your connection and refresh before retrying.",
      );
    } finally {
      locked.current = false;
      onBusy?.(false);
      status("");
    }
  }
  async function refresh() {
    status("Reading Stellar Testnet…");
    const data = await readCampaign(code);
    setLedger(data);
  }
  useEffect(() => {
    if (!code) return;
    let stopped = false;
    async function load() {
      const previous = historyRows().find((r) => r.code === code);
      if (previous) {
        setLocalTitle(previous.title);
        if (previous.confirmed) setProof(previous.report);
        else if (!previous.failed) setPending(previous.report);
      }
      try {
        const data = await readCampaign(code);
        if (!stopped) {
          setLedger(data);
          setSyncRetry(new URLSearchParams(location.search).get("account-sync") === "retry");
        }
      } catch {
        if (!stopped)
          fail(
            "Could not read this Testnet payout. Check the code and refresh after funding confirms.",
          );
      } finally {
        if (!stopped) status("");
      }
    }
    void load();
    return () => {
      stopped = true;
    };
  }, [code]);
  async function reconcile(report: Report) {
    status("Confirming on Stellar Testnet…");
    const result = await confirm(report.hash);
    if (result === "pending") {
      fail(
        "Still waiting for confirmation. Check again before attempting another transaction.",
      );
      return;
    }
    if (result === "failed") {
      setPending(null);
      remember({
        title: title || localTitle,
        code: report.code,
        report,
        confirmed: false,
        failed: true,
      });
      fail("Transaction failed on Testnet. Review your balance and refresh.");
      return;
    }
    remember({
      title: title || localTitle,
      code: report.code,
      report,
      confirmed: true,
    });
    setProof(report);
    setPending(null);
    if (!code) {
      status("Saving the confirmed Testnet payout…");
      try {
        const attached = await attachFundedCampaign(report.code, report.hash, title || localTitle);
        if (returnToOrganizer) {
          location.assign(attached
            ? "/organizer?campaign=" + report.code.split(".")[1]
            : link(report.code) + "&account-sync=retry");
          return;
        }
      } catch {
        location.assign(link(report.code) + (returnToOrganizer ? "&account-sync=retry" : ""));
        return;
      }
      location.assign(link(report.code));
      return;
    }
    await refresh();
  }
  function act(action: Action) {
    void run(async () => {
      if (returnToOrganizer && action.kind === "create") {
        const { profile } = await organizerApi<AccountResponse>("session");
        if (profile?.wallet !== account) {
          throw Error("Wallet does not match the signed-in organizer. Return to Organizer and sign in with the funding wallet.");
        }
      }
      const report = await submit(account, action, status, (r) => {
        setPending(r);
        remember({
          code: r.code,
          title: title || localTitle,
          report: r,
          confirmed: false,
        });
      });
      await reconcile(report);
    });
  }
  const wallet = (
    <div className="wallet-connection">
      <button
        className={account ? "under" : "primary"}
        disabled={busy || !!pending}
        onClick={() =>
          void run(async () => {
            status("Waiting for your wallet…");
            setAccount("");
            const address = await connect();
            if (code) await refresh();
            setAccount(address);
          })
        }
      >
        {account
          ? "Switch wallet"
          : code
            ? inbox
              ? "Connect receiving wallet"
              : "Connect wallet & check eligibility"
            : "Connect organizer wallet"}
      </button>
      {account ? (
        <small className="wallet-address">{account}</small>
      ) : (
        <small>
          Use a funded Varial wallet on Testnet. Each signer pays their own
          network fee. Never enter a secret key.
        </small>
      )}
    </div>
  );
  const messages = (
    <>
      {progress && <p role="status">{progress}</p>}
      {error && (
        <p role="alert" className="issue">
          {error}
        </p>
      )}
      {pending && (
        <div className="portable">
          <a
            className="under"
            href={txUrl(pending.hash)}
            target="_blank"
            rel="noreferrer"
          >
            Inspect transaction ↗
          </a>{" "}
          <button
            disabled={busy}
            className="under"
            onClick={() => void run(() => reconcile(pending))}
          >
            Check confirmation
          </button>
          <small>
            Keep this recovery code until the transaction is confirmed.
          </small>
          <code>{pending.code}</code>
        </div>
      )}
      {syncRetry && ledger && (
        <p role="status">
          This payout is on Testnet. Open <a className="under" href="/organizer">Organizer</a> with the funding wallet and import it from this browser.
        </p>
      )}
      {proof && (
        <a
          className="under"
          href={txUrl(proof.hash)}
          target="_blank"
          rel="noreferrer"
        >
          View {proof.action === "create" ? "funding" : proof.action}{" "}
          transaction ↗
        </a>
      )}
    </>
  );
  if (wantsEmail && !delivery)
    return (
      <p className="issue" role="status">
        {delivery === null
          ? "Checking email delivery…"
          : "Email delivery isn’t configured. Funding is disabled for email rows. Use a public Recall ID or Testnet address instead."}
      </p>
    );
  if (payments)
    return (
      <div className="fund-wallet">
        {invalid ? (
          <p role="alert" className="issue">
            {invalid}
          </p>
        ) : (
          <>
            {wantsEmail && (
              <p>
                Only use verified test addresses. Anyone with mailbox access can
                collect. Email stays off the public ledger. Send the Recall link
                separately after funding.
              </p>
            )}
            {wallet}
            {account && !pending && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => act({ kind: "create", payments })}
              >
                Sign & fund{" "}
                {pretty(payments.reduce((s, p) => s + p.amount, 0n))} →
              </button>
            )}
            {messages}
          </>
        )}
      </div>
    );
  return (
    <section className="workspace">
      <div className="bar crumbs">
        {onHome && (
          <button disabled={busy} onClick={onHome}>
            {fromResults ? "← Results" : "← Home"}
          </button>
        )}
        <small>Stellar Testnet · No cash value</small>
      </div>
      <div className="split">
        <div className="task-body wallet-task">
          <span className="eyeline">Stellar Testnet</span>
          <h1>
            {localTitle || (
              <>
                Check your <em>payout</em>
              </>
            )}
          </h1>
          <p>
            {acceptsPass
              ? "For booking emails, open Find a claim and verify your email. For Recall IDs, use your private pass. Connect a funded Testnet wallet when you’re ready to receive XLM."
              : "Connect the wallet you gave the organizer. The link alone cannot release funds."}
          </p>
          {acceptsPass &&
            (inbox ? (
              <div className="pass-card">
                <small>
                  {inbox.session ? "Verified email" : "Recall ID"} ·{" "}
                  {short(inbox.id)}
                </small>
                <button
                  className="under"
                  disabled={busy}
                  onClick={() => (inbox.session ? onHome?.() : setInbox(null))}
                >
                  {inbox.session ? "Leave email view" : "Clear pass"}
                </button>
              </div>
            ) : (
              <PassCheck onPass={setInbox} busy={busy} />
            ))}
          {ledger && wallet}
          {ledger && (account || inbox) && (
            <div>
              {!rows.length && (
                <p role="status">
                  {inbox
                    ? "No allocation for this pass. Check the pass with your organizer."
                    : "This wallet has no allocation. Only listed recipients can claim."}
                </p>
              )}
              {rows.map((row) => (
                <div key={row.id} className="line">
                  <span>
                    {pretty(row.amount)}
                    <small>Allocation {short(row.id)}</small>
                  </span>
                  {row.paid ? (
                    <b>Claimed ✓</b>
                  ) : expired ? (
                    <b>Expired</b>
                  ) : !account ? (
                    <b>Eligible · connect to claim</b>
                  ) : (
                    <button
                      disabled={busy || !!pending}
                      className="primary"
                      onClick={() =>
                        act({
                          kind: "claim",
                          code,
                          allocation: row.id,
                          inbox: isInbox(row.recipient)
                            ? (inbox ?? undefined)
                            : undefined,
                        })
                      }
                    >
                      Claim {pretty(row.amount)}
                    </button>
                  )}
                </div>
              ))}
              {owner && expired && ledger.remaining > 0n && (
                <button
                  className="primary"
                  disabled={busy || !!pending}
                  onClick={() => act({ kind: "return", code })}
                >
                  Return {pretty(ledger.remaining)} to organizer
                </button>
              )}
            </div>
          )}
          {messages}
          <div className="bar">
            <button
              className="under"
              disabled={busy}
              onClick={() => void run(refresh)}
            >
              Refresh ledger
            </button>
          </div>
          {ledger && (
            <>
              <div className="portable">
                <h2>Share this payout</h2>
                <p>
                  Send this link to all recipients.{" "}
                  {acceptsPass
                    ? "For email recipients, include the instructions below in your normal booking notification. Never share private passes with the group."
                    : "Each person signs with their own wallet."}
                </p>
                {acceptsPass && (
                  <details>
                    <summary>Instructions for booking emails</summary>
                    <p>
                      Open Recall at {location.origin}, choose Find my claim and
                      enter your booking email. Use the code from your inbox to
                      check your payout. You don’t need a Recall ID. A funded
                      Testnet wallet is required to collect test XLM. Never
                      share your code.
                    </p>
                  </details>
                )}
                <label>
                  Claim link
                  <input
                    readOnly
                    value={link(code)}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                <div className="actions">
                  {["Copy link", "Copy code"].map((label, i) => (
                    <button
                      key={label}
                      className="under"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            i ? code : link(code),
                          );
                          setShare(i ? "Payout code copied" : "Link copied");
                        } catch {
                          setShare("Select the text to copy manually.");
                        }
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <small role="status">{share}</small>
                <details>
                  <summary>Portable payout code</summary>
                  <code>{code}</code>
                </details>
                {["localhost", "127.0.0.1", "[::1]"].includes(
                  location.hostname,
                ) && (
                  <small>
                    Local link. Start Recall on the other computer first, then
                    open the link. If its port differs, paste the link into Find
                    a claim.
                  </small>
                )}
              </div>
              {owner && (
                <>
                  <h2>Allocations</h2>
                  {ledger.rows.map((r) => (
                    <div className="line" key={r.id}>
                      <span>
                        {short(r.recipient)}
                        <small>{short(r.id)}</small>
                      </span>
                      <b>
                        {pretty(r.amount)}
                        <small>
                          {r.paid
                            ? "Claimed"
                            : expired
                              ? "Expired"
                              : "Available"}
                        </small>
                      </b>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
        <aside className="slip wallet-slip">
          <div className="slip-head">
            <span>Campaign</span>
            <span>Testnet XLM</span>
          </div>
          {ledger && (
            <>
              <h2>Remaining</h2>
              <strong>{pretty(ledger.remaining)}</strong>
              <div className="line">
                Funded<b>{pretty(ledger.funded)}</b>
              </div>
              <div className="line">
                Paid<b>{pretty(ledger.paid)}</b>
              </div>
              {ledger.returned > 0n && (
                <div className="line">
                  Returned<b>{pretty(ledger.returned)}</b>
                </div>
              )}
              <div className="line">
                {expired ? "Expired" : "Claim by"}
                <b>{new Date(ledger.deadline * 1000).toLocaleString()}</b>
              </div>
            </>
          )}
          <details>
            <summary>Verify addresses</summary>
            {ledger && (
              <>
                <small>Organizer</small>
                <code>{ledger.sponsor}</code>
              </>
            )}
            <small>Recall contract</small>
            <code>{contractId}</code>
            {acceptsPass && (
              <>
                <small>Inbox contract</small>
                <code>{routerId}</code>
              </>
            )}
          </details>
        </aside>
      </div>
    </section>
  );
}

export function PassMaker({ issuer = false }: { issuer?: boolean }) {
  const [pair, setPair] = useState<{ pass: string; id: string } | null>(null);
  const [error, setError] = useState("");
  const [reveal, show] = useState(false);
  const [notice, setNotice] = useState("");
  async function make() {
    try {
      setPair(await newPass());
      show(false);
      setNotice("");
    } catch {
      setError("Use a current browser with Web Crypto support over HTTPS.");
    }
  }
  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(label + " copied");
    } catch {
      setNotice("Select the value to copy manually.");
    }
  }
  return (
    <details className="pass-card">
      <summary>
        {issuer
          ? "Pay someone without a wallet"
          : "Get a Recall ID without a wallet"}
      </summary>
      <p>
        {issuer
          ? "Ask the recipient for their public Recall ID and put it in recipient_address. If they have no ID, you can issue a pass after verifying them through your own records."
          : "Create a private pass here. Give only your public Recall ID to organizers. Reuse the ID to find payouts together. Anyone can link payments to the same ID."}
      </p>
      {issuer && (
        <small>
          Deliver the private pass to that recipient through a verified private
          channel. Anyone who keeps a copy can redeem it. Prefer
          recipient-created IDs.
        </small>
      )}
      {!pair ? (
        <button type="button" className="under" onClick={() => void make()}>
          {issuer ? "Issue a private pass" : "Create my pass"}
        </button>
      ) : (
        <>
          <label>
            Public Recall ID
            <input
              readOnly
              onFocus={(e) => e.target.select()}
              value={pair.id}
            />
          </label>
          <button
            type="button"
            className="under"
            onClick={() => void copy(pair.id, "Recall ID")}
          >
            Copy public ID
          </button>
          <label>
            Private Recall pass
            <input
              readOnly
              autoComplete="off"
              type={reveal ? "text" : "password"}
              onFocus={(e) => e.target.select()}
              value={pair.pass}
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="under"
              onClick={() => void copy(pair.pass, "Private pass")}
            >
              Copy private pass
            </button>
            <button
              type="button"
              className="under"
              onClick={() => show(!reveal)}
            >
              {reveal ? "Hide pass" : "Reveal pass"}
            </button>
          </div>
          <small role="status">{notice}</small>
          <small>
            Save the pass before leaving. Recall cannot recover it. Never paste
            it into a recipient list or share it publicly.
          </small>
          <button
            className="under"
            type="button"
            onClick={() => {
              setPair(null);
              show(false);
            }}
          >
            Clear from screen
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function PassCheck({
  onPass,
  busy,
}: {
  onPass: (p: Inbox | null) => void;
  busy: boolean;
}) {
  const [value, change] = useState("");
  const [error, fail] = useState(false);
  return (
    <form
      className="pass-card"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const id = await unlock(value);
          onPass(id);
          change("");
          fail(false);
        } catch {
          onPass(null);
          fail(true);
        }
      }}
    >
      <label>
        Private Recall pass
        <input
          required
          disabled={busy}
          autoComplete="off"
          type="password"
          value={value}
          placeholder="PASS-…"
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <button className="under" disabled={busy}>
        Check without a wallet
      </button>
      {error && (
        <p role="alert">Use a complete PASS- code, never a wallet secret.</p>
      )}
    </form>
  );
}

function Discovery() {
  const [value, change] = useState("");
  const [result, set] = useState<{
    rows: Hit[];
    identity: string;
    session?: string;
    inbox?: Inbox;
  } | null>(null);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [opened, open] = useState<Hit | null>(null);
  async function search(
    mode: "input" | "connect" | "refresh" | "email",
    verified?: string,
  ) {
    if (busy) return;
    wait(true);
    fail("");
    open(null);
    let message =
      "Enter a valid private Recall pass or public G… address. Never enter a wallet secret.";
    try {
      const session = mode === "refresh" ? result?.session : verified;
      if (session) {
        message =
          "Your email session expired or the ledger is unavailable. Verify your email again.";
        const { ids } = await mailApi<{ ids: string[] }>("list", { session });
        const rows = await discover(ids);
        set({ identity: "Email verified", session, rows });
        change("");
        return;
      }
      const text = value.trim();
      if (mode === "connect")
        message =
          "Connect a funded Testnet wallet or paste a public Stellar address.";
      const inbox =
        mode === "refresh"
          ? result?.inbox
          : mode === "input" && text.startsWith("PASS-")
            ? await unlock(text)
            : undefined;
      const identity =
        mode === "refresh"
          ? result!.identity
          : mode === "connect"
            ? await connect()
            : (inbox?.id ?? text);
      if (!inbox && !validWallet(identity)) throw Error();
      message =
        "Could not check the complete Testnet history. Retry or use the organizer’s link.";
      const rows = await discover(identity);
      set({ identity, rows, inbox });
      change("");
    } catch {
      fail(message);
      if (mode !== "refresh" || result?.session) set(null);
    } finally {
      wait(false);
    }
  }
  if (opened && result)
    return (
      <div className="search-result">
        <WalletPayout
          key={opened.code}
          code={opened.code}
          fromResults
          initialInbox={
            result.session
              ? { id: opened.rows[0].recipient, session: result.session }
              : result.inbox
          }
          onHome={() => {
            open(null);
            void search("refresh");
          }}
        />
      </div>
    );
  return (
    <div className="finder">
      <h2>All unclaimed payouts</h2>
      <p>Search across active payouts. No campaign link needed.</p>
      {!result && !busy && (
        <BookingEmail onVerified={(session) => void search("email", session)} />
      )}
      {!result?.session && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search("input");
          }}
        >
          <label>
            Private Recall pass or public Stellar address
            <input
              required
              type="password"
              disabled={busy}
              placeholder="PASS-… or G…"
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => {
                change(e.target.value);
                set(null);
                fail("");
              }}
            />
          </label>
          <div className="actions">
            <button className="primary" disabled={busy}>
              Find payouts
            </button>
            <button
              className="under"
              type="button"
              disabled={busy}
              onClick={() => void search("connect")}
            >
              Search with wallet
            </button>
          </div>
        </form>
      )}
      {!result?.session && (
        <small>
          Your pass stays in this tab. Never enter a wallet secret. To collect
          XLM, connect a funded Testnet wallet.
        </small>
      )}
      {busy && <p role="status">Checking active payouts on Stellar Testnet…</p>}
      {error && (
        <p className="issue" role="alert">
          {error}
        </p>
      )}
      {result && !busy && !error && (
        <section className="pass-card">
          <small>
            {result.session
              ? "Booking email verified"
              : (result.inbox ? "Pass unlocked" : "Public address") +
                " · " +
                short(result.identity)}
          </small>
          <h2 role="status">
            {result.rows.length
              ? pretty(
                  result.rows
                    .flatMap((h) => h.rows)
                    .reduce((n, r) => n + r.amount, 0n),
                ) + " unclaimed"
              : "No unclaimed payouts"}
          </h2>
          {result.rows.map((hit) => (
            <button
              type="button"
              className="line"
              key={hit.code + hit.rows[0].recipient}
              onClick={() => {
                open(hit);
                window.scrollTo(0, 0);
              }}
            >
              <span>
                Open payout · {hit.code.slice(-8)}
                <small>
                  {short(hit.campaign.sponsor)} · by{" "}
                  {new Date(hit.campaign.deadline * 1000).toLocaleString()}
                </small>
              </span>
              <b>{pretty(hit.rows.reduce((n, r) => n + r.amount, 0n))} ↗</b>
            </button>
          ))}
          <div className="actions">
            <button className="under" onClick={() => void search("refresh")}>
              Refresh results
            </button>
            <button
              className="under"
              onClick={() => {
                if (result.session)
                  void mailApi("logout", { session: result.session }).catch(
                    () => {},
                  );
                set(null);
              }}
            >
              {result.session ? "Sign out of email" : "Clear results"}
            </button>
          </div>
        </section>
      )}
      {!result?.session && <PassMaker />}
    </div>
  );
}

function BookingEmail({
  onVerified,
}: {
  onVerified: (session: string) => void;
}) {
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [challenge, issued] = useState("");
  const [ready, check] = useState<boolean | null>(null),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    void mailApi<{ ready: boolean }>("status")
      .then((r) => check(r.ready))
      .catch(() => check(false));
  }, []);
  async function send(again = false) {
    if (!ready || busy) return;
    wait(true);
    fail("");
    try {
      if (!challenge || again) {
        const value = await mailApi<{ challenge: string }>("start", { email });
        issued(value.challenge);
        setCode("");
      } else {
        const { session } = await mailApi<{ session: string }>("verify", {
          email,
          challenge,
          code,
        });
        setCode("");
        onVerified(session);
      }
    } catch (e) {
      fail(
        e instanceof Error && e.message.startsWith("Email ")
          ? e.message.replace(" No funds have moved.", "")
          : "Unable to verify. Try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="pass-card email-search"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label>
        Booking email
        <input
          type="email"
          required
          autoComplete="email"
          maxLength={80}
          disabled={!ready || busy || !!challenge}
          value={email}
          placeholder="Email used at checkout"
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      {ready === false ? (
        <small role="status">
          Email codes aren’t available yet. You can still search by pass or
          wallet below.
        </small>
      ) : (
        <>
          {challenge ? (
            <>
              <label>
                8-digit code
                <input
                  autoFocus
                  type="text"
                  required
                  pattern="[0-9]{8}"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <small>
                Check your inbox. Your code expires in 10 minutes. Never share
                it.
              </small>
            </>
          ) : (
            <small>
              Use the address your organizer included in the payout. We’ll email
              you a one-time code. No Recall pass required.
            </small>
          )}
          <div className="actions">
            <button className="primary" disabled={busy || !ready}>
              {busy
                ? "Please wait…"
                : challenge
                  ? "Verify and find payouts"
                  : "Email me a code"}
            </button>
            {challenge && (
              <>
                <button
                  type="button"
                  className="under"
                  disabled={busy}
                  onClick={() => void send(true)}
                >
                  Resend code
                </button>
                <button
                  type="button"
                  className="under"
                  disabled={busy}
                  onClick={() => {
                    issued("");
                    setCode("");
                    fail("");
                  }}
                >
                  Change email
                </button>
              </>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="issue">
          {error}
        </p>
      )}
    </form>
  );
}
