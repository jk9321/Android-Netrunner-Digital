import React, { useEffect, useLayoutEffect, useState } from "react";
import { SideCode, getCardDefinition } from "../../core";
import { shouldReduceMotion } from "../animations";
import {
  ChallengeFx,
  PSI_RESULT_AT_MS,
  PSI_REVEAL_MS,
  TRACE_HOP_MS,
  TRACE_HOP_START_MS,
  TRACE_MAX_RELAYS,
  traceResolveMs,
  traceResultAtMs,
  useChallengeFx,
} from "../tableFx";

/*
 * Psi Games and traces (rules 10.14, 10.8). Lore: a Psi Game is Jinteki reaching into the Runner's head, so a violet
 * ripple pulls in from the screen edges and the bids are chips that flip together. A trace is the Corp's sysops
 * following the Runner's connection home: amber brackets close in from the screen corners, each point of link is a
 * relay on the route, and the trace's signal burns one charge per relay; a charge left over finds the Runner.
 */

const titleOf = (code: string) =>
  getCardDefinition(code)?.title ?? "Unknown card";

/** One bid chip: a face-down chip (a hex mark) or a face-up number. */
export const PsiChip: React.FC<{
  value?: number | null;
  faceDown?: boolean;
  tone?: "psi" | "corp" | "runner" | "idle";
  className?: string;
  style?: React.CSSProperties;
}> = ({ value, faceDown, tone = "idle", className = "", style }) => {
  const toneClass =
    faceDown || tone === "psi"
      ? "bg-[#1a0d2a] border-purple-500 text-purple-200"
      : tone === "corp"
        ? "bg-[#03161b] border-cyan-400 text-cyan-100"
        : tone === "runner"
          ? "bg-[#1a0610] border-rose-400 text-rose-100"
          : "bg-slate-900 border-slate-600 text-slate-100";
  return (
    <span
      className={`relative inline-flex items-center justify-center w-11 h-11 rounded-full border-2 font-mono font-extrabold text-lg ${toneClass} ${className}`}
      style={style}
    >
      {faceDown ? (
        <span className="block w-4 h-4 border-2 border-current rotate-45" />
      ) : (
        value
      )}
    </span>
  );
};

/**
 * The trace's route: the Corp's node, one relay per point of link (at most TRACE_MAX_RELAYS drawn), the Runner's
 * node. `at` places the signal: -1 at the Corp node, 0..n-1 on a relay, n at the Runner's node.
 */
export const TraceRoute: React.FC<{
  strength: number;
  link: number;
  at?: number;
  charge?: number;
  dead?: boolean;
  width?: number;
}> = ({ strength, link, at = -1, charge, dead = false, width = 300 }) => {
  const n = Math.min(Math.max(link, 0), TRACE_MAX_RELAYS);
  const relayX = (i: number) => 18 + ((i + 1) * (width - 36)) / (n + 1);
  const x = at < 0 ? 9 : at >= n ? width - 9 : relayX(at);
  return (
    <div className="relative h-8" style={{ width }} aria-hidden="true">
      <span className="absolute left-[18px] right-[18px] top-[15px] h-[2px] bg-slate-700" />
      <span className="absolute left-0 top-[7px] w-[18px] h-[18px] border-2 border-cyan-400 bg-[#002a36] rounded-[2px]" />
      <span className="absolute right-0 top-[7px] w-[18px] h-[18px] border-2 border-rose-500 bg-[#24000a] rounded-[2px]" />
      {Array.from({ length: n }, (_, i) => {
        // A relay the signal has reached has burned its charge; the one it died on held
        const held = dead && i === at;
        const burned = !held && at >= i;
        return (
          <span
            key={i}
            className={`absolute top-[9px] w-[14px] h-[14px] rotate-45 border-2 transition-opacity duration-200 ${
              held
                ? "border-rose-300 bg-rose-900"
                : burned
                  ? "border-slate-600 bg-slate-900 opacity-50"
                  : "border-rose-500 bg-[#24000a]"
            }`}
            style={{ left: relayX(i) - 7 }}
          />
        );
      })}
      <span
        className={`absolute left-0 top-[5px] w-[22px] h-[22px] -ml-[11px] rounded-full border-2 border-amber-400 bg-amber-100 text-amber-950 font-mono font-extrabold text-[11px] flex items-center justify-center transition-[transform,opacity] ${
          dead ? "opacity-0" : "opacity-100"
        }`}
        style={{
          transform: `translateX(${x}px)${dead ? " scale(0.3)" : ""}`,
          transitionDuration: `${TRACE_HOP_MS - 20}ms`,
        }}
      >
        {charge ?? strength}
      </span>
    </div>
  );
};

const Panel: React.FC<{
  durationMs: number;
  children: React.ReactNode;
  testId: string;
}> = ({ durationMs, children, testId }) => (
  <div
    data-testid={testId}
    className="fx-challenge-panel fixed left-1/2 top-[16%] z-[72] pointer-events-none w-[23rem] max-w-[calc(100vw-1rem)] rounded-[3px] border border-slate-600 bg-[#0a0f12]/95 shadow-2xl px-4 py-3 font-mono"
    style={{ ["--fx-dur" as string]: `${durationMs}ms` }}
    role="status"
  >
    {children}
  </div>
);

const PsiReveal: React.FC<{
  fx: Extract<ChallengeFx, { phase: "reveal" }>;
  viewer: SideCode | null;
}> = ({ fx, viewer }) => {
  // The viewer's own bid on the left; with no seat (hotseat, spectating) the Corp's
  const mineSide: SideCode = viewer ?? "corp";
  const mine = mineSide === "corp" ? fx.corpBid : fx.runnerBid;
  const theirs = mineSide === "corp" ? fx.runnerBid : fx.corpBid;
  const theirTone = mineSide === "corp" ? "runner" : "corp";
  // Every psi card fires its Corp effect when the bids differ, so a match is the Runner reading the Corp
  const sub =
    viewer === null
      ? fx.match
        ? "the Runner read the Corp"
        : "the Corp outguessed the Runner"
      : fx.match
        ? viewer === "runner"
          ? "you read them"
          : "they read you"
        : viewer === "runner"
          ? "they outguessed you"
          : "you outguessed them";
  const result = fx.match ? "MATCH" : "DIFFER";
  return (
    <Panel durationMs={PSI_REVEAL_MS} testId="psi-reveal">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-purple-300 font-extrabold text-sm truncate">
          PSI GAME · {titleOf(fx.sourceCode).toUpperCase()}
        </span>
        <span className="text-[11px] text-slate-400 shrink-0">
          bids revealed
        </span>
      </div>
      <div className="mt-2 grid grid-cols-2 text-[11px] text-slate-400">
        <span>{viewer ? `YOU (${mineSide.toUpperCase()})` : "CORP"}</span>
        <span className="text-right">
          {viewer ? theirTone.toUpperCase() : "RUNNER"}
        </span>
      </div>
      <div className="relative h-14 flex items-center justify-center gap-6">
        <span
          className={`relative fx-psi-flip ${fx.match ? "fx-psi-meet-l" : ""}`}
        >
          <span className="fx-psi-back absolute inset-0">
            <PsiChip faceDown />
          </span>
          <span className="fx-psi-face block">
            <PsiChip value={mine} tone="psi" />
          </span>
        </span>
        {fx.match ? (
          <span className={`relative fx-psi-flip fx-psi-meet-r`}>
            <span className="fx-psi-back absolute inset-0">
              <PsiChip faceDown />
            </span>
            <span className="fx-psi-face block">
              <PsiChip value={theirs} tone="psi" />
            </span>
          </span>
        ) : (
          <span className="relative fx-psi-flip">
            <span className="fx-psi-back absolute inset-0">
              <PsiChip faceDown />
            </span>
            <span className="fx-psi-face fx-psi-glitch relative inline-block">
              <PsiChip value={theirs} tone={theirTone} />
            </span>
            <span className="fx-psi-ghost absolute inset-0">
              <PsiChip value={theirs} tone={theirTone} />
            </span>
            <span
              className="fx-psi-split-l absolute inset-0"
              style={{ clipPath: "inset(0 50% 0 0)" }}
            >
              <PsiChip value={theirs} tone={theirTone} />
            </span>
            <span
              className="fx-psi-split-r absolute inset-0"
              style={{ clipPath: "inset(0 0 0 50%)" }}
            >
              <PsiChip value={theirs} tone={theirTone} />
            </span>
          </span>
        )}
        {fx.match && (
          <span className="fx-psi-ring absolute left-1/2 top-1/2 -ml-7 -mt-7 w-14 h-14 rounded-full border-2 border-purple-400" />
        )}
      </div>
      <div
        className="fx-challenge-result text-center"
        style={{ animationDelay: `${PSI_RESULT_AT_MS}ms` }}
      >
        <div className="text-[11px] text-slate-400">{sub}</div>
        <div
          className={`text-sm font-extrabold ${fx.match ? "text-purple-300" : theirTone === "corp" ? "text-cyan-300" : "text-rose-300"}`}
        >
          {result}
        </div>
      </div>
    </Panel>
  );
};

/**
 * Where the signal sits on the route at each step of the resolve, and its charge there: step k (1..n) is relay k-1,
 * step n+1 the Runner's node. Each relay burns its share of the link; an unsuccessful trace dies where its charge runs
 * out (a tie on the last relay).
 */
function useTraceHops(fx: Extract<ChallengeFx, { phase: "resolve" }>) {
  const n = Math.min(Math.max(fx.link, 0), TRACE_MAX_RELAYS);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let k = 1; k <= n + 1; k++)
      timers.push(
        setTimeout(
          () => setStep(k),
          TRACE_HOP_START_MS + (k - 1) * TRACE_HOP_MS,
        ),
      );
    return () => timers.forEach(clearTimeout);
  }, [n]);
  const burned = (k: number) =>
    n === 0 ? 0 : Math.round((fx.link * Math.min(k, n)) / n);
  let deathStep = n + 1;
  if (!fx.success) {
    if (fx.strength <= 0) deathStep = 1;
    else
      for (let k = n; k >= 1; k--)
        if (fx.strength - burned(k) <= 0) deathStep = k;
  }
  const s = fx.success ? step : Math.min(step, deathStep);
  const at =
    fx.strength <= 0 && !fx.success ? -1 : s === 0 ? -1 : s <= n ? s - 1 : n;
  return {
    at,
    charge: Math.max(fx.strength - burned(s), 0),
    dead: !fx.success && step >= deathStep,
    done: step >= (fx.success ? n + 1 : deathStep),
  };
}

const TraceResolve: React.FC<{
  fx: Extract<ChallengeFx, { phase: "resolve" }>;
  viewer: SideCode | null;
}> = ({ fx, viewer }) => {
  const { at, charge, dead, done } = useTraceHops(fx);
  const sub = fx.success
    ? "trace successful"
    : fx.strength === fx.link
      ? "a tie goes to the Runner"
      : "the last relay held";
  const result = fx.success
    ? viewer === "runner"
      ? "THEY FOUND YOU"
      : "RUNNER LOCATED"
    : viewer === "runner"
      ? "YOU SLIPPED THE TRACE"
      : "TRACE LOST";
  return (
    <Panel durationMs={traceResolveMs(fx.link)} testId="trace-resolve">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-amber-300 font-extrabold text-sm truncate">
          TRACE [{fx.base}] · {titleOf(fx.sourceCode).toUpperCase()}
        </span>
        <span className="text-[11px] text-slate-400 shrink-0">
          {fx.strength} vs link {fx.link}
        </span>
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-slate-400">
        <span>CORP</span>
        <span>RUNNER</span>
      </div>
      <TraceRoute
        strength={fx.strength}
        link={fx.link}
        at={at}
        charge={charge}
        dead={dead}
        width={336}
      />
      <div className="mt-1 flex justify-between text-[11px]">
        <span className="text-amber-300">STRENGTH {fx.strength}</span>
        <span className="text-rose-300">LINK {fx.link}</span>
      </div>
      {done && (
        <div className="fx-challenge-result text-center mt-1">
          <div className="text-[11px] text-slate-400">{sub}</div>
          <div
            className={`text-sm font-extrabold ${fx.success ? "text-amber-300" : "text-rose-300"}`}
          >
            {result}
          </div>
        </div>
      )}
    </Panel>
  );
};

/** The four amber corner brackets of a trace: in the screen corners, closing in with strength, then on the Runner or falling away. */
const TraceBrackets: React.FC<{ fx: ChallengeFx }> = ({ fx }) => {
  const [vw, setVw] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  const [vh, setVh] = useState(() =>
    typeof window === "undefined" ? 720 : window.innerHeight,
  );
  const [lockOn, setLockOn] = useState<DOMRect | null>(null);
  const [fallen, setFallen] = useState(false);
  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const resolveId = fx.phase === "resolve" ? fx.id : null;
  const success = fx.phase === "resolve" && fx.success;
  const resultAt = fx.phase === "resolve" ? traceResultAtMs(fx.link) : 0;
  useLayoutEffect(() => {
    setLockOn(null);
    setFallen(false);
    if (resolveId === null) return;
    const t = setTimeout(() => {
      const id = document.querySelector<HTMLElement>(
        '[data-testid="runner-identity"]',
      );
      if (success && id) setLockOn(id.getBoundingClientRect());
      else setFallen(true);
    }, resultAt);
    return () => clearTimeout(t);
  }, [resolveId, success, resultAt]);
  const strength =
    fx.phase === "resolve"
      ? fx.strength
      : fx.phase === "open"
        ? (fx.strength ?? fx.base ?? 0)
        : 0;
  const inset = 14 + Math.min(strength, 10) * 7;
  const S = 28;
  const corners = [
    {
      x: inset,
      y: inset,
      r: 0,
      lx: lockOn ? lockOn.left - 6 : 0,
      ly: lockOn ? lockOn.top - 6 : 0,
    },
    {
      x: vw - inset - S,
      y: inset,
      r: 90,
      lx: lockOn ? lockOn.right - S + 6 : 0,
      ly: lockOn ? lockOn.top - 6 : 0,
    },
    {
      x: vw - inset - S,
      y: vh - inset - S,
      r: 180,
      lx: lockOn ? lockOn.right - S + 6 : 0,
      ly: lockOn ? lockOn.bottom - S + 6 : 0,
    },
    {
      x: inset,
      y: vh - inset - S,
      r: 270,
      lx: lockOn ? lockOn.left - 6 : 0,
      ly: lockOn ? lockOn.bottom - S + 6 : 0,
    },
  ];
  return (
    <div
      className="fixed inset-0 z-[71] pointer-events-none"
      aria-hidden="true"
      data-testid="trace-brackets"
    >
      {corners.map((c, i) => {
        const out = fallen ? (i === 0 || i === 3 ? -40 : 40) : 0;
        const outY = fallen ? (i < 2 ? -40 : 40) : 0;
        const x = lockOn ? c.lx : c.x + out;
        const y = lockOn ? c.ly : c.y + outY;
        return (
          <span
            key={i}
            className={`absolute left-0 top-0 transition-[transform,opacity] ${fallen ? "opacity-0" : "opacity-100"} ${lockOn ? "fx-trace-bracket-fade" : ""}`}
            style={{
              width: S,
              height: S,
              transform: `translate(${x}px, ${y}px)`,
              transitionDuration: lockOn ? "380ms" : fallen ? "420ms" : "260ms",
              transitionTimingFunction: lockOn
                ? "cubic-bezier(0.7, 0, 0.3, 1)"
                : "cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <span
              className="fx-trace-bracket block w-full h-full border-t-[3px] border-l-[3px] border-amber-400"
              style={{ transform: `rotate(${c.r}deg)` }}
            />
          </span>
        );
      })}
    </div>
  );
};

/** The psi edge ripple: four violet bands that pull in from the screen edges and hold while the Psi Game runs. */
const PsiEdges: React.FC<{ fadeAfterMs: number | null }> = ({
  fadeAfterMs,
}) => (
  <div
    className={`fixed inset-0 z-[71] pointer-events-none ${fadeAfterMs !== null ? "fx-challenge-fade" : ""}`}
    style={
      fadeAfterMs !== null
        ? { ["--fx-dur" as string]: `${fadeAfterMs}ms` }
        : undefined
    }
    aria-hidden="true"
    data-testid="psi-edges"
  >
    <span className="fx-psi-edge-t absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-purple-400/25 to-transparent" />
    <span className="fx-psi-edge-b absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-purple-400/25 to-transparent" />
    <span className="fx-psi-edge-l absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-purple-400/25 to-transparent" />
    <span className="fx-psi-edge-r absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-purple-400/25 to-transparent" />
  </div>
);

/** Screen-level Psi Game and trace effects; mounted once over the table. */
export const ChallengeFxLayer: React.FC<{ viewerSide: SideCode | null }> = ({
  viewerSide,
}) => {
  const fx = useChallengeFx();
  if (!fx || shouldReduceMotion()) return null;
  if (fx.kind === "psi") {
    return (
      <>
        <PsiEdges fadeAfterMs={fx.phase === "reveal" ? PSI_REVEAL_MS : null} />
        {fx.phase === "reveal" && (
          <PsiReveal key={fx.id} fx={fx} viewer={viewerSide} />
        )}
      </>
    );
  }
  return (
    <>
      <TraceBrackets fx={fx} />
      {fx.phase === "resolve" && (
        <TraceResolve key={fx.id} fx={fx} viewer={viewerSide} />
      )}
    </>
  );
};
