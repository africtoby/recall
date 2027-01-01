import { formatStroops, parseXlmToStroops, validateRows, type ImportRow } from "@recall/domain";

export type CampaignPreview = {
  campaignId: string;
  mode: "fixture" | "testnet";
  asset: "XLM";
  canActivate: boolean;
  allocations: Array<{
    id: string;
    sellerId: string;
    orderId: string;
    recipientAddress: string;
    amountStroops: string;
    status: "available" | "paid" | "expired";
  }>;
  totalStroops: string;
  deadline: number;
};

export type CampaignLedger = {
  id: string;
  mode: "fixture" | "testnet";
  state: "draft" | "submitting" | "active" | "exhausted" | "expired" | "closed";
  asset: "XLM";
  deadline: number;
  allocations: CampaignPreview["allocations"];
  fundedStroops: string;
  paidStroops: string;
  heldStroops: string;
  returnedStroops: string;
  operations: Array<{
    id: string;
    action: string;
    state: "illustrative" | "pending" | "confirmed" | "failed";
    transactionHash: string | null;
    ledger: number | null;
    confirmedAt: string | null;
    error: string | null;
    retry: string | null;
  }>;
};

export type RowIssue = { row: number | null; field: string; code: string; message: string };

export function validateImportRows(rows: ImportRow[]): RowIssue[] {
  const issues: RowIssue[] = [];
  if (rows.length === 0) issues.push({ row: null, field: "rows", code: "missing_rows", message: "Add at least one order." });
  if (rows.length > 10) issues.push({ row: null, field: "rows", code: "too_many_rows", message: "The demo accepts at most 10 orders." });
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const seller = row.seller_id.trim();
    const order = row.order_id.trim();
    if (!seller) issues.push({ row: rowNumber, field: "seller_id", code: "missing_seller", message: "Add a seller ID." });
    else if (!/^[a-z\d_-]{1,40}$/i.test(seller)) issues.push({ row: rowNumber, field: "seller_id", code: "invalid_seller", message: "Use 1–40 letters, numbers, underscores or hyphens." });
    if (!order) issues.push({ row: rowNumber, field: "order_id", code: "missing_order", message: "Add an order ID." });
    else if (!/^[a-z\d_-]{1,40}$/i.test(order)) issues.push({ row: rowNumber, field: "order_id", code: "invalid_order", message: "Use 1–40 letters, numbers, underscores or hyphens." });
    const key = `${seller}\u0000${order}`;
    if (seller && order && seen.has(key)) issues.push({ row: rowNumber, field: "order_id", code: "duplicate_order", message: "This seller and order pair appears more than once." });
    seen.add(key);
    const address = row.recipient_address.trim();
    if (!/^G[A-Z2-7]{55}$/.test(address)) issues.push({ row: rowNumber, field: "recipient_address", code: "invalid_recipient", message: "Enter a valid Stellar account address." });
    try {
      validateRows([row]);
    } catch (error) {
      const code = error instanceof Error ? error.message : "invalid_row";
      if (code === "invalid_amount") issues.push({ row: rowNumber, field: "amount_xlm", code, message: "Use a positive XLM amount with up to 7 decimal places." });
      else if (code === "amount_overflow") issues.push({ row: rowNumber, field: "amount_xlm", code, message: "This amount exceeds the contract limit." });
    }
  });
  return issues;
}

export function amount(stroops: string): string {
  return formatStroops(BigInt(stroops));
}

export function deadlineLabel(seconds: number): string {
  return new Intl.DateTimeFormat("en-NG", {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    timeZone: "Africa/Lagos", timeZoneName: "short",
  }).format(new Date(seconds * 1000));
}

export function rowTotal(rows: ImportRow[]): string {
  try {
    const total = rows.reduce((sum, row) => sum + parseXlmToStroops(row.amount_xlm), 0n);
    return formatStroops(total);
  } catch {
    return "—";
  }
}

export function readableError(code: string): string {
  const messages: Record<string, string> = {
    session_required: "This demo session has ended. Start a new one to continue.",
    storage_unavailable: "The demo service is temporarily unavailable. Try again in a moment.",
    invalid_input: "The preview could not be read. Check the order details and try again.",
    invalid_row: "One or more rows need attention before they can be previewed.",
    duplicate_order: "A seller and order pair is repeated. Keep each source order once.",
    invalid_amount: "An amount must be positive and use no more than 7 decimal places.",
    amount_overflow: "An amount is above the contract limit.",
    invalid_recipient: "Enter a valid Stellar account address.",
    too_many_rows: "The demo accepts at most 10 orders.",
    network_unavailable: "Could not verify the Testnet state. The campaign remains unchanged.",
    campaign_expired: "This campaign has reached its deadline.",
    actor_forbidden: "This fixture role cannot perform that action.",
    daily_limit: "The local daily limit has been reached. Open the demo menu for a fixture or verified history.",
    simulation_rejected: "Stellar rejected the simulation. No transaction was submitted.",
    signer_busy: "Another Testnet operation is still being checked. Review its status before retrying.",
  };
  return messages[code] ?? "The request could not be completed. Refresh status and try again.";
}

export function parseCsv(text: string): { rows: ImportRow[]; error: string | null } {
  text = text.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ",") { record.push(field); field = ""; }
    else if (char === "\n") { record.push(field.replace(/\r$/, "")); records.push(record); record = []; field = ""; }
    else field += char;
  }
  if (quoted) return { rows: [], error: "A quoted CSV value is missing its closing quote." };
  if (field.length || record.length) { record.push(field.replace(/\r$/, "")); records.push(record); }
  const nonEmpty = records.filter((row) => row.some((cell) => cell.trim()));
  const expected = ["seller_id", "order_id", "recipient_address", "amount_xlm"];
  const header = nonEmpty.shift()?.map((cell) => cell.trim().toLowerCase());
  if (!header || expected.some((name) => !header.includes(name))) {
    return { rows: [], error: "Use the CSV columns seller_id, order_id, recipient_address and amount_xlm." };
  }
  const positions = expected.map((name) => header.indexOf(name));
  return {
    rows: nonEmpty.map((row) => ({
      seller_id: row[positions[0]] ?? "",
      order_id: row[positions[1]] ?? "",
      recipient_address: row[positions[2]] ?? "",
      amount_xlm: row[positions[3]] ?? "",
    })),
    error: null,
  };
}
