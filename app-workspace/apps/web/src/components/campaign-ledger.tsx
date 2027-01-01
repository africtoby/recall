"use client";

import Link from "next/link";

import { useCallback, useEffect, useState } from "react";
import { amount, deadlineLabel, readableError, type CampaignLedger } from "@/lib/organizer-ui";

type ApiError = { error?: string };
const explorer = "https://horizon-testnet.stellar.org/transactions/";

async function fetchLedger(id: string): Promise<CampaignLedger> {
  const response = await fetch(`/api/campaigns/${id}`, { cache: "no-store" });
  const result = await response.json() as CampaignLedger & ApiError;
  if (!response.ok) throw new Error(result.error ?? "storage_unavailable");
  return result;
}

function fixtureAlias(orderId: string): string {
  return ({ "V-01": "Ada sample", "P-02": "Jin sample", "V-03": "Sol sample" } as Record<string, string>)[orderId] ?? "Synthetic row";
}

function shortAddress(value: string): string { return `${value.slice(0, 6)}...${value.slice(-5)}`; }

export function CampaignLedger({ campaignId }: { campaignId: string }) {
  const [campaign, setCampaign] = useState<CampaignLedger | null>(null);
  const [proof, setProof] = useState("");
  const [checking, setChecking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  const refresh = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const result = await fetchLedger(campaignId);
      setCampaign(result); setError(null); setCheckedAt(new Date());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [campaignId]);

  useEffect(() => {
    let cancelled = false;
    fetchLedger(campaignId).then((result) => {
      if (!cancelled) { setCampaign(result); setError(null); setCheckedAt(new Date()); }
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "storage_unavailable");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [campaignId]);
  const pending = campaign?.operations.some((operation) => operation.state === "pending") ?? false;
  useEffect(() => {
    if (!pending) return;
    const interval = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(interval);
  }, [pending, refresh]);

  if (loading) return <main className="flow-shell"><div className="flow-loading" role="status">Loading campaign ledger...</div></main>;
  if (!campaign) {
    return <main className="flow-shell"><header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><Link className="flow-back" href="/demo">Choose a demo</Link></header><section className="flow-empty"><p className="flow-kicker"><span /> CAMPAIGN</p><h1>{error ? readableError(error) : "Campaign unavailable."}</h1><Link className="flow-primary flow-button-link" href="/demo">Return to demo setup <span>   -      -      -      -   </span></Link></section></main>;
  }
  const fixture = campaign.mode === "fixture";
  const jin = campaign.allocations.find(row => row.orderId === "P-02");
  const ada = campaign.allocations.find(row => row.orderId === "V-01");
  const next = jin?.status === "available" ? jin : ada?.status === "available" ? ada : null;
  async function checkDuplicate(id: string) {
    setChecking(true);
    setProof("");
    try {
      const res = await fetch("/api/claims/" + id + "/replay", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.code !== 10) throw Error();
      setProof("Already paid (#10). Stellar simulation at ledger " + data.ledger + " rejected the duplicate. " + amount(data.heldStroops) + " XLM still held. Nothing submitted.");
      await refresh(true);
    } catch {
      setProof("Could not verify the replay. Refresh the ledger and retry.");
    } finally { setChecking(false); }
  }
  function actionLabel(id: string) {
    const row = campaign?.allocations.find(item => item.id === id);
    return row ? fixtureAlias(row.orderId) + " / " + amount(row.amountStroops) + " XLM" : "Allocation";
  }
  const confirmedOps = campaign.operations.filter((operation) => operation.state === "confirmed");
  const statusLabel = fixture
    ? campaign.state === "active" ? "Illustrative fixture" : `Fixture  ?  ${campaign.state}`
    : campaign.state === "submitting" ? "Waiting for Stellar" : campaign.state;
  return (
    <main className="flow-shell">
      <header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><nav className="flow-nav" aria-label="Organizer navigation"><Link href="/campaigns/new">Campaign setup</Link><span>{fixture ? "Fixture mode" : "Local Testnet"}</span></nav><Link className="flow-back" href="/demo">New campaign</Link></header>
      <div className="flow-content ledger-content">
        <div className="flow-heading-row"><div><p className="flow-kicker"><span /> ORGANIZER / CAMPAIGN LEDGER</p><h1>Northlight <em>Sessions</em></h1><p className="flow-lede">{fixture ? "Illustrative orders and settlement. No transfers." : "Synthetic orders / Stellar Testnet / no cash value."}</p></div><div className={`flow-status-pill${!fixture && campaign.state === "active" ? " status-active" : campaign.state === "submitting" ? " status-pending" : ""}`}><span />{statusLabel}</div></div>
        {error && <div className="ledger-alert" role="status"><b>Could not verify yet.</b><span>{readableError(error)} {campaign && "Values below are the last result read by this page."}</span><button className="quiet-action" onClick={() => void refresh(true)} disabled={refreshing}>{refreshing ? "Checking  -    -  -  " : "Check again"}</button></div>}
        {pending && <div className="pending-banner" role="status" aria-live="polite"><span className="pending-track" aria-hidden="true" /> <div><b>Waiting for Stellar</b><span>This operation is still being reconciled. Refreshing will check its existing operation.</span></div><button className="quiet-action" onClick={() => void refresh(true)} disabled={refreshing}>{refreshing ? "Checking  -    -  -  " : "Refresh status"}</button></div>}
        {fixture && <p className="ledger-mode-note">Illustrative fixture  no transaction was sent  no cash value</p>}
        <section className="ledger-metrics" aria-label="Campaign balances"><div><span>Funded</span><b>{amount(campaign.fundedStroops)} <small>XLM</small></b></div><div><span>Paid</span><b>{amount(campaign.paidStroops)} <small>XLM</small></b></div><div><span>Still held</span><b>{amount(campaign.heldStroops)} <small>XLM</small></b></div><div><span>Returned</span><b>{amount(campaign.returnedStroops)} <small>XLM</small></b></div></section>
        <div className="ledger-invariant"><span>Balance check</span><b>{amount(campaign.fundedStroops)} funded = {amount(campaign.paidStroops)} paid + {amount(campaign.heldStroops)} held + {amount(campaign.returnedStroops)} returned</b></div>
        <section className="flow-panel ledger-table-panel"><div className="panel-heading"><div><p className="flow-step">01 <span>Allocation ledger</span></p><h2>{campaign.allocations.length} sample orders</h2></div><span className="asset-badge">XLM / TESTNET</span></div><div className="allocation-table-wrap"><table className="allocation-table ledger-table"><caption>Each row belongs to a campaign allocation.</caption><thead><tr><th scope="col">Order</th><th scope="col">Seller</th><th scope="col">Recipient</th><th scope="col">Destination</th><th scope="col">Status</th><th scope="col">Amount</th></tr></thead><tbody>{campaign.allocations.map((row) => <tr key={row.id}><th scope="row">{row.orderId}</th><td>{row.sellerId}</td><td>{fixtureAlias(row.orderId)}</td><td><span className="address-code" title={row.recipientAddress}>{shortAddress(row.recipientAddress)}</span></td><td><span className={`allocation-status status-${row.status}`}>{row.status}</span></td><td className="amount-cell">{amount(row.amountStroops)} XLM</td></tr>)}</tbody></table></div></section>
        <aside aria-label="Demo controls" className="judge-guide">
          <strong>Demo controls / {fixture ? "Illustrative only" : "Local Testnet / synthetic signers"}</strong>
          {pending ? <p>Waiting for Stellar confirmation...</p> : campaign.state === "active" && <>
            {!fixture && jin?.status === "paid" && <button type="button" className="text-action" disabled={checking} onClick={() => void checkDuplicate(jin.id)}>{checking ? "Checking duplicate..." : "Simulate duplicate claim"}</button>}
            {proof && <p role="status">{proof}</p>}
            {next ? <Link className="flow-primary flow-button-link" href={"/claim/" + next.id}>Open {next === jin ? "Jin" : "Ada"} claim / {amount(next.amountStroops)} XLM</Link>
              : <p>Walkthrough complete. {amount(campaign.paidStroops)} XLM paid / {amount(campaign.heldStroops)} XLM held.</p>}
          </>}
          <Link href="/demo">Start a new session</Link>
        </aside>
        <section className="recipient-entry" aria-labelledby="recipient-entry-title"><div><p className="flow-step">RECIPIENT PATH</p><h2 id="recipient-entry-title">Open an allocation view</h2><p>Each route keeps its original amount and address. {fixture ? "Confirm a role change before claiming." : "The local operator signs for the selected test recipient."}</p></div><ul>{campaign.allocations.map((row) => <li key={row.id}><span><b>{fixtureAlias(row.orderId)}</b><small>{row.orderId} · {amount(row.amountStroops)} XLM · {row.status}</small></span><Link href={`/claim/${encodeURIComponent(row.id)}`}>Open claim <span aria-hidden="true">›</span></Link></li>)}</ul></section>
        <section className="flow-panel operation-panel"><div className="panel-heading"><div><p className="flow-step">02 <span>Settlement record</span></p><h2>Settlement history</h2></div><span className="operation-count">{confirmedOps.length} confirmed record{confirmedOps.length === 1 ? "" : "s"}</span></div>{campaign.operations.length ? <div className="operation-list">{campaign.operations.map((operation) => <article className="operation-row" key={operation.id}><span className={`operation-state operation-${operation.state}`} aria-hidden="true" /><div><b>{operation.action === "activate" ? "Campaign activation" : actionLabel(operation.action)}</b><small>{operation.state === "illustrative" ? "Illustrative fixture / no transaction sent" : operation.state === "pending" ? "Waiting for Stellar confirmation" : operation.state === "confirmed" ? `Confirmed on ledger ${operation.ledger ?? "pending index"}` : `Could not confirm: ${operation.error ?? "unknown reason"}`}</small>{operation.confirmedAt && <small>{new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(operation.confirmedAt))} WAT</small>}</div>{operation.transactionHash ? <a className="operation-proof" href={`${explorer}${operation.transactionHash}`} target="_blank" rel="noreferrer">Open transaction <span aria-hidden="true">&gt;</span></a> : <span className="no-proof">No transaction hash</span>}</article>)}</div> : <p className="empty-operation">No activation record yet. Review the allocations before activating.</p>}</section>
        <div className="ledger-footer"><span>{fixture ? "Illustrative fixture - no cash value" : "Local Testnet / no cash value"}</span><span>Claim cutoff: {deadlineLabel(campaign.deadline)}</span><span>{checkedAt ? `Last checked ${new Intl.DateTimeFormat("en-NG", { timeStyle: "short", timeZone: "Africa/Lagos" }).format(checkedAt)} WAT` : "Not checked"}</span></div>
        <div className="ledger-actions"><Link className="text-action" href="/campaigns/new">Back to campaign setup</Link><button className="flow-primary" onClick={() => void refresh(true)} disabled={refreshing}>{refreshing ? "Checking ledger..." : "Refresh ledger"}<span aria-hidden="true">&gt;</span></button></div>
      </div>
    </main>
  );
}
