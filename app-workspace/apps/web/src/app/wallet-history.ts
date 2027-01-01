import type { Report } from "./wallet-network";
export const saved = "recall.testnet.v1";

type HistoryRow = {
  code: string;
  title: string;
  report: Report;
  confirmed: boolean;
  failed?: boolean;
  funding?: Report;
};

function storedRows(): unknown[] {
  const rows: unknown = JSON.parse(localStorage.getItem(saved) ?? "[]");
  if (!Array.isArray(rows)) throw Error("Invalid local history");
  return rows;
}

function hasCode(row: unknown): row is { code: string } {
  return !!row && typeof row === "object" && "code" in row && typeof row.code === "string";
}

function validReport(report: Report | undefined, code: string): report is Report {
  return !!report && report.code === code && typeof report.hash === "string" &&
    /^[0-9a-f]{64}$/.test(report.hash) && ["create", "claim", "return"].includes(report.action);
}

export function historyRows(): HistoryRow[] {
  try {
    return storedRows().filter((row): row is HistoryRow => {
      if (!hasCode(row) || !/^G[A-Z2-7]{55}\.[a-f0-9]{64}$/.test(row.code)) return false;
      const candidate = row as HistoryRow;
      return typeof candidate.title === "string" && validReport(candidate.report, row.code);
    });
  } catch {
    return [];
  }
}

export function fundingHash(row: HistoryRow) {
  const report = row.report.action === "create" ? row.report : row.funding;
  return validReport(report, row.code) && report.action === "create" ? report.hash : undefined;
}

export function remember(item: HistoryRow) {
  try {
    const records = storedRows();
    const previous = historyRows().find((row) => row.code === item.code);
    const hash = previous && fundingHash(previous);
    const funding = item.report.action === "create" ? item.report :
      hash ? { code: item.code, action: "create", hash } : undefined;
    localStorage.setItem(saved, JSON.stringify([
      { ...item, funding },
      ...records.filter((row) => !hasCode(row) || row.code !== item.code),
    ]));
  } catch {
    /* The campaign link is sufficient for ledger recovery. */
  }
}
