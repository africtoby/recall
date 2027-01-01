"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readableError } from "@/lib/organizer-ui";

type DemoStatus = { fixture: boolean; localTestnet: boolean; capped?: boolean; history: { transactions: string[] } };

export function DemoStart() {
  const router = useRouter();
  const [status, setStatus] = useState<DemoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/demo", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("storage_unavailable");
        return response.json() as Promise<DemoStatus>;
      })
      .then(setStatus)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "storage_unavailable");
      });
    return () => controller.abort();
  }, []);

  async function start(mode: "fixture" | "testnet") {
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/demo", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const result = await response.json() as { campaignId?: string; error?: string };
      if (!response.ok || !result.campaignId) throw new Error(result.error ?? "storage_unavailable");
      window.sessionStorage.setItem("recallCampaignId", result.campaignId);
      router.push("/campaigns/new");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "storage_unavailable");
      setStarting(false);
    }
  }

  const ready = status?.fixture === true;
  return (
    <main className="flow-shell">
      <header className="flow-header">
        <Link className="flow-wordmark" href="/">Recall<span>.</span></Link>
        <Link className="flow-back" href="/">← Create a custom payout</Link>
      </header>
      <div className="flow-content demo-start-layout">
        <section className="demo-intro">
          <p className="flow-kicker"><span /> STELLAR TESTNET</p>
          <h1>Follow a payout<br /><em>on Testnet.</em></h1>
          <p className="flow-lede">This walkthrough uses three fixed sample orders. To import your own list or check eligibility, return to the local sandbox.</p>
          <div className="demo-facts" aria-label="Fixture facts">
            <div><span>Sample event</span><b>Northlight Sessions</b></div>
            <div><span>Eligible orders</span><b>3 across 2 sellers</b></div>
            <div><span>Sample total</span><b>170 XLM</b></div>
          </div>
        </section>
        <section className="demo-choice" aria-labelledby="demo-choice-title">
          <div className="flow-step">01 <span>Choose a walkthrough</span></div>
          <h2 id="demo-choice-title">Choose how to run it</h2>
          <p>Fund 170 XLM, pay Jin, check a duplicate claim and pay Ada. The orders and identities are fictional.</p>
          <div className="service-state" role="status">{!status ? error ? "Service unavailable" : "Checking availability..." : status.localTestnet ? "Stellar Testnet connected" : status.capped ? "Daily Testnet limit reached. Use the fixture or previous receipts." : "Live signing unavailable"}</div>
          {status?.localTestnet && <>
            <p>Local test accounts sign on your behalf. These transfers appear on Stellar Testnet and have no cash value.</p>
            <button className="flow-primary" disabled={starting} onClick={() => void start("testnet")}>Start Testnet walkthrough</button>
          </>}
          {ready ? <p className="demo-footnote">Fixture mode uses illustrative records only. No transactions are sent.</p> : status && <Link className="flow-primary" href="/">Open the local sandbox</Link>}
          {ready && <button className="flow-primary" disabled={starting} onClick={() => void start("fixture")}>Start fixture walkthrough</button>}
          {error && <p role="alert">{readableError(error)}</p>}
          {status && <div className="demo-footnote">Previous Testnet run (read only)<br />
            {status.history?.transactions.map((url,i) => <a className="text-action" key={url} href={url} target="_blank" rel="noreferrer">{["Funding", "Jin", "Ada"][i]} {String.fromCharCode(8599)} </a>)}
          </div>}
        </section>
        <ol className="flow-route" aria-label="Walkthrough steps">
          <li><span>01</span><b>Review</b><small>Three sample orders</small></li>
          <li><span>02</span><b>Confirm</b><small>Confirm the funding</small></li>
          <li><span>03</span><b>Reconcile</b><small>Campaign ledger</small></li>
        </ol>
      </div>
    </main>
  );
}
