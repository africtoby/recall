"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, motion } from "motion/react";

// Rasterize the engraving only at its display size. Switching examples moves
// the finished layer without retracing hundreds of curves on every frame.
export function Ribbons({ choice }: { choice: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const context = el.getContext("2d");
    if (!context) return;
    const ctx = context;
    function draw() {
      if (!el) return;
      const w = el.clientWidth,
        h = el.clientHeight,
        d = Math.min(devicePixelRatio, 2);
      if (!w || !h) return;
      if (el.width !== Math.floor(w * d) || el.height !== Math.floor(h * d)) {
        el.width = w * d;
        el.height = h * d;
      }
      ctx.setTransform((w * d) / 1440, 0, 0, (h * d) / 540, 0, 0);
      ctx.clearRect(0, 0, 1440, 540);
      const base = 235;
      for (let band = 0; band < 3; band++) {
        const count = band === 1 ? 168 : 100;
        const gradient = ctx.createLinearGradient(0, 0, 1440, 0);
        [0, 0.105, 0.205, 0.35, 0.5, 0.66, 0.77, 0.89, 1].forEach((pos, i) => {
          const tones = [
            [70, 65, 50, 86, 92, 82, 67, 70, 56],
            [34, 59, 41, 74, 89, 54, 38, 68, 30],
            [45, 66, 56, 78, 86, 70, 48, 39, 62],
          ];
          gradient.addColorStop(
            pos,
            "hsl(" +
              (base + (i % 3) * 6 - band * 3) +
              " 91% " +
              tones[band][i] +
              "%)",
          );
        });
        ctx.strokeStyle = gradient;
        for (let k = 0; k < count; k++) {
          const t = k / (count - 1),
            a = Math.sin(t * Math.PI),
            b = Math.cos(t * Math.PI);
          ctx.beginPath();
          if (band === 0) {
            ctx.moveTo(-20, 90 + 280 * t);
            ctx.bezierCurveTo(225, 400 - 430 * t, 295, 50 + 465 * t, 695, 312);
            ctx.bezierCurveTo(
              1020,
              412 - 170 * t,
              1180,
              405 - 465 * t,
              1460,
              72 + 262 * t - 55,
            );
          } else if (band === 1) {
            ctx.moveTo(-15, 82 + 205 * t);
            ctx.bezierCurveTo(
              155,
              -7 + 470 * t + 55,
              269,
              555 - 480 * t,
              638,
              290 + 60 * b,
            );
            ctx.bezierCurveTo(
              1070,
              58 + 420 * t,
              1100,
              111 + 465 * t,
              1455,
              285 - 202 * t,
            );
          } else {
            ctx.moveTo(-10, 246 + 134 * t);
            ctx.bezierCurveTo(
              250,
              510 - 310 * t,
              350,
              111 + 415 * t,
              735,
              322 + 50 * a,
            );
            ctx.bezierCurveTo(
              1030,
              528 - 240 * t,
              1245,
              98 + 196 * t + 55,
              1460,
              317 + 80 * t,
            );
          }
          ctx.lineWidth = band === 1 ? 1.14 : 0.78;
          ctx.globalAlpha = band === 1 ? 0.46 + 0.35 * a : 0.22 + 0.3 * a;
          ctx.stroke();
        }
      }
    }
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <canvas
      className="ribbons"
      ref={canvas}
      aria-hidden="true"
      data-example={choice}
    />
  );
}

const examples = ["Flights", "Presale", "Expenses", "Events"];
export function PayoutPreview({
  choice,
  onSelect,
  onOpen,
  demo,
}: {
  choice: number;
  onSelect: (i: number) => void;
  onOpen: () => void;
  demo: { title: string; kind: string; values: number[]; ref: string };
}) {
  return (
    <div className="preview">
      <div className="examples" role="group" aria-label="Payout examples">
        <div className="example-track">
          {examples.map((title, i) => (
            <button
              key={title}
              type="button"
              aria-pressed={i === choice}
              onClick={() => onSelect(i)}
            >
              {title}
            </button>
          ))}
          {/* Counter-translate the white type so it stays registered with the
              buttons while the pill reveals it, including during reversals. */}
          <span
            className="current-example"
            aria-hidden="true"
            style={{ transform: "translate3d(" + choice * 100 + "%,0,0)" }}
          >
            <span
              className="example-ink"
              style={{ transform: "translate3d(" + -choice * 25 + "%,0,0)" }}
            >
              {examples.map((title) => (
                <span key={title}>{title}</span>
              ))}
            </span>
          </span>
        </div>
      </div>
      <motion.button
        layoutId="payout-summary"
        transition={{ layout: { duration: 0.42, ease: [0.22, 1, 0.36, 1] } }}
        className="payout-sheet"
        aria-label={"Try " + demo.kind + " example"}
        onClick={onOpen}
      >
        <span className="sheet-label">
          <span>{demo.title}</span>
          <span>
            Try example <span aria-hidden="true">↗</span>
          </span>
        </span>
        <PayoutBreakdown values={demo.values} prefix={demo.ref} />
      </motion.button>
    </div>
  );
}

// Only the three illustrative whole-XLM shares are animated. The form always
// receives the original sample. Derive the displayed total from the same frame.
function PayoutBreakdown({
  values,
  prefix,
}: {
  values: number[];
  prefix: string;
}) {
  const [frame, setFrame] = useState(() => ({
    shares: values.slice(0, 3),
    phase: 1,
  }));
  const visible = useRef(frame);
  useLayoutEffect(() => {
    const target = values.slice(0, 3);
    const {shares: from, phase: lastPhase} = visible.current;
    const unchanged = from.every((v, i) => v === target[i]);
    if (unchanged && lastPhase === 1) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function paint(phase: number) {
      // Ease out the count while the light continues through to the terminals.
      const progress = 1 - (1 - phase) ** 2;
      const shares = target.map((v, i) =>
        Math.round(from[i] + (v - from[i]) * progress),
      );
      visible.current = { shares, phase };
      setFrame(visible.current);
    }
    if (reduced.matches || unchanged) {
      paint(1);
      return;
    }
    const clock = animate(0, 1, {
      duration: 0.42,
      ease: "linear",
      onUpdate: paint,
    });
    function finish() {
      clock.stop();
      paint(1);
    }
    reduced.addEventListener("change", finish);
    return () => {
      clock.stop();
      reduced.removeEventListener("change", finish);
    };
  }, [values]);

  const { shares, phase } = frame;
  const travel = Math.min(1, phase / 0.83);
  const arrival = Math.max(0, (phase - 0.56) / 0.44);
  const pulse = Math.sin(Math.PI * arrival);
  return (
    <span className="distribution">
      <span className="principal">
        {shares.reduce((a, b) => a + b, 0)} <small>XLM</small>
      </span>
      <svg
        className="branches"
        viewBox="0 0 450 62"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {[75, 225, 375].map((end) => {
          const curve = "M225 2 C225 32 " + end + " 13 " + end + " 52";
          return (
            <g key={end} fill="none" strokeLinecap="round">
              <path d={curve} stroke="currentColor" strokeWidth="1.4" />
              <path
                d={curve}
                pathLength={1}
                stroke="#3525d6"
                strokeWidth="2.9"
                strokeDasharray=".28 1.1"
                strokeDashoffset={0.28 - 1.28 * travel}
                opacity={Math.sin(Math.PI * travel)}
              />
              <circle
                cx={end}
                cy="52"
                r={4 + 5 * arrival}
                fill="currentColor"
                opacity={0.22 * pulse}
              />
              <circle
                cx={end}
                cy="52"
                r={3.5 + 1.25 * pulse}
                fill="currentColor"
              />
            </g>
          );
        })}
      </svg>
      <span className="shares">
        {shares.map((v, i) => (
          <span key={i}>
            <b style={{ transform: "translateY(" + -2 * pulse + "px)" }}>
              {v} XLM
            </b>
            <small>
              {prefix}-{101 + i}
            </small>
          </span>
        ))}
      </span>
    </span>
  );
}

export function Engraving() {
  return (
    <svg
      className="engraving"
      viewBox="0 0 380 78"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {Array.from({ length: 48 }, (_, i) => (
        <path
          key={i}
          d={
            "M-2 " +
            (63 - i * 0.85) +
            " C85 " +
            (-49 + i * 2.8) +
            " 141 " +
            (130 - 2 * i) +
            " 211 " +
            (45 - i * 0.21) +
            " S310 " +
            (74 - i * 2.35) +
            " 383 " +
            (15 + i)
          }
          stroke="currentColor"
          strokeWidth=".75"
          opacity=".55"
          fill="none"
        />
      ))}
    </svg>
  );
}

