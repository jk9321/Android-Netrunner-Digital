// R-D 2c-1 (brief netrunner-ai/runner-rework/briefs/rd-2c-clicks-and-breaks.md rev 1; red team
// adversarial/2026-12-02-rd-2c/findings.md). c2 (R-190, R-189): a card-begun run is asked on the board the play left, its
// clicks the play left plus the run's own (rules 1.16.7 a play cost, 1.16.9 a paid ability's trigger cost, 1.16.10 an
// additional cost; 5.2.7f only the basic action's run costs a click), so the walk plans on the clicks the Runner really has
// and the card's cost is charged once, by the board. The four walk-scale riders (Maintenance Access, Beatriz, Eru, Hannah)
// are gone; the planner gives back only the run's own click (red team S3).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CardInstance, GameAction, GameState, activePrompt, createInitialGameState, executeAction, getLegalActions } from "../src/core";
import { iceWorth, laterTurns } from "../src/ai/iceValues";
import { runSuccess, stealOdds } from "../src/ai/effectValues";
import { corpBoardValue, evaluate } from "../src/ai/evaluate";
import { installIceForTest, installProgramForTest } from "./helpers";
import { createAgent } from "../src/ai";
import { asSide } from "../src/ai/pricing";
import { deckGameSetup } from "../src/data/decks";
import { paidBoard } from "../src/ai/runnerAI";
import { inDecision } from "../src/ai/handValues";
import { runEventOptions } from "../src/ai/prompts";
import { simulate } from "../src/ai/promptOutcome";
import { runRow } from "../src/ai/runner/read";
import { runClick } from "../src/ai/subroutineCosts";
import { type PlannerAI, playout } from "../src/ai/turnPlanner";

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
    // R-D 2c-2 (R-211): Maintenance Access's is a redirect at Archives' approach, the walk's node (no breachAs)
    expect(runEventOptions(MAINTENANCE_ACCESS, s).redirect).toEqual({ at: "archives", to: ["hq"], forced: true });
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
        // the row is the walk on that board: the same as a plain Archives run breaching HQ asked there (no toll in either
        // root; R-D 2c-2: the redirect's node takes HQ's tolls, tests/rd2c2Redirect.test.ts)
        const o = { memory: new Map<string, string>() };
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

// c3 (game #54, report-54 T9): two Devadatta Drones with 2 power counters each on an R&D breach. The second prompt used to
// answer "no": with no other prompt open the chain scored a dealt run-out of the breach (rest 0 both ways), not the access.
// Now both read the walk's price: one more R&D access (extraAccessWorth 7.13) against the counter (1.2).
describe("R-D 2c c3: a breachAccess prompt reads the walk's price", () => {
  const DRONE = "35031";
  const prompts = (): GameState[] => {
    const r = JSON.parse(readFileSync(new URL("./fixtures/human-games/report-54.json", import.meta.url), "utf8"));
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    const out: GameState[] = [];
    for (const move of r.moves) {
      const p = activePrompt(s);
      if (p && p.side === "runner" && "source" in p && p.source.cardCode === DRONE) out.push(structuredClone(s));
      s = executeAction(s, move);
    }
    return out;
  };
  const answer = (s: GameState): string | undefined => {
    const a = asSide("runner", () => createAgent("runner", "normal").chooseAction(s)) as { choice?: { optionId?: string } };
    return a.choice?.optionId;
  };

  it("both Drone prompts of report-54 T9 answer use", () => {
    const at = prompts();
    expect(at.length).toBe(2);
    expect(at.map(answer)).toEqual(["use", "use"]);
  });

  it("twin: with R&D down to one card (no more card to access) the Drone answers no", () => {
    const s = prompts()[0];
    s.corp.rd = s.corp.rd.slice(0, 1);
    expect(answer(s)).toBe("no");
  });

  it("M4: the breached server is read (an Archives run breaching R&D, as Eru's, still answers use)", () => {
    const s = prompts()[1];
    s.activeRun = { ...s.activeRun!, server: "archives", breachInstead: "rd" };
    expect(answer(s)).toBe("use");
  });
});

// c1 (R-162; red team S1, S2, S4, M3): the standing worth of the Corp's ice, and the Runner's standing run odds, read the
// Runner's next turn (iceValues.ts laterTurns: its full clicks, no run, this turn's runs and flags cleared; the grip is cut
// to its hand size by iceWorthOf's own plan.iceGripCap, not by laterTurns), one board per board. Since F191 a Corp-turn
// board reads the same footing: the Runner's next turn, the Runner active with its full clicks.
describe("R-D 2c c1: the standing board is the Runner's next turn", () => {
  const PHAROS = "30063";
  const MARJANAH = "30016";
  /**
   * Self-play 1001 (The Syndicate v The Catalyst starters) T12, the Runner's turn at 2 clicks, grip 2, 6 credits: Tithe
   * rezzed on HQ read 2.55 at 2 clicks and 8.49 at 1 on beta 84e894d2 (damage's draw-back reads the clicks left; recorded
   * by the R-D 2c thread). Pharos rezzed on remote-9 and Marjanah installed for the co-read's second pin.
   */
  const board = (): { s: GameState; tithe: CardInstance; pharos: CardInstance } => {
    const f = JSON.parse(readFileSync(new URL("./fixtures/rd2c/r162-1001-tithe.json", import.meta.url), "utf8")) as { state: GameState; server: string; ice: string };
    const s = f.state;
    installIceForTest(s, PHAROS, "remote-9");
    installProgramForTest(s, MARJANAH);
    return { s, tithe: s.corp.servers[f.server].ice.find(c => c.instanceId === f.ice)!, pharos: s.corp.servers["remote-9"].ice[0] };
  };
  const at = (s: GameState, clicks: number, ran = false): GameState => ({
    ...s,
    runner: { ...s.runner, clicks },
    runsThisTurn: ran ? [{ server: "hq", successful: true }] : [],
  });
  const worth = (b: GameState, ice: CardInstance) => asSide("runner", () => inDecision(b, "runner", () => iceWorth(b, ice, "runner")));

  it("one board: Tithe is flat in the Runner's clicks, and Pharos reads the same after a Marjanah run", () => {
    const { s, tithe, pharos } = board();
    expect(s.activePlayer).toBe("runner");
    const full = worth(at(s, s.runner.maxClicks), tithe);
    for (const k of [0, 1, 2, 3]) expect(worth(at(s, k), tithe), `Tithe at ${k} clicks`).toBeCloseTo(full, 9);
    expect(worth(at(s, 2, true), pharos)).toBeCloseTo(worth(at(s, 2), pharos), 9);
  });

  it("laterTurns: one board per board, a board on the footing is itself, Hannah's fifth click reads 4, the Corp's turn becomes the Runner's", () => {
    const s = at(board().s, 2, true);
    const later = laterTurns(s);
    expect(laterTurns(s)).toBe(later);
    expect(laterTurns(later)).toBe(later);
    expect(later.runner.clicks).toBe(s.runner.maxClicks);
    expect(later.runsThisTurn).toEqual([]);
    expect(laterTurns(at(s, s.runner.maxClicks + 1)).runner.clicks).toBe(s.runner.maxClicks);
    const corp: GameState = { ...s, activePlayer: "corp", runner: { ...s.runner, clicks: 0 } };
    const next = laterTurns(corp);
    expect(laterTurns(corp)).toBe(next);
    expect(laterTurns(next)).toBe(next);
    expect(next.activePlayer).toBe("runner");
    expect(next.runner.clicks).toBe(s.runner.maxClicks);
    expect(next.runsThisTurn).toEqual([]);
  });

  // F191: on the Corp's turn (Runner at 0 clicks) Tithe read 8.44 where the Runner's next full turn reads 1.55 (damage with
  // no draw-back, tags stuck: the Corp-turn footing). Both sides now read it at the Runner's next turn, the turn it fires
  it("F191: Tithe reads the same on the Corp's turn as on the Runner's next turn, in both views", () => {
    const { s, tithe } = board();
    const full = at(s, s.runner.maxClicks);
    const corpTurn: GameState = { ...s, activePlayer: "corp", runner: { ...s.runner, clicks: 0 } };
    for (const viewer of ["runner", "corp"] as const) {
      const read = (b: GameState) => asSide(viewer, () => inDecision(b, viewer, () => iceWorth(b, tithe, viewer)));
      expect(read(corpTurn), `${viewer}'s view`).toBeCloseTo(read(full), 9);
    }
  });

  // Self-play 3001 (The Syndicate starter v Bowel Movements) T13, the Runner's turn: Karunā rezzed on remote-2 over two root
  // cards. On beta 84e894d2 remote-2's stealOdds read 0.43 at 4 clicks and 0.05 at 1, runSuccess 0.95 and 0.10 (the red
  // team's S2 jump, r-d/2c/cliff-fixed.txt; recorded by the R-D 2c thread)
  it("c1b (S2): stealOdds and runSuccess read the same at every click count", () => {
    const f = JSON.parse(readFileSync(new URL("./fixtures/rd2c/s2-3001-steal.json", import.meta.url), "utf8")) as { state: GameState; server: string };
    const read = (b: GameState) => asSide("runner", () => inDecision(b, "runner", () => [stealOdds(b, f.server), runSuccess(b, f.server)]));
    const full = read(at(f.state, f.state.runner.maxClicks));
    for (const k of [0, 1, 2, 3]) {
      const [steal, success] = read(at(f.state, k));
      expect(steal, `steal at ${k} clicks`).toBeCloseTo(full[0], 9);
      expect(success, `success at ${k} clicks`).toBeCloseTo(full[1], 9);
    }
  });

  // Rev 1's c1b pin (2c-1 review R2): on the same board evaluate steps only by the click's own worth, the same step at every
  // click count (2.287 each on beta 62ac046; before c1 the prototype game jumped 14.8 at 2 to 3 clicks, r-d/2c/cliff-fixed.txt)
  it("c1b (S2): evaluate steps by the same worth for each click, with no cliff", () => {
    const f = JSON.parse(readFileSync(new URL("./fixtures/rd2c/s2-3001-steal.json", import.meta.url), "utf8")) as { state: GameState; server: string };
    const v = [0, 1, 2, 3, 4].map(k => {
      const b = at(f.state, k);
      return asSide("runner", () => inDecision(b, "runner", () => evaluate(b, "runner")));
    });
    const step = v[4] - v[3];
    expect(step).toBeGreaterThan(0);
    for (const k of [0, 1, 2]) expect(v[k + 1] - v[k], `step ${k} to ${k + 1}`).toBeCloseTo(step, 6);
  });

  it("S4: an in-run board and the board after the run read one Corp board (leoGain's and the Corp chain's two sides)", () => {
    const { s } = board();
    const inRun = executeAction(at(s, 2), { type: "INITIATE_RUN", player: "runner", targetServerId: "hq" });
    expect(inRun.activeRun).toBeTruthy();
    const ended: GameState = { ...inRun, activeRun: null, runner: { ...inRun.runner, clicks: 0 } };
    const corp = (b: GameState) => asSide("runner", () => inDecision(b, "runner", () => corpBoardValue(b, "corp")));
    expect(corp(inRun)).toBeCloseTo(corp(ended), 9);
  });
});
