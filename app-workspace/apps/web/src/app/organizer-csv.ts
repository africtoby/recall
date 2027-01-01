import { formatStroops } from "@recall/domain";
import type { Allocation, Campaign } from "./organizer-campaigns";

const utc = (seconds: number | null | undefined) => seconds == null ? "" : new Date(seconds * 1000).toISOString();
const amount = (stroops: string | null | undefined) => stroops == null ? "" : formatStroops(stroops);
const title = (value: string) => /@|PASS-|\b(?:RID-)?G[A-Z2-7]{55}\b/i.test(value) ? "" : value;

function cell(value: string) {
  const safe = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function download(name: string, columns: string[], rows: string[][]) {
  const csv = [columns, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCampaigns(rows: Campaign[], getStatus: (row: Campaign) => string,
  scope: "all" | "filtered" | "campaign", returnHash = "") {
  download("recall-testnet-campaigns-" + scope, [
    "export_scope", "network", "campaign_id", "campaign_name", "status", "funded_xlm", "claimed_xlm",
    "outstanding_xlm", "returned_xlm", "claimable_xlm", "recoverable_xlm", "funded_at_utc",
    "claim_deadline_utc", "verified_at_utc", "verified_ledger", "funding_transaction_hash", "return_transaction_hash_this_browser",
  ], rows.map((row) => {
    const status = getStatus(row);
    const current = status !== "stale" && status !== "unknown";
    const ledger = row.ledger;
    return [
      scope, "Stellar Testnet", row.id, title(row.title), status,
      amount(ledger?.funded), amount(ledger?.paid), amount(ledger?.remaining), amount(ledger?.returned),
      current ? amount(ledger?.claimable) : "", current ? amount(ledger?.recoverable) : "",
      utc(row.fundedAt), utc(ledger?.deadline), utc(row.lastSync), ledger ? String(ledger.ledger) : "",
      row.fundingHash ?? "", returnHash,
    ];
  }));
}

export function exportAllocations(row: Campaign, allocations: Allocation[], filtered: boolean, status: string) {
  const scope = filtered ? "filtered" : "all";
  download("recall-testnet-allocations-" + row.id.slice(-8) + "-" + scope, [
    "export_scope", "network", "campaign_id", "allocation_id", "allocation_status", "campaign_status",
    "amount_xlm", "claim_deadline_utc", "verified_at_utc", "funding_transaction_hash", "claim_transaction_hash",
  ], allocations.map((entry) => [
    scope, "Stellar Testnet", row.id, entry.id, entry.status, status, amount(entry.amount),
    utc(row.ledger?.deadline), utc(row.lastSync), row.fundingHash ?? "", "",
  ]));
}
