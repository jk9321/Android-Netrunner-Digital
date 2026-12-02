// R-D 2c-1 (brief netrunner-ai/runner-rework/briefs/rd-2c-clicks-and-breaks.md rev 1; red team
// adversarial/2026-12-02-rd-2c/findings.md). c2 (R-190, R-189): a card-begun run is asked on the board the play left, its
// clicks the play left plus the run's own (rules 1.16.7 a play cost, 1.16.9 a paid ability's trigger cost, 1.16.10 an
// additional cost; 5.2.7f only the basic action's run costs a click), so the walk plans on the clicks the Runner really has
// and the card's cost is charged once, by the board. The four walk-scale riders (Maintenance Access, Beatriz, Eru, Hannah)
// are gone; the planner gives back only the run's own click (red team S3).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameAction, GameState, getLegalActions } from "../src/core";
import { paidBoard } from "../src/ai/runnerAI";
import { inDecision } from "../src/ai/handValues";
import { runEventOptions, simulate } from "../src/ai/prompts";
import { runRow } from "../src/ai/runner/read";
import { runClick } from "../src/ai/runs";
import { type PlannerAI, playout } from "../src/ai/turnPlanner";
import { tuning } from "../src/ai/synergy";

const t15 = (): GameState =>
  (
    JSON.parse(
      readFileSync(
        new URL("./fixtures/w2/bar9-2871-archives.json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, GameState>
  )["0"];
const MAINTENANCE_ACCESS = "35016";
const CHARM_OFFENSIVE = "35003"; // a plain Archives run event (cards/elevation.ts)
const play = (s: GameState, id: string): GameAction =>
  getLegalActions(s, "runner").find(
    (a) => a.type === "PLAY_OPERATION_OR_EVENT" && a.cardInstanceId === id,
  )!;

describe("R-D 2c c2: the run card's cost is on the board, once", () => {
  it("R-189: Maintenance Access, Eru, Hannah and Beatriz give no successBonus (their cost is the board's)", () => {
    const s = t15();
    for (const code of [MAINTENANCE_ACCESS, "34007", "34008", "34028"]) {
      expect(runEventOptions(code, s).successBonus ?? 0, code).toBe(0);
    }
    // what each keeps: the breach facts
    expect(runEventOptions(MAINTENANCE_ACCESS, s).breachAs).toBe("hq");
    expect(runEventOptions("34007", s).breachAs).toBe("rd");
    expect(runEventOptions("34028", s)).toMatchObject({ breachAs: "rd", extraAccesses: 1 });
  });

  it("R-190: Maintenance Access at 2 and 3 clicks is asked with the clicks the play left plus the run's own", () => {
    for (const clicks of [2, 3]) {
      const s = t15();
      s.runner.clicks = clicks;
      const ma = s.runner.grip[0];
      ma.cardCode = MAINTENANCE_ACCESS;
      inDecision(s, "runner", () => {
        const after = simulate(s, play(s, ma.instanceId))!;
        expect(after.activeRun?.server).toBe("archives");
        expect(after.runner.clicks).toBe(clicks - 2);
        const pv = paidBoard(s, after);
        expect(pv.runner.clicks).toBe(clicks - 1);
        // the row is the walk on that board: the same as a plain Archives run breaching HQ asked there
        const o = { memory: new Map<string, string>(), wary: tuning.wary };
        const r = runRow(pv, "archives", { ...runEventOptions(MAINTENANCE_ACCESS, s), ...o });
        const plain = runRow(pv, "archives", { ...o, breachAs: "hq" });
        expect(r).toEqual(plain);
      });
    }
  });

  it("paidBoard keeps the play's Runner: an ability's tag (Eru) on the board, a gained click (Hannah) counted", () => {
    const s = t15();
    s.runner.clicks = 3;
    const eru: GameState = { ...s, runner: { ...s.runner, clicks: 2, tags: s.runner.tags + 1 } };
    const pe = paidBoard(s, eru);
    expect(pe.runner.tags).toBe(s.runner.tags + 1);
    expect(pe.runner.clicks).toBe(3);
    const hannah: GameState = { ...s, runner: { ...s.runner, clicks: 3 } }; // a click spent, a click gained
    expect(paidBoard(s, hannah).runner.clicks).toBe(4);
  });

  // S3: the planner's run event gives back the run's own click, as a plain run; the play's other clicks are the board's.
  // Today's code gave back every click the play cost, so Maintenance Access got its extra click back.
  it("S3: the planner gives Maintenance Access back the same one click as a plain run event", () => {
    const bonusOf = (code: string): number => {
      const s = t15();
      s.runner.clicks = 3;
      const card = s.runner.grip[0];
      card.cardCode = code;
      return inDecision(s, "runner", () => {
        const first = play(s, card.instanceId);
        const end = { ...s, activeRun: null, runner: { ...s.runner, clicks: 0 } };
        const ai: PlannerAI = {
          rank: () => [],
          answer: () => ({ type: "END_TURN" }) as GameAction,
          runOutcome: () => ({ worth: 0, after: end }),
        };
        const ends: { bonus?: number } = {};
        playout(s, "runner", first, ai, [], ends as never);
        expect(ends.bonus).toBeDefined();
        return ends.bonus!;
      });
    };
    const s = t15();
    const one = inDecision(s, "runner", () => runClick(s));
    expect(bonusOf(CHARM_OFFENSIVE)).toBeCloseTo(one, 9);
    expect(bonusOf(MAINTENANCE_ACCESS)).toBeCloseTo(one, 9);
  });
});
