"use client";

import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { formatStroops } from "@recall/domain";
import { campaignTitle, organizerApi, OrganizerError } from "./organizer-api";
import { fundingHash, historyRows } from "./wallet-history";
import { Engraving } from "./payout-art";
import { exportAllocations, exportCampaigns } from "./organizer-csv";
import { useOrganizerReturn } from "./organizer-return";

export type Allocation = { id: string; amount: string; status: "paid" | "claimable" | "expired" | "returned" };
type Ledger = {
  funded: string;
  paid: string;
  remaining: string;
  returned: string;
  claimable: string | null;
  recoverable: string | null;
  deadline: number;
  state: "claimable" | "expired" | "paid" | "returned";
  ledger: number;
  allocations: Allocation[];
};
export type Campaign = {
  id: string;
  code: string;
  title: string;
  status: "fresh" | "stale" | "unknown";
  attachedAt: number | null;
  fundedAt: number | null;
  fundingHash: string | null;
  lastSync: number | null;
  ledgerTime: number | null;
  ledger: Ledger | null;
};
type Page = { campaigns: Campaign[]; next: string | null };
type Reconciliation = { campaign?: Campaign; status?: "pending" | "unknown" };

const pageSize = 8;
const url = (id: string) => id ? "/organizer?campaign=" + encodeURIComponent(id) : "/organizer";
const claimPath = (code: string) => "/?payout=" + encodeURIComponent(code);
const explorer = "https://stellar.expert/explorer/testnet/";
const integerFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimalMark = new Intl.NumberFormat().formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
function amountParts(value: string | bigint) {
  const [whole, fraction] = formatStroops(value).split(".");
  return [integerFormat.format(BigInt(whole)), fraction ? decimalMark + fraction : ""] as const;
}
const xlm = (value: string | bigint) => amountParts(value).join("") + " XLM";
function Amount({ value }: { value: string | bigint }) {
  const [whole, fraction] = amountParts(value);
  return <><span className="organizer-amount-part">{whole}</span>
    {fraction && <span className="organizer-amount-part">{fraction}</span>} <small>XLM</small></>;
}
const date = (value: number) => new Date(value * 1000).toLocaleString(undefined, { dateStyle: "medium" });
const timestamp = (value: number) => new Date(value * 1000).toLocaleString(undefined, { timeZoneName: "short" });
const title = (campaign: Campaign) => campaign.title || "Testnet payout";
const labels = {
  claimable: "Open for claims",
  expired: "Expired",
  paid: "Paid in full",
  returned: "Funds returned",
  stale: "Sync needed",
  unknown: "Status unknown",
};
const allocationLabels = { paid: "Paid", claimable: "Unclaimed", expired: "Expired", returned: "Returned" };
const money = [
  ["funded", "Funded"],
  ["paid", "Claimed"],
  ["remaining", "Outstanding"],
  ["returned", "Returned"],
] as const;

function campaignStatus(row: Campaign, now: number) {
  if (!row.ledger || row.status === "unknown") return "unknown";
  const crossedDeadline = !!row.ledgerTime && row.ledgerTime < row.ledger.deadline && now >= row.ledger.deadline;
  if (row.status === "stale" || !row.lastSync || now - row.lastSync > 60 || crossedDeadline) return "stale";
  return row.ledger.state;
}

function assertOwner(rows: Campaign[], wallet: string) {
  if (rows.some((row) => !row.code.startsWith(wallet + "."))) {
    throw new OrganizerError("Your organizer session changed. Sign in again.", 401);
  }
}

function Status({ state }: { state: keyof typeof labels }) {
  return <span className="organizer-state" data-state={state}>{labels[state]}</span>;
}

function Balances({ values, detail = false }: { values: (string | bigint)[] | null; detail?: boolean }) {
  const precise = values?.some((value) => formatStroops(value).length > 14);
  return <dl className={"organizer-money" + (detail ? " organizer-detail-money" : "")} data-precise={precise}>
    {money.map(([key, label], index) => <div key={key}><dt>{label}</dt><dd>
      {values ? <Amount value={values[index]} /> : "—"}
    </dd></div>)}
  </dl>;
}

function CampaignDetail({ row, state, busy, online, wallet, onExpired, refresh, refreshSnapshot }: {
  row: Campaign;
  state: keyof typeof labels;
  busy: boolean;
  online: boolean;
  wallet: string;
  onExpired: () => void;
  refresh: () => void;
  refreshSnapshot: (signal: AbortSignal) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [allocationFilter, setAllocationFilter] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [showLink, setShowLink] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const recovery = useOrganizerReturn(row.code, wallet, onExpired, refreshSnapshot);
  const returnHash = recovery.saved?.confirmed ? recovery.saved.report.hash : "";
  const link = location.origin + claimPath(row.code);
  const ledger = row.ledger;
  const snapshotOnly = state === "stale" || state === "unknown";
  const canReturn = state === "expired" && !!ledger?.recoverable && BigInt(ledger.recoverable) > 0n;
  const allocations = ledger?.allocations.filter((entry) => entry.id.includes(search.trim().toLowerCase()) &&
    (!allocationFilter || (allocationFilter === "unpaid" ? entry.status !== "paid" : entry.status === "paid"))) ?? [];
  const filtered = !!(search.trim() || allocationFilter);
  useEffect(() => {
    if (preview !== null) previewHeading.current?.focus();
  }, [preview]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus("Claim link copied.");
    } catch {
      setShowLink(true);
      setCopyStatus("Select and copy the claim link below.");
    }
  }

  return (
    <>
      <div className="organizer-detail-toolbar">
        <Status state={state} />
        <div className="organizer-actions">
          <button className="primary" onClick={() => void copy()}>Copy claim link</button>
          <button className="secondary" disabled={busy || !!recovery.progress} onClick={refresh}>Refresh ledger</button>
          <a className="under" href={claimPath(row.code)}>Open claim page</a>
          <button className="under" onClick={() => exportCampaigns([row], () => state, "campaign", returnHash)}>Export campaign CSV</button>
        </div>
      </div>
      <p className="organizer-feedback" role="status">{copyStatus}</p>
      {showLink && <label className="organizer-copy">Claim link
        <input readOnly value={link} onFocus={(event) => event.target.select()} />
      </label>}
      {snapshotOnly && <p className="organizer-notice">
        {ledger ? "Showing the last verified snapshot. Current balances and unclaimed statuses may have changed."
          : "A verified ledger snapshot is unavailable. Refresh to try again."}
      </p>}
      {ledger && <Balances values={money.map(([field]) => ledger[field])} detail />}
      <section className="organizer-proof" aria-labelledby="organizer-proof-title">
        <h2 id="organizer-proof-title">Ledger verification</h2>
        <dl>
          <div><dt>Last verified</dt><dd>{row.lastSync ? timestamp(row.lastSync) : "Unavailable"}</dd></div>
          <div><dt>Funded</dt><dd>{row.fundedAt ? timestamp(row.fundedAt) : "Funding time unavailable"}</dd></div>
          {ledger && <div><dt>Claim deadline</dt><dd>{timestamp(ledger.deadline)}</dd></div>}
          <div><dt>Funding transaction</dt><dd>{row.fundingHash
            ? <a className="under" href={explorer + "tx/" + row.fundingHash} target="_blank" rel="noreferrer">Verify funding ↗</a>
            : "Hash unavailable"}</dd></div>
          {ledger && <div><dt>Verified ledger</dt><dd>
            <a className="under" href={explorer + "ledger/" + ledger.ledger} target="_blank" rel="noreferrer">Ledger {ledger.ledger} ↗</a>
          </dd></div>}
          {!snapshotOnly && ledger && ledger.claimable !== null &&
            <div><dt>Currently claimable</dt><dd>{xlm(ledger.claimable)}</dd></div>}
          {!snapshotOnly && ledger && ledger.recoverable !== null &&
            <div><dt>Recoverable after expiry</dt><dd>{xlm(ledger.recoverable)}</dd></div>}
        </dl>
      </section>
      {ledger && <section className="organizer-proof" aria-labelledby="organizer-return-title">
        <h2 id="organizer-return-title">Expired balance return</h2>
        {returnHash && <a className="under" href={explorer + "tx/" + returnHash} target="_blank" rel="noreferrer">Verify return transaction ↗</a>}
        {recovery.saved && !returnHash ? (
          <>
            <p>Check the submitted transaction before attempting another return.</p>
            <button className="secondary" disabled={busy || !!recovery.progress || !online}
              onClick={() => void recovery.run()}>Check return confirmation</button>
          </>
        ) : ledger.state === "returned" ? <p>The unclaimed balance has been returned to the sponsor.</p>
          : ledger.state === "paid" ? <p>All allocations were paid.</p>
          : returnHash ? <p>Refresh the ledger to update the outstanding balance.</p>
          : <>
            {!canReturn && <p>{snapshotOnly ? "Refresh the ledger to check the recoverable balance." :
              "Unclaimed funds can be returned after the claim deadline."}</p>}
            {preview === null ? <button className="secondary" ref={reviewButton} disabled={!canReturn || busy || !online}
              onClick={() => setPreview(ledger.recoverable)}>Review return</button> : (
              <div className="organizer-return-preview">
                <h3 ref={previewHeading} tabIndex={-1}>Return {xlm(preview)} on Stellar Testnet</h3>
                <p>Destination is the funding wallet <code>{wallet}</code>. Varial will show the transaction fee and ask you to approve.</p>
                {canReturn && preview !== ledger.recoverable && <p>The recoverable balance changed. Cancel and review the updated amount.</p>}
                <div className="organizer-actions">
                  <button className="primary" disabled={!canReturn || preview !== ledger.recoverable || busy || !!recovery.progress || !online}
                    onClick={() => void recovery.run(preview)}>Continue to Varial</button>
                  <button className="secondary" disabled={!!recovery.progress} onClick={() => {
                    setPreview(null);
                    requestAnimationFrame(() => reviewButton.current?.focus());
                  }}>Cancel review</button>
                </div>
              </div>
            )}
          </>}
        <p className="organizer-feedback" role="status">{recovery.progress || recovery.notice}</p>
        {recovery.error && <p className="issue" role="alert">{recovery.error}</p>}
      </section>}
      {ledger && <section className="organizer-history" aria-labelledby="organizer-allocations">
        <div className="organizer-section-head">
          <div>
            <h2 id="organizer-allocations">Recipient allocations</h2>
            <p>{ledger.allocations.filter((entry) => entry.status === "paid").length} of {ledger.allocations.length} paid</p>
          </div>
        </div>
        <p>Funded allocations are fixed. Check the original list and ledger before funding a separate correction.</p>
        <div className="organizer-actions organizer-allocation-filters">
          <label>Find by public allocation ID
            <input type="search" name="allocation" value={search} onChange={(event) => setSearch(event.target.value)}
              autoComplete="off" spellCheck={false} maxLength={64} placeholder="Search allocation IDs" />
          </label>
          <label>Allocation status
            <select name="allocation-status" value={allocationFilter} onChange={(event) => setAllocationFilter(event.target.value)}>
              <option value="">All allocations</option>
              <option value="unpaid">Unpaid</option>
              <option value="paid">Paid</option>
            </select>
          </label>
          <button className="secondary" disabled={!allocations.length}
            onClick={() => exportAllocations(row, allocations, filtered, state)}>
            {filtered ? "Export filtered allocations CSV" : "Export allocations CSV"}
          </button>
        </div>
        {!allocations.length && <p role="status">No allocations match these filters.</p>}
        <ul className="organizer-allocations">
          {allocations.map((entry) => <li key={entry.id}>
            <div className="organizer-allocation-row">
              <code>{entry.id}</code>
              <strong>{xlm(entry.amount)}</strong>
              <span>{allocationLabels[entry.status]}</span>
            </div>
            {entry.status === "paid" && <details className="organizer-receipt">
              <summary>View paid receipt <span className="organizer-sr">for allocation ending {entry.id.slice(-8)}</span></summary>
              <dl>
                <div><dt>Claimed</dt><dd>{xlm(entry.amount)}</dd></div>
                <div><dt>Network</dt><dd>Stellar Testnet</dd></div>
                <div><dt>Campaign ID</dt><dd><code>{row.id}</code></dd></div>
                <div><dt>Allocation ID</dt><dd><code>{entry.id}</code></dd></div>
                <div><dt>Paid status verified at</dt><dd>{row.lastSync ? timestamp(row.lastSync) : "Unavailable"}</dd></div>
                <div><dt>Claim transaction</dt><dd>Hash unavailable</dd></div>
              </dl>
            </details>}
          </li>)}
        </ul>
      </section>}
    </>
  );
}

export default function OrganizerCampaigns({ wallet, name, onExpired, children }: {
  wallet: string;
  name: string;
  onExpired: () => void;
  children: ReactNode;
}) {
  const [local] = useState(() => typeof window === "undefined" ? [] :
    historyRows().filter((row) => row.code.startsWith(wallet + ".")));
  const [selected, setSelected] = useState("");
  const [code, setCode] = useState("");
  const [rows, setRows] = useState<Campaign[] | null>(null);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [range, setRange] = useState("");
  const [sort, setSort] = useState("recent");
  const [id, setId] = useState(() => typeof window === "undefined" ? "" :
    new URLSearchParams(location.search).get("campaign") || "");
  const [detail, setDetail] = useState<Campaign | null>(null);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [listVersion, reloadList] = useState(0);
  const [detailVersion, reloadDetail] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(!!id);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const heading = useRef<HTMLHeadingElement>(null);
  const action = useRef<AbortController | null>(null);

  useEffect(() => {
    const sync = () => {
      setNow(Math.floor(Date.now() / 1000));
      setOnline(navigator.onLine);
    };
    const readRoute = () => {
      setId(new URLSearchParams(location.search).get("campaign") || "");
      setNotice("");
      setError("");
      action.current?.abort();
      heading.current?.focus();
    };
    const timer = window.setInterval(sync, 5000);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    window.addEventListener("popstate", readRoute);
    return () => {
      action.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
      window.removeEventListener("popstate", readRoute);
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    async function list() {
      setLoadingList(true);
      setListError("");
      try {
        const all: Campaign[] = [];
        let next: string | null = null;
        do {
          const route = next ? "campaigns?after=" + encodeURIComponent(next) : "campaigns";
          const batch: Page = await organizerApi<Page>(route, undefined, request.signal);
          assertOwner(batch.campaigns, wallet);
          all.push(...batch.campaigns);
          next = batch.next;
        } while (next);
        if (!request.signal.aborted) setRows(all);
      } catch (cause) {
        if (request.signal.aborted) return;
        if (cause instanceof OrganizerError && cause.status === 401) onExpired();
        else setListError(problem(cause));
      } finally {
        if (!request.signal.aborted) setLoadingList(false);
      }
    }
    void list();
    return () => request.abort();
  }, [wallet, onExpired, listVersion]);

  useEffect(() => {
    if (!id) return;
    const request = new AbortController();
    async function get() {
      setLoadingDetail(true);
      setDetailError("");
      try {
        if (!/^[a-f0-9]{64}$/.test(id)) throw new OrganizerError("Campaign unavailable.", 404);
        const { campaign } = await organizerApi<{ campaign: Campaign }>("campaign?id=" + id, undefined, request.signal);
        assertOwner([campaign], wallet);
        if (!request.signal.aborted) setDetail(campaign);
      } catch (cause) {
        if (request.signal.aborted) return;
        if (cause instanceof OrganizerError && cause.status === 401) onExpired();
        else setDetailError(problem(cause));
      } finally {
        if (!request.signal.aborted) setLoadingDetail(false);
      }
    }
    void get();
    return () => request.abort();
  }, [id, wallet, onExpired, detailVersion]);

  function navigate(id: string, event?: MouseEvent<HTMLAnchorElement>) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    if (event) {
      action.current?.abort();
      setNotice("");
    }
    history.pushState(null, "", url(id));
    setDetail(null);
    setDetailError("");
    setLoadingDetail(!!id);
    setId(id);
    setError("");
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function run(label: string, job: (signal: AbortSignal) => Promise<void>) {
    if (action.current) return;
    const request = new AbortController();
    action.current = request;
    setBusy(label);
    setNotice("");
    setError("");
    try {
      await job(request.signal);
    } catch (cause) {
      if (request.signal.aborted) return;
      if (cause instanceof OrganizerError && cause.status === 401) onExpired();
      else setError(problem(cause));
    } finally {
      action.current = null;
      setBusy("");
    }
  }

  function importCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("Checking campaign on Testnet…", async (signal) => {
      const input = code.trim();
      let recoveryCode: string | null = input;
      if (input.includes("://")) {
        try { recoveryCode = new URL(input).searchParams.get("payout"); }
        catch { recoveryCode = null; }
      }
      if (!recoveryCode || !/^G[A-Z2-7]{55}\.[a-f0-9]{64}$/.test(recoveryCode)) {
        throw new OrganizerError("Enter the complete Testnet payout code or link.", 400);
      }
      const record = local.find((entry) => entry.code === selected && entry.code === recoveryCode);
      const result = await organizerApi<Reconciliation>("attach-campaign", {
        network: "testnet", code: recoveryCode, hash: record && fundingHash(record),
        title: record && campaignTitle(record.title),
      }, signal);
      if (signal.aborted) return;
      if (!result.campaign) {
        setNotice(result.status === "pending"
          ? "Confirmation is pending. Retry later or paste the recovery code to verify directly against the ledger."
          : "Funding could not be verified. Keep the recovery code and retry.");
        return;
      }
      assertOwner([result.campaign], wallet);
      navigate(result.campaign.id);
      setCode("");
      setSelected("");
      setNotice("Campaign saved to your account.");
      reloadList((value) => value + 1);
    });
  }

  async function refreshSnapshot(row: Campaign, signal: AbortSignal) {
    const { campaign } = await organizerApi<Reconciliation>("refresh-campaign", { id: row.id, network: "testnet" }, signal);
    if (signal.aborted) return;
    if (!campaign) throw new OrganizerError("Ledger unavailable. Retry refresh.", 503);
    assertOwner([campaign], wallet);
    setDetail(campaign);
    setRows((previous) => previous?.map((entry) => entry.id === campaign.id ? campaign : entry) ?? null);
    setNow(Math.floor(Date.now() / 1000));
    setNotice(campaign.status === "fresh" ? "Ledger refreshed." : "Testnet is unavailable. The last verified snapshot is shown.");
  }

  const focused = detail?.id === id ? detail : null;
  const verified = rows?.flatMap((row) => row.ledger ? [row.ledger] : []) ?? [];
  const allocationCount = verified.reduce((count, ledger) => count + ledger.allocations.length, 0);
  const paidCount = verified.reduce((count, ledger) => count + ledger.allocations.filter((entry) => entry.status === "paid").length, 0);
  const staleCount = rows?.filter((row) => campaignStatus(row, now) === "stale").length ?? 0;
  const filtered = (rows ?? []).filter((row) => {
    const term = query.trim().toLowerCase();
    return (!term || title(row).toLowerCase().includes(term) || row.id.includes(term)) &&
      (!status || campaignStatus(row, now) === status) &&
      (!range || (row.fundedAt !== null && row.fundedAt >= now - 86400 * Number(range)));
  }).sort((a, b) => {
    if (sort === "title") return title(a).localeCompare(title(b)) || a.id.localeCompare(b.id);
    if (sort === "funded") {
      const amountA = a.ledger ? BigInt(a.ledger.funded) : -1n;
      const amountB = b.ledger ? BigInt(b.ledger.funded) : -1n;
      if (amountA !== amountB) return amountA > amountB ? -1 : 1;
    }
    const difference = (b.fundedAt ?? b.attachedAt ?? 0) - (a.fundedAt ?? a.attachedAt ?? 0);
    return (sort === "oldest" ? -difference : difference) || a.id.localeCompare(b.id);
  });
  const pageCount = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const start = currentPage * pageSize;
  const hasFilters = !!(query || status || range);

  return (
    <>
      {id && <a className="organizer-back under" href={url("")} onClick={(event) => navigate("", event)}>← Campaigns</a>}
      <div className={"organizer-hero" + (id ? " organizer-hero-detail" : "")}>
        <div>
          <span className="organizer-network">Stellar Testnet</span>
          <h1 ref={heading} tabIndex={-1}>{id ? focused ? title(focused) : "Campaign details" :
            <>Payout <em>campaigns</em></>}</h1>
          {!id && name && <p className="organizer-owner">{name}</p>}
          {focused && <p className="organizer-owner">Campaign <code>{focused.id.slice(-8)}</code></p>}
        </div>
        {!id && <a className="primary" href="/organizer/new">Create a payout <span aria-hidden="true">→</span></a>}
        <Engraving />
      </div>
      {!online && <p className="organizer-notice" role="status">You’re offline. Reconnect to update or retry.</p>}
      <p className="organizer-feedback" role="status">{busy || notice || (id && loadingDetail ? "Opening campaign…" :
        !id && loadingList ? "Loading campaign history…" : "")}</p>
      {error && <p role="alert" className="issue">{error}</p>}
      {id ? (
        <>
          {detailError && <div className="organizer-error" role="alert">
            <p>{detailError}</p>
            <button className="secondary" disabled={loadingDetail} onClick={() => reloadDetail((value) => value + 1)}>Retry details</button>
          </div>}
          {focused && <CampaignDetail key={focused.id} row={focused} state={campaignStatus(focused, now)}
            wallet={wallet} onExpired={onExpired} online={online} busy={!!busy}
            refresh={() => void run("Refreshing from Testnet…", (signal) => refreshSnapshot(focused, signal))}
            refreshSnapshot={(signal) => refreshSnapshot(focused, signal)} />}
        </>
      ) : (
        <>
          <section className="organizer-overview" aria-labelledby="organizer-overview">
            <div className="organizer-section-head">
              <h2 id="organizer-overview">Ledger overview</h2>
              <span>All attached campaigns</span>
            </div>
            <Balances values={rows && (verified.length || !rows.length) ? money.map(([field]) =>
              verified.reduce((total, ledger) => total + BigInt(ledger[field]), 0n)) : null} />
            {rows && <div className="organizer-counts">
              <span><b>{rows.length}</b> {rows.length === 1 ? "campaign" : "campaigns"}</span>
              <span><b>{allocationCount}</b> allocations verified</span>
              <span><b>{paidCount}</b> {paidCount === 1 ? "claim" : "claims"} verified</span>
              {staleCount > 0 && <span className="organizer-notice">{staleCount} {staleCount === 1 ? "campaign needs" : "campaigns need"} sync. Totals include last verified balances.</span>}
              {rows.length > verified.length && <span className="organizer-notice">{rows.length - verified.length} without a verified snapshot.</span>}
            </div>}
          </section>
          <section className="organizer-history" aria-labelledby="organizer-campaigns-title">
            <div className="organizer-section-head">
              <h2 id="organizer-campaigns-title">Campaign history</h2>
              <div className="organizer-actions">
                <button className="under" disabled={loadingList} onClick={() => reloadList((value) => value + 1)}>
                  {listError ? "Retry history" : "Reload history"}
                </button>
                {!!filtered.length && <button className="secondary" disabled={loadingList}
                  onClick={() => exportCampaigns(filtered, (row) => campaignStatus(row, now), hasFilters ? "filtered" : "all")}>
                  {hasFilters ? "Export filtered campaigns CSV" : "Export campaigns CSV"}
                </button>}
              </div>
            </div>
            {listError && <p className="issue" role="alert">{listError}{rows && " Showing the previously loaded history."}</p>}
            {!!rows?.length && <div className="organizer-filters">
              <label>Search campaigns
                <input type="search" name="campaign-search" autoComplete="off" placeholder="Name or ID" value={query} maxLength={80}
                  onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
              </label>
              <label>Status
                  <select name="status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
                  <option value="">All statuses</option>
                  {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label>Funding date
                <select name="date-range" value={range} onChange={(event) => { setRange(event.target.value); setPage(0); }}>
                  <option value="">Any date</option>
                  {[7, 30, 90].map((days) => <option value={days} key={days}>Last {days} days</option>)}
                </select>
              </label>
              <label>Sort by
                <select name="sort" value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }}>
                  <option value="recent">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="title">Campaign name</option>
                  <option value="funded">Highest funded</option>
                </select>
              </label>
            </div>}
            {rows?.length === 0 && <p className="organizer-empty">No campaigns attached to this wallet yet. Create a payout or import an existing one below.</p>}
            {!!rows?.length && !filtered.length && <div className="organizer-empty">
              <p role="status">No campaigns match these filters.</p>
              {hasFilters && <button className="under" onClick={() => { setQuery(""); setStatus(""); setRange(""); setPage(0); }}>
                Clear filters
              </button>}
            </div>}
            {!!filtered.length && <>
              <table className="organizer-table" aria-label="Campaign history">
                <thead><tr><th scope="col">Campaign</th><th scope="col">Status</th><th scope="col">Funded on</th><th scope="col">Funded amount</th></tr></thead>
                <tbody>{filtered.slice(start, start + pageSize).map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      <a href={url(row.id)} onClick={(event) => navigate(row.id, event)}>{title(row)}</a>
                      <code>{row.id.slice(-8)}</code>
                    </th>
                    <td><Status state={campaignStatus(row, now)} /></td>
                    <td><span className="organizer-mobile-label">Funded on </span>{row.fundedAt ? date(row.fundedAt) : "Date unavailable"}</td>
                    <td><span className="organizer-mobile-label">Funded </span>{row.ledger ? <Amount value={row.ledger.funded} /> : "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
              <div className="organizer-pagination">
                <span role="status">{start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}</span>
                {pageCount > 1 && <div className="organizer-actions">
                  <button className="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
                  <button className="secondary" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
                </div>}
              </div>
            </>}
          </section>
          <details className="organizer-disclosure">
            <summary>Import a funded payout</summary>
            <form className="organizer-form" onSubmit={importCampaign}>
              {local.length > 0 && <label>Import from this browser
                <select value={selected} disabled={!!busy} onChange={(event) => {
                  setSelected(event.target.value);
                  setCode(event.target.value);
                }}>
                  <option value="">Choose a payout</option>
                  {local.map((row) => <option key={row.code} value={row.code}>
                    {row.title || "Testnet payout"} · {row.code.slice(-8)}
                  </option>)}
                </select>
              </label>}
              <label>Testnet recovery code or link
                <input name="recovery-code" required autoComplete="off" spellCheck={false} maxLength={350} value={code} disabled={!!busy}
                  onChange={(event) => { setSelected(""); setCode(event.target.value); }} />
              </label>
              <button className="secondary" disabled={!!busy}>Verify and import</button>
            </form>
          </details>
        </>
      )}
      {children}
    </>
  );
}

function problem(cause: unknown) {
  if (!navigator.onLine) return "You’re offline. Reconnect and retry.";
  return cause instanceof OrganizerError ? cause.message : "Could not reach Recall. Check your connection and retry.";
}
