export const NetworkMode = {
  Fixture: "fixture",
  Testnet: "testnet",
} as const;
export type NetworkMode = (typeof NetworkMode)[keyof typeof NetworkMode];

export const RecallError = {
  InvalidAmount: "invalid_amount",
  AmountOverflow: "amount_overflow",
  DuplicateOrder: "duplicate_order",
  InvalidRecipient: "invalid_recipient",
  CampaignInactive: "campaign_inactive",
  AlreadyClaimed: "already_claimed",
  NetworkUnavailable: "network_unavailable",
  VerificationPending: "verification_pending",
} as const;
export type RecallError = (typeof RecallError)[keyof typeof RecallError];

export type Allocation = {
  id: string;
  sellerId: string;
  orderId: string;
  recipientAddress: string;
  amountStroops: string;
  status: "available" | "paid" | "expired";
};
export type Campaign = {
  id: string;
  name: string;
  event: string;
  asset: "XLM";
  networkMode: NetworkMode;
  fundedStroops: string;
  allocations: Allocation[];
};
export type Receipt = {
  id: string;
  campaignId: string;
  allocationId: string;
  amountStroops: string;
  transactionHash: string | null;
  confirmedAt: string | null;
  status: "illustrative" | "confirmed" | "pending";
};
export type CampaignViewModel = Pick<Campaign, "id" | "name" | "event" | "asset" | "networkMode"> & {
  fundedLabel: string;
  allocationCount: number;
  allocations: Array<Pick<Allocation, "id" | "sellerId" | "orderId" | "recipientAddress" | "status"> & { amountLabel: string }>;
};

export const STROOPS_PER_XLM = 10_000_000n;
export const MAX_STROOPS = (1n << 127n) - 1n;

export function parseXlmToStroops(input: string): bigint {
  const value = input.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(value)) throw new Error(RecallError.InvalidAmount);
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * STROOPS_PER_XLM + BigInt((fraction + "0000000").slice(0, 7));
  if (amount <= 0n) throw new Error(RecallError.InvalidAmount);
  if (amount > MAX_STROOPS) throw new Error(RecallError.AmountOverflow);
  return amount;
}

export function formatStroops(stroops: bigint | string): string {
  const value = BigInt(stroops);
  if (value < 0n) throw new Error(RecallError.InvalidAmount);
  const whole = value / STROOPS_PER_XLM;
  const fraction = (value % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export type ImportRow = {
  seller_id: string;
  order_id: string;
  recipient_address: string;
  amount_xlm: string;
};

export function validateRows(rows: ImportRow[]): Allocation[] {
  if (rows.length > 10) throw new Error("too_many_rows");
  const sourceOrders = new Set<string>();
  return rows.map((row, index) => {
    const sellerId = row.seller_id.trim();
    const orderId = row.order_id.trim();
    const recipientAddress = row.recipient_address.trim();
    const sourceKey = `${sellerId}\u0000${orderId}`;
    if (!sellerId || !orderId || sourceOrders.has(sourceKey)) throw new Error(RecallError.DuplicateOrder);
    if (!/^G[A-Z2-7]{55}$/.test(recipientAddress)) throw new Error(RecallError.InvalidRecipient);
    sourceOrders.add(sourceKey);
    return {
      id: `allocation-${index + 1}`,
      sellerId,
      orderId,
      recipientAddress,
      amountStroops: parseXlmToStroops(row.amount_xlm).toString(),
      status: "available",
    };
  });
}
