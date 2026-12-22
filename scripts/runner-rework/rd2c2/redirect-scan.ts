/**
 * R-D 2c-2 due diligence (R-211): self-play deals whose Runner deck holds Maintenance Access (35016) or Baker (36015), on
 * this checkout. Measurement only.
 *   - Each Runner main board where Baker's ability or Maintenance Access is legal: the row as scoreMain builds it today
 *     (runRow on the paid board, 'archives', the card's run options), beside the same board's Archives run breaching HQ and
 *     R&D (breachAs: what a redirect would breach, before its stealth credit) and the plain HQ and R&D runs; the stealth
 *     credits on the rig; whether the AI then took it.
 *   - Each board where the Runner meets Baker's redirect prompt, the answer; each Maintenance Access run, the approach
 *     tolls on Archives and HQ (rezzed root cards with a toll entry: what the walk charges today against what applies).
 *   DEALS='<seed>,...' POOL=nrdb npx vite-node scripts/runner-rework/rd2c2/redirect-scan.ts
 */
import {
  GameAction,
  GameState,
  activePrompt,
  createInitialGameState,
  getLegalActions,
} from "../../../src/core";
import { createAgent } from "../../../src/ai";
import { GameRunner } from "../../../src/ai/playout";
import { asSide } from "../../../src/ai/pricing";
import { inDecision } from "../../../src/ai/handValues";
import { evaluate } from "../../../src/ai/evaluate";
import { runEventOptions } from "../../../src/ai/prompts";
import { simulate } from "../../../src/ai/promptOutcome";
import { paidBoard } from "../../../src/ai/runnerAI";
import { runRow } from "../../../src/ai/runner/read";
import { runnerDecisionView } from "../../../src/ai/turnPlanner";
import { approachTolls } from "../../../src/ai/iceCosts";
import { runStealthCredits } from "../../../src/ai/breakPlans";
import { deckGameSetup } from "../../../src/data/decks";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
import { dealsOf, readArgs } from "../../untangle/trees";

readArgs();
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const MA = "35016";
const BAKER = "36015";
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);
const pools = (process.env.POOL ?? "batch,nrdb").split(",");
const only = (process.env.DEALS ?? "").split(",").filter(Boolean);
const holds = (name: string) => {
  const d = DECKS.find((x) => x.side === "runner" && x.name === name);
  return (
    !!d && Object.keys(d.cards).some((k) => /Baker|Maintenance Access/.test(k))
  );
};
const mainOf = (s: GameState) =>
  !s.winner &&
  s.activePlayer === "runner" &&
  !s.activeRun &&
  !s.pendingPrompts.length &&
  (!s.priority || s.priority.holder === "runner");
const tolls = (s: GameState, id: string) => approachTolls(s, id).length;
const count = {
  deals: 0,
  boards: 0,
  bakerLegal: 0,
  bakerTaken: 0,
  maLegal: 0,
  maTaken: 0,
  prompts: 0,
  answers: {} as Record<string, number>,
  maRunsTolls: 0,
  maRuns: 0,
};
for (const { pool, d } of dealsOf(pools, only)) {
  if (!holds(d.runnerDeck)) continue;
  count.deals++;
  const c = DECKS.find((x) => x.side === "corp" && x.name === d.corpDeck)!;
  const r = DECKS.find((x) => x.side === "runner" && x.name === d.runnerDeck)!;
  const agents = {
    corp: createAgent("corp", "normal"),
    runner: createAgent("runner", "normal"),
  };
  const g = new GameRunner(
    createInitialGameState(deckGameSetup(d.seed, c, r)),
    agents,
  );
  let lastRun = "";
  for (let i = 0; i < 8000 && !g.state.winner; i++) {
    const s = g.state;
    const p = activePrompt(s);
    if (
      p &&
      p.side === "runner" &&
      "source" in p &&
      p.source.cardCode === BAKER
    ) {
      count.prompts++;
      const before = s;
      if (!g.step()) break;
      const now = g.state.activeRun?.server ?? "(ended)";
      count.answers[now] = (count.answers[now] ?? 0) + 1;
      console.log(
        `${pool}:${d.seed} T${before.turnNumber} Baker prompt: stealth ${runStealthCredits(before)} -> ${now} | tolls hq ${tolls(before, "hq")} rd ${tolls(before, "rd")} archives ${tolls(before, "archives")}`,
      );
      continue;
    }
    const run = s.activeRun;
    const key = run ? `${s.turnNumber}:${s.runsThisTurn.length}` : "";
    if (run && key !== lastRun && run.eventCode === MA) {
      lastRun = key;
      count.maRuns++;
      const t = tolls(s, "hq") + tolls(s, "archives");
      if (t) {
        count.maRunsTolls++;
        console.log(
          `${pool}:${d.seed} T${s.turnNumber} MA run: tolls hq ${tolls(s, "hq")} archives ${tolls(s, "archives")}`,
        );
      }
    }
    if (mainOf(s)) {
      const legal = getLegalActions(s, "runner");
      const baker = legal.find(
        (a) =>
          a.type === "USE_ABILITY" &&
          s.runner.rig.programs.find((x) => x.instanceId === a.cardInstanceId)
            ?.cardCode === BAKER,
      );
      const ma = legal.find(
        (a) =>
          a.type === "PLAY_OPERATION_OR_EVENT" &&
          s.runner.grip.find((x) => x.instanceId === a.cardInstanceId)
            ?.cardCode === MA,
      );
      for (const [name, act, code] of [
        ["Baker", baker, BAKER],
        ["MA", ma, MA],
      ] as const) {
        if (!act) continue;
        count.boards++;
        if (code === BAKER) count.bakerLegal++;
        else count.maLegal++;
        const view = runnerDecisionView(s);
        const line = asSide("runner", () =>
          inDecision(view, "runner", () => {
            const after = simulate(view, act as GameAction);
            if (!after) return "no after";
            const paid = paidBoard(view, after);
            const b0 = evaluate(view, "runner");
            const opts = runEventOptions(code, s);
            const row = (st: GameState, id: string, o = {}) => {
              const w = runRow(st, id, o);
              if (!Number.isFinite(w.worth) || w.n === 0) return w.worth;
              const b1 = evaluate(
                {
                  ...st,
                  runner: {
                    ...st.runner,
                    clicks: Math.max(0, st.runner.clicks - w.n),
                  },
                },
                "runner",
              );
              return w.worth + w.clicks + b1 - b0;
            };
            return `today ${r2(row(paid, "archives", opts))} | archives->hq ${r2(row(paid, "archives", { breachAs: "hq" }))} archives->rd ${r2(row(paid, "archives", { breachAs: "rd" }))} | plain hq ${r2(row(view, "hq"))} rd ${r2(row(view, "rd"))} archives ${r2(row(view, "archives"))}`;
          }),
        );
        const stealth = runStealthCredits(s);
        const pick = (
          agents.runner as unknown as { chooseAction(s: GameState): GameAction }
        ).chooseAction(structuredClone(s));
        const took = JSON.stringify(pick) === JSON.stringify(act);
        if (took && code === BAKER) count.bakerTaken++;
        if (took && code === MA) count.maTaken++;
        console.log(
          `${pool}:${d.seed} ${d.runnerDeck} v ${d.corpDeck} T${s.turnNumber} ${name} clicks ${s.runner.clicks} ${s.runner.credits}c stealth ${stealth} ice a/h/r ${s.corp.servers.archives.ice.length}/${s.corp.servers.hq.ice.length}/${s.corp.servers.rd.ice.length} took ${took} | ${line}`,
        );
      }
    }
    if (!g.step()) break;
  }
}
console.log(JSON.stringify(count));
process.exit(0);
