"use client";

import Link from "next/link";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ImportRow } from "@recall/domain";
import validFixture from "../../../../fixtures/northlight-valid.json";
import invalidFixture from "../../../../fixtures/northlight-invalid.json";
import { amount, deadlineLabel, parseCsv, readableError, rowTotal, validateImportRows, type CampaignLedger, type CampaignPreview } from "@/lib/organizer-ui";

type Source = "fixture" | "test" | "upload";
type ApiError = { error?: string };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const value = await response.json() as T & ApiError;
  if (!response.ok) throw new Error(value.error ?? "storage_unavailable");
  return value;
}

function allocationName(orderId: string): string {
  return ({ "V-01": "Ada", "P-02": "Jin", "V-03": "Sol" } as Record<string, string>)[orderId] ?? "Sample recipient";
}

function formatAddress(value: string): string { return `${value.slice(0, 6)}...${value.slice(-5)}`; }

export function CampaignSetup() {
  const router = useRouter();
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [source, setSource] = useState<Source>("fixture");
  const [rows, setRows] = useState<ImportRow[]>(validFixture.rows);
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const [ledger, setLedger] = useState<CampaignLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileMessage, setFileMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      const id = window.sessionStorage.getItem("recallCampaignId");
      if (!id) {
        if (!cancelled) { setError("session_required"); setLoading(false); }
        return;
      }
      if (!cancelled) setCampaignId(id);
      try {
        const campaign = await requestJson<CampaignLedger>(`/api/campaigns/${id}`);
        if (!cancelled) {
          setLedger(campaign);
          if (campaign.state !== "draft") router.replace(`/campaigns/${id}`);
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "storage_unavailable");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initialize();
    return () => { cancelled = true; };
  }, [router]);

  const rowIssues = useMemo(() => source === "fixture" ? [] : validateImportRows(rows), [rows, source]);

  function chooseFixture() {
    setSource("fixture"); setRows(validFixture.rows); setPreview(null); setFileMessage(null); setError(null); setConfirmed(false);
  }

  function chooseValidationSample() {
    setSource("test"); setRows(invalidFixture.rows); setPreview(null); setFileMessage(null); setError(null); setConfirmed(false);
  }

  async function readCsv(file?: File) {
    if (!file) return;
    setError(null); setPreview(null); setConfirmed(false);
    if (file.size > 200_000) {
      setSource("upload"); setRows([]); setFileMessage("This sample file is too large. Choose a CSV under 200 KB."); return;
    }
    try {
      const parsed = parseCsv(await file.text());
      setSource("upload"); setRows(parsed.rows); setFileMessage(parsed.error);
    } catch {
      setSource("upload"); setRows([]); setFileMessage("The selected CSV could not be read. Choose it again or use the sample download.");
    }
  }

  function editRow(index: number, field: keyof ImportRow, value: string) {
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
    setPreview(null); setConfirmed(false); setError(null);
  }

  async function reviewAllocations() {
    if (!campaignId) return;
    setWorking(true); setError(null); setPreview(null); setConfirmed(false);
    if (source !== "fixture") {
      const nextIssues = validateImportRows(rows);
      if (fileMessage || nextIssues.length) { setWorking(false); return; }
    }
    try {
      const result = source === "fixture"
        ? await requestJson<CampaignPreview>("/api/campaigns/preview", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fixture: "northlight" }),
          })
        : await requestJson<CampaignPreview>("/api/campaigns/preview", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows }),
          });
      setPreview(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
    } finally {
      setWorking(false);
    }
  }

  async function activateFixture() {
    if (!campaignId || !preview?.canActivate || !confirmed) return;
    setWorking(true); setError(null);
    try {
      const operation = await requestJson<CampaignLedger["operations"][number]>("/api/campaigns/activate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, fixture: "northlight" }),
      });
      if (operation.state === "failed") throw new Error(operation.error ?? "storage_unavailable");
      router.push(`/campaigns/${campaignId}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
      setWorking(false);
    }
  }

  function downloadCsv() {
    const header = "seller_id,order_id,recipient_address,amount_xlm";
    const lines = validFixture.rows.map((row) => [row.seller_id, row.order_id, row.recipient_address, row.amount_xlm].join(","));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([[header, ...lines].join("\n")], { type: "text/csv" }));
    link.download = "northlight-synthetic-orders.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const allIssues = fileMessage ? [{ row: null, field: "file", code: "invalid_csv", message: fileMessage }] : rowIssues;
  if (loading) return <main className="flow-shell"><div className="flow-loading" role="status">Loading fixture session   -   </div></main>;
  if (error === "session_required" && !ledger) {
    return <main className="flow-shell"><header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><Link className="flow-back" href="/demo">Start a fixture</Link></header><section className="flow-empty"><p className="flow-kicker"><span /> FIXTURE SESSION</p><h1>Start an organizer session to continue.</h1><Link className="flow-primary flow-button-link" href="/demo">Choose fixture mode <span>   -      -   </span></Link></section></main>;
  }
  if (!ledger || !campaignId) return <main className="flow-shell"><p className="flow-error" role="alert">{readableError(error ?? "storage_unavailable")}</p><Link href="/demo">Return to fixture setup</Link></main>;

  const live = ledger.mode === "testnet";
  return (
    <main className="flow-shell">
      <header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><nav className="flow-nav" aria-label="Organizer navigation"><Link href="/campaigns/new" aria-current="page">Campaign setup</Link><span>{live ? "Local Testnet / synthetic orders" : "Illustrative fixture"}</span></nav><Link className="flow-back" href="/demo">New session</Link></header>
      <div className="flow-content">
        <div className="flow-heading-row"><div><p className="flow-kicker"><span /> ORGANIZER / CAMPAIGN SETUP</p><h1>Check the <em>allocations.</em></h1><p className="flow-lede">Review the order list and total before the sample campaign is activated.</p></div><div className="flow-status-pill"><span /> Draft / {live ? "Testnet" : "fixture"}</div></div>
        <ol className="setup-steps" aria-label="Campaign setup progress"><li aria-current={preview ? undefined : "step"}><b>01</b><span>Import</span></li><li aria-current={preview ? "step" : undefined}><b>02</b><span>Review</span></li><li><b>03</b><span>Activate</span></li><li><b>04</b><span>Ledger</span></li></ol>

        <section className="setup-grid">
          <div className="setup-main">
            <section className="flow-panel source-panel" aria-labelledby="source-title">
              <div className="panel-heading"><div><p className="flow-step">01 <span>Order source</span></p><h2 id="source-title">Choose a sample or import a CSV.</h2></div><button type="button" className="quiet-action" onClick={downloadCsv}>Download CSV sample <span aria-hidden="true">&gt;</span></button></div>
              <div className="source-options" role="group" aria-label="Order source">
                <button type="button" className={`source-option${source === "fixture" ? " is-selected" : ""}`} aria-pressed={source === "fixture"} onClick={chooseFixture}><span className="source-number">A</span><span><b>Northlight fixture</b><small>Allowlisted    -    3 orders    -    activation available</small></span><span className="source-radio" aria-hidden="true" /></button>
                <button type="button" className={`source-option${source === "test" ? " is-selected" : ""}`} aria-pressed={source === "test"} onClick={chooseValidationSample}><span className="source-number">B</span><span><b>Validation sample</b><small>Duplicate order    -    amount precision error</small></span><span className="source-radio" aria-hidden="true" /></button>
              </div>
              <label className="file-picker">Import synthetic CSV <input type="file" accept=".csv,text/csv" onChange={(event) => void readCsv(event.currentTarget.files?.[0])} /><small>Preview only    -    up to 10 rows    -    200 KB max</small></label>
              {source !== "fixture" && rows.length > 0 && <div className="import-table-wrap"><table className="import-table"><caption>Imported rows    -    edit values to resolve issues</caption><thead><tr><th scope="col">Seller ID</th><th scope="col">Order ID</th><th scope="col">Recipient address</th><th scope="col">Amount    -    XLM</th></tr></thead><tbody>{rows.map((row, index) => <tr key={`${index}-${row.order_id}`}><td><input aria-label={`Row ${index + 2} seller ID`} value={row.seller_id} onChange={(event) => editRow(index, "seller_id", event.target.value)} /></td><td><input aria-label={`Row ${index + 2} order ID`} value={row.order_id} onChange={(event) => editRow(index, "order_id", event.target.value)} /></td><td><input aria-label={`Row ${index + 2} recipient address`} value={row.recipient_address} onChange={(event) => editRow(index, "recipient_address", event.target.value)} /></td><td><input aria-label={`Row ${index + 2} amount in XLM`} inputMode="decimal" value={row.amount_xlm} onChange={(event) => editRow(index, "amount_xlm", event.target.value)} /></td></tr>)}</tbody></table></div>}
              {source !== "fixture" && <section className={`error-table${allIssues.length ? " has-errors" : ""}`} aria-labelledby="errors-title"><div><h3 id="errors-title">Validation</h3><span>{allIssues.length ? `${allIssues.length} issue${allIssues.length === 1 ? "" : "s"}` : "No issues"}</span></div>{allIssues.length ? <table><thead><tr><th scope="col">Row</th><th scope="col">Field</th><th scope="col">Issue</th></tr></thead><tbody>{allIssues.map((issue, index) => <tr key={`${issue.code}-${issue.row}-${index}`}><td>{issue.row ?? "File"}</td><td>{issue.field}</td><td>{issue.message}</td></tr>)}</tbody></table> : <p>All rows are valid. Custom uploads stay preview-only.</p>}</section>}
              {error && <p className="flow-error" role="alert">{readableError(error)}</p>}
            </section>

            {preview && <section className="flow-panel review-panel" aria-labelledby="review-title"><div className="panel-heading"><div><p className="flow-step">02 <span>Review</span></p><h2 id="review-title">{preview.canActivate ? "Confirm the campaign total." : "Preview only."}</h2></div><span className="review-mark" aria-label="Review ready"></span></div><p className="review-copy">{preview.canActivate ? live ? "The local sponsor will fund these test accounts on Stellar Testnet." : "This activation is illustrative." : "These custom rows passed validation. Public uploads cannot activate a campaign."}</p><div className="review-summary"><div><span>Asset</span><b>{preview.asset}  / {live ? "Testnet" : "fixture"} / no cash value</b></div><div><span>Claim cutoff</span><b>{deadlineLabel(preview.deadline)}</b></div><div><span>Orders</span><b>{preview.allocations.length}</b></div></div><AllocationTable rows={preview.allocations} aliases={preview.canActivate} /><div className="review-total"><span>Campaign total</span><b>{amount(preview.totalStroops)} <small>XLM</small></b></div>{preview.allocations.map(row => <p className="review-address" key={row.orderId}>{row.orderId} / {amount(row.amountStroops)} XLM<br />{row.recipientAddress}</p>)}{preview.canActivate ? <label className="confirm-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>I reviewed the three sample orders and the 170 XLM total.</span></label> : <p className="preview-only-note">Preview-only uploads are not saved and cannot be activated.</p>}{error && <p className="flow-error" role="alert">{readableError(error)}</p>}</section>}
          </div>

          <aside className="setup-aside" aria-label="Campaign amount summary"><div className="amount-card"><p className="flow-step">CAMPAIGN TOTAL</p><div className="amount-card-number"><span>{source === "fixture" ? "170" : allIssues.length ? "  -    -  -  " : rowTotal(rows)}</span><small>XLM</small></div><p>Native Stellar Asset Contract    -    Testnet only</p><div className="amount-card-rule" /><dl><div><dt>Orders</dt><dd>{source === "fixture" ? 3 : rows.length}</dd></div><div><dt>Sellers</dt><dd>Venue, Partner</dd></div><div><dt>Status</dt><dd>{source === "fixture" ? live ? "Testnet" : "Fixture" : "Preview only"}</dd></div></dl></div><div className="aside-note"><b>Amounts stay whole.</b><p>All totals use integer stroops and are checked again by the server. No USD value is shown.</p></div><Link className="aside-history" href="/demo">Session settings <span aria-hidden="true">&gt;</span></Link></aside>
        </section>

        <div className="setup-action-bar"><div><b>{preview ? preview.canActivate ? "Review complete" : "Preview complete" : source === "fixture" ? "Northlight fixture selected" : allIssues.length ? `${allIssues.length} validation issue${allIssues.length === 1 ? "" : "s"}` : `${rows.length} imported rows`}</b><small>{preview?.canActivate ? live ? "Local signing / Testnet only" : "Activation creates an illustrative fixture record." : source === "fixture" ? live ? "Testnet XLM / no cash value" : "No transaction will be sent" : "Resolve errors before previewing this CSV."}</small></div>{preview ? preview.canActivate ? <button className="flow-primary" disabled={!confirmed || working} onClick={() => void activateFixture()}>{working ? "Activating  -  -  " : `Activate ${live ? "Testnet" : "fixture"} campaign / 170 XLM`}<span aria-hidden="true">&gt;</span></button> : <button className="flow-primary" disabled={working} onClick={chooseFixture}>Use allowlisted fixture <span aria-hidden="true">&gt;</span></button> : <button className="flow-primary" disabled={working || (source !== "fixture" && allIssues.length > 0)} onClick={() => void reviewAllocations()}>{working ? "Checking rows  -  -  " : source === "fixture" ? "Review 3 allocations" : "Preview validated rows"}<span aria-hidden="true">&gt;</span></button>}</div>
      </div>
    </main>
  );
}

function AllocationTable({ rows, aliases = false }: { rows: CampaignPreview["allocations"]; aliases?: boolean }) {
  return <div className="allocation-table-wrap"><table className="allocation-table"><caption>{aliases ? "Northlight sample allocations" : "Custom upload preview"}</caption><thead><tr><th scope="col">Order</th><th scope="col">Seller</th><th scope="col">Recipient</th><th scope="col">Destination</th><th scope="col">Amount</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.orderId}</th><td>{row.sellerId}</td><td>{aliases ? <>{allocationName(row.orderId)} <span className="synthetic-label">sample</span></> : "Synthetic row"}</td><td><span className="address-code" title={row.recipientAddress}>{formatAddress(row.recipientAddress)}</span></td><td className="amount-cell">{amount(row.amountStroops)} XLM</td></tr>)}</tbody></table></div>;
}
