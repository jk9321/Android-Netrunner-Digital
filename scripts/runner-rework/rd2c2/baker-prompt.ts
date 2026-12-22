/**
 * R-D 2c-2 due diligence (R-211): Baker's in-run redirect prompt on a self-play board (DEAL=<nrdb seed>, T=<turn>): each
 * answer's board as the chain scores it (scoreOutcome: the walk's rest from the answer's board, the board's terms), the
 * run's phase and server after it. Measurement only.
 *   DEAL=2001 T=12 npx vite-node scripts/runner-rework/rd2c2/baker-prompt.ts
 */
import {
  GameAction,
  GameState,
  activePrompt,
  createInitialGameState,
} from "../../../src/core";
import { createAgent } from "../../../src/ai";
import { GameRunner } from "../../../src/ai/playout";
import { asSide } from "../../../src/ai/pricing";
import { inDecision } from "../../../src/ai/handValues";
import { answerPrompt, promptAnswers } from "../../../src/ai/prompts";
import { scoreOutcome, simulate, walkBoardTerms } from "../../../src/ai/promptOutcome";
import { runnerPorts } from "../../../src/ai/runnerPorts";
import { runnerDecisionView } from "../../../src/ai/turnPlanner";
import { runStealthCredits } from "../../../src/ai/breakPlans";
import { deckGameSetup } from "../../../src/data/decks";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
import { dealsOf, readArgs } from "../../untangle/trees";

readArgs();
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);
const [{ d }] = dealsOf(["nrdb"], [process.env.DEAL ?? "2001"]);
const T = Number(process.env.T ?? 12);
const c = DECKS.find((x) => x.side === "corp" && x.name === d.corpDeck)!;
const r = DECKS.find((x) => x.side === "runner" && x.name === d.runnerDeck)!;
const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), {
  corp: createAgent("corp", "normal"),
  runner: createAgent("runner", "normal"),
});
for (let i = 0; i < 8000 && !g.state.winner; i++) {
  const s: GameState = g.state;
  const p = activePrompt(s);
  if (
    s.turnNumber === T &&
    p &&
    p.side === "runner" &&
    "source" in p &&
    p.source.cardCode === "36015"
  ) {
    const view = runnerDecisionView(s);
    console.log(
      `T${s.turnNumber} stealth ${runStealthCredits(s)} credits ${s.runner.credits} clicks ${s.runner.clicks} run ${s.activeRun?.server}/${s.activeRun?.phase} root hq ${s.corp.servers.hq.root.length} rd ${s.corp.servers.rd.root.length} archives cards ${s.corp.archives.length} hq ${s.corp.hq.length}`,
    );
    asSide("runner", () =>
      inDecision(view, "runner", () => {
        for (const a of promptAnswers(view, "runner")) {
          const after = simulate(view, a as GameAction);
          if (!after) continue;
          const run = after.activeRun;
          const rest = run
            ? runnerPorts.runRest(after, undefined, false, 0)
            : NaN;
          console.log(
            `  ${JSON.stringify((a as { choice?: unknown }).choice)} -> ${run ? `${run.server}/${run.phase}` : "(no run)"} prompt ${activePrompt(after)?.kind ?? "-"} | scoreOutcome ${r2(scoreOutcome(view, after, "runner"))} walkBoardTerms ${r2(walkBoardTerms(after))} runRest ${r2(rest)} credits ${after.runner.credits}`,
          );
        }
        console.log("  answer:", JSON.stringify(answerPrompt(view, "runner")));
      }),
    );
    break;
  }
  if (!g.step()) break;
}
