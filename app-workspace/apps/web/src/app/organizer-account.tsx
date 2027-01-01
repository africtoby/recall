"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { organizerApi as api, OrganizerError, type Profile, type AccountResponse } from "./organizer-api";
import OrganizerCampaigns from "./organizer-campaigns";
import { Engraving } from "./payout-art";

const accountEvent = "recall.organizer.session";

export default function OrganizerAccount() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState("Checking session…");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needsSession, setNeedsSession] = useState(true);
  const [mustSignOut, setMustSignOut] = useState(false);
  const action = useRef(0);
  const denied = useRef(false);
  const settings = useRef<HTMLDetailsElement>(null);

  const invalidate = useCallback(() => { action.current++; }, []);

  const clear = useCallback((message: string) => {
    action.current++;
    setProfile(null);
    setName("");
    setPending("");
    setError("");
    setNotice(message);
  }, []);

  const apply = useCallback((next: Profile | null) => {
    setProfile(next);
    setName(next?.name ?? "");
  }, []);

  const expired = useCallback(() => clear("Your organizer session ended. Sign in again."), [clear]);

  function announceSession() {
    try {
      localStorage.setItem(accountEvent, crypto.randomUUID());
    } catch {
      // API authorization still applies when browser storage is unavailable.
    }
  }

  const checkSession = useCallback(async () => {
    const current = ++action.current;
    setPending("Checking session…");
    setError("");
    try {
      const { profile: next } = await api<AccountResponse>("session");
      const changed = next && await import("./wallet-network")
        .then(({ organizerWalletChanged }) => organizerWalletChanged(next.wallet))
        .catch(() => false);
      if (current !== action.current) return;
      setNeedsSession(false);
      if (changed) {
        denied.current = true;
        setMustSignOut(true);
        setNotice("The active wallet or network changed. Sign out before switching accounts.");
      } else if (!denied.current) {
        apply(next);
      }
    } catch (cause) {
      if (current !== action.current) return;
      setNeedsSession(true);
      setError(navigator.onLine && cause instanceof OrganizerError
        ? cause.message : "Could not reach Recall. Check your connection and retry.");
    } finally {
      if (current === action.current) setPending("");
    }
  }, [apply]);

  useEffect(() => {
    document.title = "Organizer · Recall";
    const initial = window.setTimeout(() => void checkSession(), 0);
    const changed = (event: StorageEvent) => {
      if (event.key !== accountEvent) return;
      clear("Your organizer session changed in another tab.");
      if (!denied.current) void checkSession();
    };
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted || denied.current) return;
      clear("");
      void checkSession();
    };
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", restored);
    return () => {
      window.clearTimeout(initial);
      invalidate();
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", restored);
    };
  }, [checkSession, clear, invalidate]);

  const owner = profile?.wallet;
  const expires = profile?.expires;
  useEffect(() => {
    if (!owner || !expires) return;
    let active = true;
    let checking = false;
    const timer = window.setTimeout(expired, Math.max(0, expires * 1000 - Date.now()));
    async function checkWallet() {
      if (!owner || checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const { organizerWalletChanged } = await import("./wallet-network");
        if (await organizerWalletChanged(owner) && active) {
          denied.current = true;
          clear("The active wallet or network changed. Sign out before switching accounts.");
          setMustSignOut(true);
        }
      } catch {
        // A missing wallet extension does not invalidate a browser session.
      } finally {
        checking = false;
      }
    }
    const poll = window.setInterval(checkWallet, 3000);
    window.addEventListener("focus", checkWallet);
    document.addEventListener("visibilitychange", checkWallet);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(poll);
      window.removeEventListener("focus", checkWallet);
      document.removeEventListener("visibilitychange", checkWallet);
    };
  }, [owner, expires, clear, expired]);

  async function run(label: string, job: () => Promise<void>) {
    const current = ++action.current;
    setPending(label);
    setNotice("");
    setError("");
    try {
      await job();
    } catch (cause) {
      if (current !== action.current) return;
      if (cause instanceof OrganizerError && cause.status === 401 && profile) {
        expired();
        return;
      }
      setError(cause instanceof Error ? cause.message : "Organizer request failed. Try again.");
    } finally {
      if (current === action.current) setPending("");
    }
  }

  async function signIn() {
    const current = action.current;
    const { connect, signOrganizerMessage, organizerNetwork } = await import("./wallet-network");
    const wallet = await connect();
    const { id, message } = await api<{ id: string; message: string }>("challenge", {
      wallet, network: organizerNetwork,
    });
    const signature = await signOrganizerMessage(wallet, message);
    const { profile: next } = await api<AccountResponse>("verify", {
      wallet, network: organizerNetwork, id, signature,
    });
    if (current !== action.current) return;
    apply(next);
    announceSession();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("Saving profile…", async () => {
      const current = action.current;
      const { profile: next } = await api<AccountResponse>("profile", { name });
      if (current !== action.current) return;
      if (next?.wallet !== owner) {
        expired();
        return;
      }
      apply(next);
      setNotice("Organization profile saved.");
    });
  }

  function signOut() {
    denied.current = true;
    apply(null);
    setMustSignOut(true);
    // Remove the private destination from the current browser entry immediately.
    history.replaceState(null, "", "/organizer");
    void run("Signing out…", async () => {
      await api<AccountResponse>("logout", {});
      denied.current = false;
      setMustSignOut(false);
      setNeedsSession(false);
      setNotice("Signed out.");
      announceSession();
    });
  }

  return (
    <main className="rc organizer-shell">
      <div className="organizer-frame">
        <a className="organizer-skip" href="#organizer-content">Skip to organizer content</a>
        <header className="organizer-header">
          {/* The same link navigates in the standalone public Worker. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="brand" href="/">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/recall.svg" width="31" height="31" alt="" />
            Recall
          </a>
          <nav aria-label="Organizer navigation">
            {profile && <a href="#account-settings" onClick={() => {
              if (settings.current) settings.current.open = true;
            }}>Account</a>}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/">Back to Recall</a>
          </nav>
        </header>

        <div id="organizer-content" tabIndex={-1}>
        {profile ? (
          <OrganizerCampaigns key={profile.wallet} wallet={profile.wallet} name={profile.name} onExpired={expired}>
            <details className="organizer-disclosure" id="account-settings" ref={settings} tabIndex={-1}>
              <summary>Account settings</summary>
              <p>Wallet verified on Stellar Testnet <code>{profile.wallet}</code></p>
              <form className="organizer-form" onSubmit={save}>
                <label>Organization name
                  <input name="organization" value={name} onChange={(event) => setName(event.target.value)}
                    autoComplete="off" required maxLength={80} disabled={!!pending} />
                </label>
                <button type="submit" className="secondary" disabled={!!pending || !name.trim() || name.trim() === profile.name}>
                  Save profile
                </button>
                <button type="button" className="secondary" disabled={!!pending} onClick={signOut}>Sign out</button>
              </form>
              <p className="organizer-feedback" role="status">{pending || notice}</p>
              {error && <p className="issue" role="alert">{error}</p>}
            </details>
          </OrganizerCampaigns>
        ) : (
          <section className="organizer-gate">
            <span className="organizer-network">Stellar Testnet</span>
            <h1>Recall <em>Organizer</em></h1>
            <p>Sign in with your Varial Testnet wallet to manage campaigns funded by that wallet.</p>
            {mustSignOut ? (
              <button className="primary" disabled={!!pending} onClick={signOut}>Sign out</button>
            ) : needsSession ? (
              !pending && <button className="primary" onClick={() => void checkSession()}>Retry session</button>
            ) : (
              <button className="primary" disabled={!!pending}
                onClick={() => void run("Waiting for wallet sign-in…", signIn)}>Sign in with Varial</button>
            )}
            <p className="organizer-feedback" role="status">{pending || notice}</p>
            {error && <p className="issue" role="alert">{error}</p>}
            <Engraving />
          </section>
        )}
        </div>
      </div>
    </main>
  );
}
