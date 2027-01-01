"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { amount, deadlineLabel, readableError, type CampaignLedger } from "@/lib/organizer-ui";

type ApiError = { error?: string };
type ClaimOperation = CampaignLedger["operations"][number];
const explorer = "https://horizon-testnet.stellar.org/transactions/";
const aliases: Record<string, string> = { "V-01": "Ada", "P-02": "Jin", "V-03": "Sol" };

async function fetchCampaign(id: string): Promise<CampaignLedger & { role: string }> {
  const response = await fetch(`/api/claims/${encodeURIComponent(id)}`, { cache: "no-store" });
  const result = await response.json() as CampaignLedger & { role: string } & ApiError;
  if (!response.ok) throw new Error(result.error ?? "storage_unavailable");
  return result;
}

function shortAddress(value: string) { return `${value.slice(0, 6)}...${value.slice(-5)}`; }

export function ClaimExperience({ allocationId }: { allocationId: string }) {
  const [campaign, setCampaign] = useState<(CampaignLedger & { role: string }) | null>(null);
  const [operation, setOperation] = useState<ClaimOperation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const actionRef = useRef<HTMLButtonElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const [reviewed, setReviewed] = useState(false);
  const allocation = campaign?.allocations.find((item) => item.id === allocationId);
  const expectedRole = allocation?.orderId === "V-01" ? "ada" : allocation?.orderId === "P-02" ? "jin" : allocation?.orderId === "V-03" ? "sol" : "";
  const authorized = !!campaign && (campaign.mode === "testnet" || campaign.role === expectedRole);

  const refresh = useCallback(async (announce = false) => {
    try {
      const result = await fetchCampaign(allocationId);
      const row = result.allocations.find((item) => item.id === allocationId);
      if (!row) throw new Error("not_found");
      const claimOperation = result.operations.filter((item) => item.action === allocationId).at(-1) ?? null;
      setCampaign(result);
      setOperation(claimOperation);
      setError(null);
      if (announce) setAnnouncement(claimOperation?.state === "confirmed" ? "Payment verified on Stellar Testnet. Receipt details updated." : claimOperation?.state === "illustrative" ? "Illustrative claim recorded. No transaction was sent." : claimOperation?.state === "failed" ? "The claim could not be confirmed. You can retry." : "Claim status checked.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
    } finally {
      setLoading(false);
    }
  }, [allocationId]);

  useEffect(() => {
    const task = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(task);
  }, [refresh]);

  useEffect(() => {
    if (operation?.state !== "pending") return;
    const interval = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(interval);
  }, [operation?.state, refresh]);

  useEffect(() => {
    if (!working) {
      const action = actionRef.current;
      (action && !action.disabled ? action : confirmationRef.current ?? statusRef.current)?.focus();
    }
  }, [working]);

  async function switchToRecipient() {
    if (!expectedRole) return;
    setWorking(true); setError(null);
    try {
      const response = await fetch("/api/demo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fixtureRole: expectedRole }) });
      const result = await response.json() as ApiError;
      if (!response.ok) throw new Error(result.error ?? "actor_forbidden");
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
    } finally { setWorking(false); }
  }

  async function submitClaim() {
    if (!allocation) return;
    setWorking(true); setError(null); setAnnouncement("");
    try {
      const response = await fetch(`/api/claims/${encodeURIComponent(allocationId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await response.json() as ClaimOperation & ApiError;
      if (!response.ok) throw new Error(result.error ?? "network_unavailable");
      setOperation(result);
      setAnnouncement(result.state === "pending" ? "Claim submitted. Waiting for Stellar confirmation." : result.state === "confirmed" ? "Payment verified on Stellar Testnet. Receipt details updated." : "Illustrative claim recorded. No transaction was sent.");
      await refresh();
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "network_unavailable";
      setError(code);
      setAnnouncement(code === "actor_forbidden" ? "Access denied. This session is not assigned to this recipient." : code === "campaign_expired" ? "Campaign closed. This allocation has expired." : code === "network_unavailable" ? "Could not verify yet. Check your connection and retry." : readableError(code));
    } finally { setWorking(false); }
  }

  if (loading) return <main className="flow-shell"><div className="flow-loading" role="status">Loading your allocation…</div></main>;
  if (!campaign || !allocation) return <main className="flow-shell"><header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><Link className="flow-back" href="/demo">Choose a demo</Link></header><section className="flow-empty"><p className="flow-kicker"><span /> RECIPIENT CLAIM</p><h1>{error ? readableError(error) : "Allocation unavailable."}</h1><p className="flow-lede">This claim needs its original session cookie. Allocation identifiers alone do not grant access.</p><Link className="flow-primary flow-button-link" href="/demo">Return to demo setup <span aria-hidden="true">›</span></Link></section></main>;

  const name = aliases[allocation.orderId] ?? "Recipient";
  const pending = operation?.state === "pending";
  const paid = allocation.status === "paid" || operation?.state === "confirmed" || operation?.state === "illustrative";
  const expired = allocation.status === "expired";
  const denied = !authorized;
  const canSubmit = authorized && reviewed && campaign.state === "active" && !paid && !expired && operation?.state !== "pending";
  const label = denied ? "Access not granted" : paid ? (campaign.mode === "fixture" ? "Illustrative claim recorded" : "Paid · verified") : expired ? "Campaign closed" : pending ? "Waiting for Stellar" : operation?.state === "failed" ? "Could not confirm" : campaign.state === "draft" ? "Not available yet" : "Ready for your confirmation";
  const tx = operation?.transactionHash;
  const receiptDate = operation?.state === "confirmed" && operation.confirmedAt
    ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(operation.confirmedAt)) + " WAT"
    : campaign.mode === "fixture" && paid ? "Fixture record · not a ledger timestamp" : "Not confirmed";

  return <main className="flow-shell"><header className="flow-header"><Link className="flow-wordmark" href="/">Recall<span>.</span></Link><nav className="flow-nav" aria-label="Recipient navigation"><span>{campaign.mode === "fixture" ? "Fixture mode" : "Stellar Testnet"}</span></nav><Link className="flow-back" href={`/campaigns/${encodeURIComponent(campaign.id)}`}>Campaign ledger</Link></header>
    <div className="claim-layout">
      <section className="claim-card" aria-labelledby="claim-heading">
        <p className="flow-kicker"><span /> RECIPIENT / NORTHLIGHT SESSIONS</p>
        <div ref={statusRef} tabIndex={-1} className={`claim-state${paid && campaign.mode === "testnet" ? " claim-state-paid" : pending ? " claim-state-pending" : ""}`}><span aria-hidden="true" />{label}</div>
        <h1 id="claim-heading">{paid ? <>Your payout <em>status.</em></> : <>Confirm your <em>allocation.</em></>}</h1>
        <p className="flow-lede">{denied ? "This session belongs to another recipient. A claim requires the assigned session." : campaign.mode === "fixture" ? "Synthetic sample allocation. The fixture records the claim flow without sending a transaction." : "Synthetic order. A local test signer authorizes this Testnet payment."}</p>
        <div className="claim-amount-block"><span>Allocated amount</span><strong>{amount(allocation.amountStroops)} <small>XLM</small></strong><span className="claim-network">{campaign.mode === "fixture" ? "Stellar Testnet fixture · no cash value" : "Stellar Testnet · no cash value"}</span></div>
        <dl className="claim-facts"><div><dt>Event</dt><dd>Northlight Sessions</dd></div><div><dt>Seller / order</dt><dd>{allocation.sellerId} · {allocation.orderId}</dd></div><div><dt>Destination</dt><dd><span className="mono" title={allocation.recipientAddress}>{shortAddress(allocation.recipientAddress)}</span><details><summary>Show full address</summary><code className="claim-full-address">{allocation.recipientAddress}</code></details></dd></div><div><dt>Claim deadline</dt><dd>{deadlineLabel(campaign.deadline)}</dd></div></dl>
        {error && <div className="claim-alert" role="alert"><b>{error === "actor_forbidden" ? "Access denied." : error === "campaign_expired" ? "Campaign closed." : "Could not verify yet."}</b><span>{error === "actor_forbidden" ? "The current session is not assigned to this allocation." : error === "campaign_expired" ? "Unpaid allocations cannot be claimed after the campaign deadline." : `${readableError(error)} Your allocation stays unchanged until the session can verify it.`}</span><button className="quiet-action" onClick={() => void refresh(true)} disabled={working}>Check status</button></div>}
        {operation?.state === "pending" && <p className="claim-help">The same operation is being checked. Refreshing or reopening this page will not create another payment.</p>}
        {!authorized && campaign.mode === "fixture" && <div className="claim-action"><p>This browser session is currently assigned to {campaign.role}. Switch it to {name} sample to continue.</p><button ref={actionRef} className="flow-primary" onClick={() => void switchToRecipient()} disabled={working}>{working ? "Switching…" : `Continue as ${name} sample`}<span aria-hidden="true">›</span></button></div>}
        {authorized && !paid && !expired && <div className="claim-action"><label className="claim-confirm"><input ref={confirmationRef} type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.currentTarget.checked)} /><span>I have reviewed this amount and destination.</span></label><button ref={actionRef} className="flow-primary" onClick={() => void submitClaim()} disabled={!canSubmit || working}>{working ? "Checking claim…" : pending ? "Waiting for Stellar" : operation?.state === "failed" ? "Retry this claim" : error ? "Try again" : campaign.state === "draft" ? "Waiting for campaign activation" : "Confirm allocation"}<span aria-hidden="true">›</span></button><p>{campaign.mode === "fixture" ? "Fixture mode records an illustrative result. No transaction will be sent." : "A local test account signs this Testnet payment. Synthetic recipient, no cash value."}</p></div>}
        <div className="claim-receipt" aria-label="Receipt details"><p className="flow-step">RECEIPT DETAILS</p><dl><div><dt>Network</dt><dd>{campaign.mode === "fixture" ? "Illustrative fixture" : "Stellar Testnet"}</dd></div><div><dt>Date</dt><dd>{receiptDate}</dd></div><div><dt>Amount</dt><dd>{amount(allocation.amountStroops)} XLM</dd></div><div><dt>Destination</dt><dd><span title={allocation.recipientAddress}>{shortAddress(allocation.recipientAddress)}</span></dd></div><div><dt>Transaction</dt><dd>{tx ? <a className="claim-explorer" href={`${explorer}${tx}`} target="_blank" rel="noreferrer">{explorer}{tx}</a> : campaign.mode === "fixture" && paid ? "No transaction · illustrative fixture" : "No verified transaction"}</dd></div></dl>
          {tx && operation?.state === "confirmed" && <p className="claim-proof-note">Verified transaction reference. The full destination address is available above.</p>}
        </div>
        <div className="claim-actions-bottom"><Link className="text-action" href={`/campaigns/${encodeURIComponent(campaign.id)}`}>Back to campaign ledger</Link>{paid && <Link className="text-action" href={`/claim/${encodeURIComponent(allocationId)}`}>Open receipt again</Link>}</div>
      </section>
      <aside className="claim-side-note"><span className="claim-side-mark" aria-hidden="true">R.</span><p>One allocation</p><b>One destination.<br />One checkable status.</b><small>Names and order details stay in this session. The on-chain claim is bound to this allocation ID.</small></aside>
    </div>
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
  </main>;
}
