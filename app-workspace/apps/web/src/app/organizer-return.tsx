import { useEffect, useRef, useState } from "react";
import { organizerApi, OrganizerError, type AccountResponse } from "./organizer-api";
import { confirmReturn, submit, type Report } from "./wallet-network";

type StoredReturn = { report: Report; confirmed: boolean };
const storageKey = (code: string) => "recall.testnet.return." + code;

function readReturn(code: string): StoredReturn | null {
  const value = JSON.parse(localStorage.getItem(storageKey(code)) ?? "null") as StoredReturn | null;
  if (value?.report?.action !== "return" || value.report.code !== code ||
      !/^[a-f0-9]{64}$/.test(value.report.hash) || !Number.isSafeInteger(value.report.validUntil) ||
      typeof value.confirmed !== "boolean") return null;
  return value;
}

export function useOrganizerReturn(code: string, wallet: string, onExpired: () => void, refresh: (signal: AbortSignal) => Promise<void>) {
  const [saved, setSaved] = useState<StoredReturn | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    function sync() {
      try { setSaved(readReturn(code)); }
      catch { setError("Browser storage is unavailable. Enable it to track a return."); }
    }
    function onStorage(event: StorageEvent) {
      if (!event.key || event.key === storageKey(code)) sync();
    }
    sync();
    window.addEventListener("storage", onStorage);
    return () => {
      active.current?.abort();
      window.removeEventListener("storage", onStorage);
    };
  }, [code]);

  async function run(amount?: string) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setError("");
    setNotice("");
    setProgress("Checking return…");
    async function verifySession() {
      const { profile } = await organizerApi<AccountResponse>("session", undefined, signal);
      if (profile?.wallet !== wallet) throw new OrganizerError("Sign in as the campaign sponsor.", 401);
    }
    function save(value: StoredReturn) {
      localStorage.setItem(storageKey(code), JSON.stringify(value));
      if (!signal.aborted) setSaved(value);
    }
    async function reconcile(report: Report) {
      setProgress("Checking Stellar confirmation…");
      const result = await confirmReturn(report);
      if (result === "pending") {
        setNotice("Confirmation is pending. Check it again before retrying the return.");
        return;
      }
      if (result === "confirmed") {
        save({ report, confirmed: true });
        setNotice("Return confirmed on Stellar Testnet.");
      } else {
        localStorage.removeItem(storageKey(code));
        setSaved(null);
        setNotice(result === "failed" ? "The return failed on Testnet. Review the refreshed ledger before retrying."
          : "The approval expired without a confirmed return. Review the refreshed ledger before retrying.");
      }
      if (!signal.aborted) await refresh(signal);
    }
    try {
      if (!navigator.locks) throw Error("A return needs a browser that supports secure tab coordination.");
      await navigator.locks.request(storageKey(code), { mode: "exclusive", ifAvailable: true }, async (lock) => {
        if (!lock) throw Error("A return is in progress in another tab.");
        await verifySession();
        const current = readReturn(code);
        setSaved(current);
        if (current?.confirmed) {
          await refresh(signal);
          return;
        }
        if (current) {
          await reconcile(current.report);
          return;
        }
        if (amount === undefined) return;
        await submit(wallet, { kind: "return", code }, setProgress, () => {}, {
          amount: BigInt(amount), signal,
          beforeSend: async (report) => {
            await verifySession();
            signal.throwIfAborted();
            save({ report, confirmed: false });
          },
        });
        const submitted = readReturn(code);
        if (submitted) await reconcile(submitted.report);
      });
    } catch (cause) {
      if (signal.aborted) return;
      if (cause instanceof OrganizerError && cause.status === 401) onExpired();
      else if (cause instanceof Error &&
        /^(The return amount|The wallet|Switch the wallet|Only the organizer|Testnet |Simulation |A return)/.test(cause.message)) {
        setError(cause.message);
      } else {
        setError("Could not complete the return check. Check your connection and retry.");
      }
    } finally {
      active.current = null;
      if (!signal.aborted) setProgress("");
    }
  }

  return { saved, progress, error, notice, run };
}
