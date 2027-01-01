import "server-only";
import type { Allocation, NetworkMode } from "@recall/domain";

export class DemoError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code);
  }
}

export type Draft = {
  id: string;
  mode: NetworkMode;
  deadline: number;
  allocations: Allocation[];
  testnet?: { contractId: string; sponsor: string; feePayer: string };
};

export type PendingTransaction = { hash: string; expires: number; firstLedger: number };
export type Resolution =
  | { state: "pending" }
  | { state: "confirmed"; ledger: number; confirmedAt: string }
  | { state: "failed"; error: string; ledger?: number };
export type Prepared =
  | { state: "illustrative" }
  | { state: "pending"; transaction: PendingTransaction; submit: () => Promise<void> };

export interface SettlementAdapter {
  prepare(draft: Draft, action: string): Promise<Prepared>;
  lookup(transaction: PendingTransaction): Promise<Resolution>;
  read(draft: Draft, minLedger: number): Promise<{
    paid: string[];
    fundedStroops: string;
    paidStroops: string;
    heldStroops: string;
    returnedStroops: string;
    ledgerTime: number;
  } | null>;
}

export const fixtureAdapter: SettlementAdapter = {
  async prepare() { return { state: "illustrative" }; },
  async lookup() { throw new Error("Fixture operations have no transaction"); },
  async read() { return null; },
};
