"use client";

import { PayoutPreview, Ribbons, Engraving } from "./payout-art";
import { MotionConfig, motion } from "motion/react";
import dynamic from "next/dynamic";
import { historyRows } from "./wallet-history";
const WalletPayout = dynamic(
  () => import("./wallet-payout").then((m) => m.WalletPayout),
  { ssr: false, loading: () => <p role="status">Loading Stellar Testnet…</p> },
);
const PassMaker = dynamic(
  () => import("./wallet-payout").then((m) => m.PassMaker),
  { ssr: false },
);
const ClaimCode = dynamic(
  () => import("./wallet-payout").then((m) => m.ClaimCode),
  { ssr: false },
);
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  formatStroops as fmt,
  parseXlmToStroops as parse,
  MAX_STROOPS,
} from "@recall/domain";

type Row = {
  seller: string;
  order: string;
  alias: string;
  value: string;
  status?: string;
  claimed?: string;
};
type Show = {
  id: string;
  title: string;
  date: string;
  rows: Row[];
  funded?: string;
  rule?: string;
  kind?: string;
};

type View = "events" | "event" | "review" | "ledger" | "ticket" | "find";
const empty: Show = { id: "", title: "", date: "", rows: [] };
const key = "recall.events.v1";
const demos = [
  {
    kind: "Flight refunds",
    title: "Flight AX 204",
    status: "cancelled",
    other: "rebooked",
    seller: "Airline",
    ref: "AX",
    values: [120, 200, 100, 60],
  },
  {
    kind: "Presale",
    title: "Orbit sale refunds",
    status: "refundable",
    other: "pending",
    seller: "Orbit",
    ref: "OR",
    values: [45, 50, 35, 30],
  },
  {
    kind: "Reimbursements",
    title: "Fieldwork expenses",
    status: "approved",
    other: "pending",
    seller: "Field",
    ref: "EX",
    values: [30, 13, 42, 24],
  },
  {
    kind: "Event refunds",
    title: "Summit passes",
    status: "cancelled",
    other: "transferred",
    seller: "Summit",
    ref: "SP",
    values: [70, 80, 20, 45],
  },
];
const header = "seller_id,order_id,recipient_address,amount_xlm,status";
function example(i: number) {
  const d = demos[i];
  return [
    header,
    ...d.values.map((v, j) =>
      [
        d.seller,
        d.ref + "-" + (101 + j),
        "Demo-" + (j + 1),
        v,
        j === 3 ? d.other : d.status,
      ].join(","),
    ),
  ].join("\n");
}
const norm = (v: string) => v.trim().toLowerCase();
function decode(text: string): Row[] {
  if (!text.trim()) return [];
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (lines.length > 1001)
    throw Error("Use up to 1,000 synthetic rows in this browser.");
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const cells = (line: string) =>
    line.split(sep).map((v) => v.trim().replace(/^"([^"]*)"$/, "$1"));
  const cols = cells(lines[0])
    .map(norm)
    .map((n) => (n === "booking_email" ? "recipient_address" : n));
  const names = header.split(",");
  if (
    names.slice(0, 4).some((n) => !cols.includes(n)) ||
    new Set(cols).size !== cols.length ||
    cols.some((n) => !names.includes(n))
  )
    throw Error(
      "Use the template headers. The status column is optional for a pre-approved list.",
    );
  return lines.slice(1).map((line, i) => {
    const values = cells(line);
    if (values.some((v) => v.startsWith("PASS-")))
      throw Error(
        "Only include public Recall IDs. Remove private passes from your list.",
      );
    if (
      values.length !== cols.length ||
      values.some((v) => v.includes('"') || v.length > 80)
    )
      throw Error(
        "Check columns on line " +
          (i + 2) +
          ". Use simple values without embedded quotes or commas.",
      );
    const [seller, order, alias, value, status] = names.map(
      (n) => values[cols.indexOf(n)],
    );
    if (cols.includes("status") && !status)
      throw Error("Missing status on line " + (i + 2) + ".");
    return {
      seller,
      order,
      alias,
      value,
      status: status ? norm(status) : "approved",
    };
  });
}
function preview(text: string) {
  try {
    const data = decode(text);
    return { data, error: validate(data) };
  } catch (e) {
    return {
      data: [],
      error: e instanceof Error ? e.message : "Check the imported data.",
    };
  }
}
function total(rows: Row[]) {
  return rows.reduce((n, row) => n + parse(row.value), 0n);
}
function validate(rows: Row[]) {
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const label = "Order " + (i + 1);
    if (![r.seller, r.alias, r.order].every((v) => v.trim()))
      return label + " needs a source, reference and recipient ID.";
    const id = JSON.stringify([
      r.seller.trim().toLowerCase(),
      r.order.trim().toLowerCase(),
    ]);
    if (seen.has(id))
      return label + " repeats an order ID for the same seller.";
    seen.add(id);
    try {
      parse(r.value);
    } catch {
      return (
        label + " needs a positive XLM amount with up to 7 decimal places."
      );
    }
  }
  if (total(rows) > MAX_STROOPS)
    return "The combined amount exceeds the XLM limit.";
  return "";
}
function read(): Show[] {
  const saved = JSON.parse(localStorage.getItem(key) ?? "[]") as Show[];
  if (
    !Array.isArray(saved) ||
    saved.some((s) => !s.title || !s.rows?.length || validate(s.rows))
  )
    throw Error();
  return saved;
}

export default function Refunds({ organizerDraft = false }: { organizerDraft?: boolean }) {
  const [shows, setShows] = useState<Show[]>([]);
  const [show, setShow] = useState<Show>(empty);
  const [view, setView] = useState<View>(organizerDraft ? "event" : "events");
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  const [choice, choose] = useState(0);
  const [csv, edit] = useState("");
  const [rule, filter] = useState("");
  const [code, setCode] = useState("");
  const [source, setSource] = useState("");
  const [lookup, setLookup] = useState(false);
  const [message, notify] = useState("");
  const [query, search] = useState("");
  const [testnet, setTestnet] = useState(organizerDraft);
  const [shared, setShared] = useState("");
  const [recent, setRecent] = useState<ReturnType<typeof historyRows>>([]);
  const live = testnet && (view === "event" || view === "review");
  const [busy, loading] = useState(false);
  useEffect(() => {
    function load(initial = false) {
      setRecent(historyRows());
      if (initial)
        setShared(new URLSearchParams(location.search).get("payout") || "");
      try {
        setShows(read());
        setReady(true);
        const id = new URLSearchParams(location.search).get("claim");
        if (initial && id) {
          const target = read().find((s) => s.id === id);
          if (target) {
            setShow(target);
            setView("find");
          } else
            setError(
              "This claim link only works in the browser that created it.",
            );
        }
      } catch {
        setError(
          "Can’t load events. Check browser storage or try a new browser profile.",
        );
      }
    }
    load(true);
    const refresh = () => load();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  function go(next: View) {
    if (organizerDraft && next === "events") {
      location.assign(new URL("/organizer", location.origin));
      return;
    }
    if (shared) {
      setShared("");
      history.replaceState(null, "", location.pathname);
    }
    setError("");
    notify("");
    if (next === "events") {
      search("");
      setRecent(historyRows());
    }
    setView(next);
    if (next === "events" && location.search)
      history.replaceState(null, "", location.pathname);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(".rc h1")
        ?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }
  function save(s: Show, next: View) {
    try {
      const all = read();
      const existing = all.find((a) => a.id === s.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(show)) {
        setShow(existing);
        setShows(all);
        go("ledger");
        setError(
          "This event changed in another tab. Review the latest totals.",
        );
        return;
      }
      const updated = [s, ...all.filter((a) => a.id !== s.id)];
      localStorage.setItem(key, JSON.stringify(updated));
      setShows(updated);
      setShow(s);
      go(next);
    } catch {
      setError("Couldn’t save this change. Check browser storage and retry.");
    }
  }

  const demo = demos[choice];
  const { data, error: issue } = preview(csv);
  const counts = new Map<string, number>();
  for (const r of data) counts.set(r.status!, (counts.get(r.status!) ?? 0) + 1);
  const statuses = [...counts.keys()];
  const selected = data.filter((r) => r.status === rule);
  const draft = view === "event";
  const list = draft ? (issue ? [] : selected) : show.rows;
  const sum = total(list);
  const paid = list.filter((r) => r.claimed);
  const row = show.rows[index];
  const home = view === "events" && !shared;
  const kind = Math.max(
    0,
    demos.findIndex((d) => d.kind === show.kind),
  );
  const money = (n: bigint) => fmt(n) + " XLM";
  const balance = sum - total(paid);
  const matches =
    view === "ledger"
      ? list
          .map((r, i) => ({ r, i }))
          .filter(({ r }) =>
            norm(r.seller + " " + r.order + " " + r.alias).includes(
              norm(query),
            ),
          )
      : [];
  function start(i: number, filled: boolean) {
    setTestnet(!filled);
    choose(i);
    setShow({
      ...empty,
      kind: demos[i].kind,
      title: filled ? demos[i].title : "",
    });
    edit(filled ? example(i) : "");
    filter(filled ? demos[i].status : "");
    go("event");
  }
  function find(s: Show) {
    setShow(s);
    setCode("");
    setSource("");
    setLookup(true);
    go("find");
  }
  function ticket(i: number, fromLookup = false) {
    setIndex(i);
    setLookup(fromLookup);
    go("ticket");
  }
  function input(text: string) {
    edit(text);
    filter("");
    setError("");
  }
  const top = (
    <header>
      <button className="brand" disabled={busy} onClick={() => go("events")}>
        <svg
          width="34"
          height="34"
          viewBox="0 0 40 40"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          aria-hidden="true"
        >
          {[0, 1, 2].map((i) => (
            <path
              key={i}
              d={
                "M" +
                (3 + i * 7) +
                " 36V" +
                (14 + i * 5) +
                " Q" +
                (3 + i * 7) +
                " " +
                (4 + i * 5) +
                " " +
                (13 + i * 7) +
                " " +
                (4 + i * 5) +
                " H26 A" +
                (11 - i * 3) +
                " " +
                (11 - i * 3) +
                " 0 0 1 " +
                (28 - i * 2) +
                " " +
                (26 - i * 2) +
                " L" +
                (36 - i * 7) +
                " 36"
              }
            />
          ))}
        </svg>{" "}
        Recall
      </button>
      <nav className="hero-actions">
        <a className="organizer-entry" href="/organizer">Organizer</a>
        {home && (
          <a className="nav-list" href="#payouts">
            Your payouts
          </a>
        )}
        <button disabled={busy} onClick={() => find(empty)}>
          Find a claim
        </button>
        <Link className="button-primary" href="/demo">
          Guided demo ↗
        </Link>
      </nav>
    </header>
  );
  const alert = error && (
    <p className="issue" role="alert">
      {error}
    </p>
  );
  return (
    <MotionConfig reducedMotion="user">
      <main className="rc">
        {top}
        {shared ? (
          <WalletPayout
            code={shared}
            onBusy={loading}
            onHome={() => go("events")}
          />
        ) : home ? (
          <>
            <section className="pitch">
              <Ribbons choice={choice} />
              <div className="lead">
                <h1 tabIndex={-1}>
                  One link. <em>Many payouts.</em>
                </h1>
                <p>
                  Fund one list. Let each eligible recipient claim their share.
                </p>
                <div className="actions">
                  <button
                    className="primary"
                    disabled={!ready}
                    onClick={() => start(choice, false)}
                  >
                    Create a payout <span aria-hidden="true">→</span>
                  </button>
                  <button className="secondary" onClick={() => find(empty)}>
                    Find my claim
                  </button>
                </div>
              </div>
              <PayoutPreview
                choice={choice}
                onSelect={choose}
                demo={demo}
                onOpen={() => start(choice, true)}
              />
              <small className="simulation">
                Examples use simulated XLM · Create a payout for Testnet
              </small>
            </section>
            <section className="campaigns" id="payouts">
              <div className="bar">
                <h2>Your payouts</h2>
                <small>Opened in this browser</small>
              </div>
              {alert}
              {!ready && !error && <p role="status">Loading saved payouts…</p>}
              {recent.map((r) => (
                <a key={r.code} className="entry" href={"/?payout=" + r.code}>
                  <span>
                    {r.title || "Testnet payout"}
                    <small>Stellar Testnet · {r.code.slice(-8)}</small>
                  </span>
                  <span>{r.confirmed ? "On-chain" : r.failed ? "Transaction failed" : "Check status"}</span>
                  <b>Open ↗</b>
                </a>
              ))}
              {shows.map((s) => (
                <button
                  className="entry"
                  key={s.id}
                  onClick={() => {
                    setShow(s);
                    go("ledger");
                  }}
                >
                  <span>
                    {s.title}
                    <small>{s.kind || "Refunds"} · Simulation</small>
                  </span>
                  <span>
                    {s.rows.filter((r) => r.claimed).length} of {s.rows.length}{" "}
                    claimed
                  </span>
                  <b>{money(total(s.rows))} ↗</b>
                </button>
              ))}
              {ready && (
                <button className="entry" onClick={() => start(choice, true)}>
                  <span>
                    {demo.title}
                    <small>{demo.kind} · Example</small>
                  </span>
                  <span>3 eligible of 4</span>
                  <b>Try example ↗</b>
                </button>
              )}
            </section>
          </>
        ) : (
          <section className="workspace">
            <div className="bar crumbs">
              <button
                disabled={busy}
                onClick={() => {
                  if (view === "ticket") {
                    if (lookup) find(show);
                    else go("ledger");
                  } else if (view === "review") go("event");
                  else go("events");
                }}
              >
                ←{" "}
                {view === "ticket"
                  ? lookup
                    ? "Find a claim"
                    : "Ledger"
                  : view === "review"
                    ? "Edit list"
                    : organizerDraft ? "Campaigns" : "Home"}
              </button>
              <small>
                {live
                  ? "Stellar Testnet · No cash value"
                  : view === "find"
                    ? "Testnet or local lookup"
                    : "Local simulation · No real funds"}
              </small>
            </div>
            <div className={"split stage-" + view}>
              <div className="task-body" key={view + (row?.claimed ?? "")}>
                {draft && (
                  <>
                    <h1 tabIndex={-1}>
                      Create a <em>payout</em>
                    </h1>
                    <p>
                      Paste a spreadsheet or upload a CSV. Use fictional data
                      only.
                    </p>
                    {!organizerDraft && <div
                      className="mode-choice"
                      role="group"
                      aria-label="Payout network"
                    >
                      {[true, false].map((on) => (
                        <button
                          key={String(on)}
                          aria-pressed={testnet === on}
                          onClick={() => setTestnet(on)}
                        >
                          {on ? "Stellar Testnet" : "Local sandbox"}
                        </button>
                      ))}
                    </div>}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!show.title.trim())
                          return setError("Name the payout.");
                        if (
                          !live &&
                          data.some((row) => row.alias.includes("@"))
                        )
                          return setError(
                            "Use fictional recipient IDs in the local simulation. Email payouts require Testnet.",
                          );
                        if (live && selected.length > 10)
                          return setError(
                            "Testnet accepts at most 10 eligible rows.",
                          );
                        if (issue || !selected.length)
                          return setError(
                            issue || "Choose an eligible status.",
                          );
                        setShow({
                          ...show,
                          title: show.title.trim(),
                          rule,
                          rows: selected,
                        });
                        go("review");
                      }}
                    >
                      <div className="pair">
                        <label>
                          Payout name
                          <input
                            required
                            autoComplete="off"
                            maxLength={55}
                            placeholder={demo.title}
                            value={show.title}
                            onChange={(e) =>
                              setShow({ ...show, title: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          Purpose
                          <select
                            value={show.kind}
                            onChange={(e) =>
                              setShow({ ...show, kind: e.target.value })
                            }
                          >
                            {demos.map((d) => (
                              <option key={d.kind}>{d.kind}</option>
                            ))}
                            <option>Other</option>
                          </select>
                        </label>
                      </div>
                      <div className="bar">
                        <b>Recipient list</b>
                        <a
                          className="under"
                          download="recall-template.csv"
                          href={
                            "data:text/csv;charset=utf-8," +
                            encodeURIComponent(
                              live
                                ? header + "\nSource,REF-001,,1,approved"
                                : example(kind),
                            )
                          }
                        >
                          Download CSV template ↓
                        </a>
                      </div>
                      {live && <PassMaker issuer />}
                      <textarea
                        disabled={busy}
                        aria-label="Recipient list"
                        placeholder={
                          header +
                          (live
                            ? "\nSource,REF-001,booking@example.com,1,approved"
                            : "\nSource,REF-001,Demo-1,45,approved")
                        }
                        value={csv}
                        onChange={(e) => input(e.target.value)}
                      />
                      <div className="bar tools">
                        <label className="upload">
                          ↑ Upload CSV
                          <input
                            type="file"
                            disabled={busy}
                            accept=".csv,text/csv"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              e.target.value = "";
                              loading(true);
                              input("");
                              try {
                                if (file.size > 500000) throw Error();
                                input(await file.text());
                              } catch {
                                setError("Choose a readable CSV under 500 KB.");
                              } finally {
                                loading(false);
                              }
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (live) {
                              input(header + "\nSource,REF-001,,1,approved");
                              filter("approved");
                              return;
                            }
                            input(example(kind));
                            filter(demos[kind].status);
                            if (!show.title.trim())
                              setShow({ ...show, title: demos[kind].title });
                          }}
                        >
                          {live ? "Insert template" : "Use sample list ↗"}
                        </button>
                      </div>
                      {issue && (
                        <p className="issue" role="alert">
                          {issue}
                        </p>
                      )}
                      <label>
                        Who qualifies?
                        <select
                          required
                          value={rule}
                          onChange={(e) => {
                            filter(e.target.value);
                            setError("");
                          }}
                        >
                          <option value="">
                            Choose a status from your list
                          </option>
                          {statuses.map((s) => (
                            <option key={s} value={s}>
                              Status is {s} ({counts.get(s)})
                            </option>
                          ))}
                        </select>
                      </label>
                      <small>
                        Recall uses the status in your list. It does not check
                        external records. Without a status column, every row is
                        pre-approved.{" "}
                        {live
                          ? "Use a booking email, G… address or public RID-… ID in recipient_address. Never upload private passes. Up to 10 eligible rows, valid for 24 hours. Addresses and amounts are public. Keep names and references fictional."
                          : "Up to 1,000 rows locally."}
                      </small>
                      <button
                        className="primary"
                        disabled={busy || !!issue || !selected.length}
                      >
                        Review {selected.length} eligible →
                      </button>
                    </form>
                  </>
                )}
                {view === "review" && (
                  <>
                    <h1 tabIndex={-1}>
                      Review <em>payout</em>
                    </h1>
                    <p>
                      Only rows marked <b>{rule}</b> can claim. Funding locks{" "}
                      {live
                        ? "these allocations on Stellar Testnet for 24 hours. Verify each recipient below. Recipients need the listed wallet, mailbox or private pass."
                        : "this list in your browser."}
                    </p>
                    <div className="records">
                      {data.map((r, i) => (
                        <div key={i} className="line">
                          <span>
                            {r.seller} · {r.order}
                            <small>
                              {r.alias} · {r.status}
                            </small>
                          </span>
                          <b>
                            {r.status === rule
                              ? money(parse(r.value))
                              : "Excluded"}
                          </b>
                        </div>
                      ))}
                    </div>
                    {live ? (
                      <WalletPayout
                        title={show.title}
                        returnToOrganizer={organizerDraft}
                        onBusy={loading}
                        payments={list.map((r) => ({
                          recipient: r.alias,
                          amount: parse(r.value),
                        }))}
                      />
                    ) : (
                      <button
                        className="primary"
                        onClick={() =>
                          save(
                            {
                              ...show,
                              id: crypto.randomUUID(),
                              funded: new Date().toISOString(),
                            },
                            "ledger",
                          )
                        }
                      >
                        Simulate funding {money(sum)} →
                      </button>
                    )}
                  </>
                )}
                {view === "ledger" && (
                  <>
                    <span className="eyeline">Payout ledger</span>
                    <h1 tabIndex={-1}>{show.title}</h1>
                    <p>
                      {paid.length === list.length
                        ? "All payouts claimed. Open any receipt below."
                        : "One link for all eligible recipients. In this sandbox the link works only in this browser profile."}
                    </p>
                    <div className="actions">
                      <button className="primary" onClick={() => find(show)}>
                        Open claim page ↗
                      </button>
                      <button
                        className="under"
                        onClick={async () => {
                          const url = location.origin + "/?claim=" + show.id;
                          try {
                            await navigator.clipboard.writeText(url);
                            notify("Local link copied");
                          } catch {
                            notify(url);
                          }
                        }}
                      >
                        Copy local link
                      </button>
                    </div>
                    <p role="status">{message}</p>
                    {list.length > 5 && (
                      <label>
                        Search allocations
                        <input
                          type="search"
                          placeholder="Source, reference or recipient ID"
                          value={query}
                          onChange={(e) => search(e.target.value)}
                        />
                      </label>
                    )}
                    <div className="records">
                      {!matches.length && (
                        <p role="status">No matching reference or recipient.</p>
                      )}
                      {matches.map(({ r, i }) => (
                        <button
                          className="line"
                          key={i}
                          onClick={() => ticket(i)}
                        >
                          <span>
                            {r.seller} · {r.order}
                            <small>{r.alias}</small>
                          </span>
                          <b>
                            {money(parse(r.value))}
                            <small>
                              {r.claimed ? "View receipt" : "Preview claim"} ↗
                            </small>
                          </b>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {view === "find" && (
                  <>
                    <h1 tabIndex={-1}>
                      Find your <em>claim</em>
                    </h1>
                    <ClaimCode />
                    <h2>Local simulation</h2>
                    {!shows.length ? (
                      <>
                        <p>
                          No funded payouts in this browser yet. Fund an example
                          and check eligibility using its source and reference.
                        </p>
                        <button
                          className="primary"
                          onClick={() => start(choice, true)}
                        >
                          Try {demo.title} →
                        </button>
                      </>
                    ) : (
                      <>
                        <p>
                          Use the source and reference from your confirmation.
                          This local lookup simulates eligibility and does not
                          verify identity.
                        </p>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const i = list.findIndex(
                              (r) =>
                                norm(r.order) === norm(code) &&
                                norm(r.seller) === norm(source),
                            );
                            if (i < 0)
                              return setError(
                                "No eligible match. Check the payout, source and reference.",
                              );
                            ticket(i, true);
                          }}
                        >
                          <label>
                            Payout
                            <select
                              required
                              value={show.id}
                              onChange={(e) =>
                                find(
                                  shows.find((s) => s.id === e.target.value) ??
                                    empty,
                                )
                              }
                            >
                              <option value="">Choose a payout</option>
                              {shows.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.title} · {s.id.slice(0, 6)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Source
                            <input
                              required
                              value={source}
                              onChange={(e) => setSource(e.target.value)}
                              placeholder="Airline"
                            />
                          </label>
                          <label>
                            Reference
                            <input
                              required
                              value={code}
                              onChange={(e) => setCode(e.target.value)}
                              placeholder="AX-101"
                            />
                          </label>
                          <button className="primary">
                            Check eligibility →
                          </button>
                        </form>
                      </>
                    )}
                  </>
                )}
                {view === "ticket" && row && (
                  <>
                    <h1 tabIndex={-1}>
                      {row.claimed ? (
                        <>
                          Claim <em>receipt</em>
                        </>
                      ) : (
                        <>
                          You <em>qualify</em>
                        </>
                      )}
                    </h1>
                    <p>
                      {row.claimed
                        ? "Claim recorded in this browser. No funds were transferred."
                        : "Confirm the recipient ID and amount before claiming."}
                    </p>
                    {[
                      ["Payout", show.title],
                      ["Recipient ID", row.alias],
                      ["Reference", row.seller + " · " + row.order],
                      ...(row.claimed
                        ? [
                            ["Claimed", new Date(row.claimed).toLocaleString()],
                            ["Receipt", show.id + "-" + (index + 1)],
                          ]
                        : []),
                    ].map(([k, v]) => (
                      <div className="line" key={k}>
                        <span>{k}</span>
                        <b>{v}</b>
                      </div>
                    ))}
                    {!row.claimed ? (
                      <button
                        className="primary"
                        onClick={() =>
                          save(
                            {
                              ...show,
                              rows: list.map((r, j) =>
                                j === index
                                  ? { ...r, claimed: new Date().toISOString() }
                                  : r,
                              ),
                            },
                            "ticket",
                          )
                        }
                      >
                        Claim {money(parse(row.value))} →
                      </button>
                    ) : (
                      <button
                        className="primary"
                        onClick={() => go(lookup ? "events" : "ledger")}
                      >
                        {lookup ? "Done" : "Return to ledger"} →
                      </button>
                    )}
                  </>
                )}
                {alert}
              </div>
              <motion.aside
                layoutId="payout-summary"
                layout="position"
                transition={{
                  layout: { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
                }}
                aria-live="polite"
                className={
                  view === "find"
                    ? "guide"
                    : view === "ticket" && row?.claimed
                      ? "slip collected"
                      : "slip"
                }
              >
                {view === "find" ? (
                  <>
                    <h2>
                      How it <em>works</em>
                    </h2>
                    <p>
                      Use your booking email, private pass or wallet address to
                      find open payouts. If you have a campaign link, you can
                      open it directly. A booking reference alone cannot unlock
                      funds.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="slip-head">
                      <span>{show.kind || "Payout"}</span>
                      <span>
                        {view === "ticket" && row?.claimed
                          ? "✓ Recorded"
                          : live
                            ? "Testnet"
                            : "Sandbox"}
                      </span>
                    </div>
                    <h2>
                      {view === "ticket"
                        ? row.claimed
                          ? "Claimed"
                          : "Available"
                        : view === "ledger"
                          ? "Remaining"
                          : "Funding total"}
                    </h2>
                    <strong>
                      {money(
                        view === "ticket"
                          ? parse(row.value)
                          : view === "ledger"
                            ? balance
                            : sum,
                      )}
                    </strong>
                    {view === "ledger" && (
                      <div className="line">
                        <span>Paid out</span>
                        <b>{money(total(paid))}</b>
                      </div>
                    )}
                    {view === "ledger" && (
                      <progress
                        aria-label="Claims completed"
                        value={paid.length}
                        max={list.length}
                      />
                    )}
                    {view !== "ticket" && (
                      <>
                        <div className="line">
                          <span>
                            {view === "ledger" ? "Claimed" : "Eligible"}
                          </span>
                          <b>
                            {view === "ledger"
                              ? paid.length + " of " + list.length
                              : list.length + " of " + data.length}
                          </b>
                        </div>
                        <div className="line">
                          <span>Eligibility</span>
                          <b>
                            {(draft ? rule : show.rule) || "Pre-approved list"}
                          </b>
                        </div>
                      </>
                    )}
                  </>
                )}
                {view !== "find" && <Engraving />}
              </motion.aside>
            </div>
          </section>
        )}
      </main>
    </MotionConfig>
  );
}
