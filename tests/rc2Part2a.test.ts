// R-C2 Part 2a (brief netrunner-ai/runner-rework/briefs/rc2-part2a-one-scale.md rev 1; red team
// adversarial/2026-12-01-rc2-part2a/findings.md minor 4 and 5): known answers for the run rows on the board's scale,
//   row = W1 + p.clicks + evaluate(B1) - evaluate(B0)
// W1 the walk's worth (one lined ask), p.clicks its click part, n the line's click count, B0 the board before, B1 the board
// the walk was asked on less n clicks (runnerAI.ts onBoard). Rules: 5.2.7f (a run as a basic action costs a click),
// 1.16.7 (a play cost), 8.6.7a (the played event leaves the grip as it is played).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GameAction,
  GameState,
  cardDef,
  getLegalActions,
} from "../src/core";
import { HeuristicRunnerAI, createAgent } from "../src/ai";
import { paidBoard } from "../src/ai/runnerAI";
import { evaluate } from "../src/ai/evaluate";
import { inDecision } from "../src/ai/handValues";
import { runEventOptions } from "../src/ai/prompts";
import { simulate } from "../src/ai/promptOutcome";
import { bestLine, rankRunRows, runRow } from "../src/ai/runner/read";
import { runClick } from "../src/ai/subroutineCosts";

type Rows = { action: GameAction; score: number }[];
/** A planner-off Runner (it ranks on the state handed in), its private row pricing reachable for the known answers. */
type Probe = Pick<HeuristicRunnerAI, "rankMainActions" | "knownCards"> & {
  onBoard(
    row: { worth: number; clicks: number; n: number },
    board: GameState,
    before: number,
  ): number;
};
const probe = (memory: [string, string][] = []): Probe => {
  const ai = new HeuristicRunnerAI({
    planner: false,
  }) as unknown as Probe;
  for (const [k, v] of memory) ai.knownCards().set(k, v);
  return ai;
};
const less = (s: GameState, n: number): GameState => ({
  ...s,
  runner: { ...s.runner, clicks: Math.max(0, s.runner.clicks - n) },
});
const t15 = (): GameState =>
  (
    JSON.parse(
      readFileSync(
        new URL("./fixtures/w2/bar9-2871-archives.json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, GameState>
  )["0"];
const opts = (ai: Pick<HeuristicRunnerAI, "knownCards">) => ({
  memory: ai.knownCards(),
});
/** An agenda from R&D moved faceup into Archives (an Archives run worth a steal, so W2's filter keeps it). */
const agendaInArchives = (s: GameState) => {
  const ag = s.corp.rd.find((c) => cardDef(c).type_code === "agenda")!;
  s.corp.rd = s.corp.rd.filter((c) => c !== ag);
  s.corp.archives.faceUp.push({ ...ag, faceUp: true });
};
const isRun = (r: { action: GameAction }, id: string) =>
  r.action.type === "INITIATE_RUN" && r.action.targetServerId === id;

describe("R-C2 Part 2a: a run row on the board's scale", () => {
  // (i) Batch deal 2871 T15 (0 credits, 4 clicks): the HQ line spends 3 clicks (n = 3). Red team S2 traced the row at
  // -2.41 with all three clicks on the board, against +1.141 with one. W2's filter (kept, S9) still drops it from the
  // ranking (W1 + runClick <= 0), so the row is read through onBoard; every finite run row of the ranking is the same sum.
  it("(i) 2871 T15: the HQ row is W1 + p.clicks + evaluate(B0 less n) - evaluate(B0), with n = 3", () => {
    const s = t15();
    const ai = probe();
    inDecision(s, "runner", () => {
      const before = evaluate(s, "runner");
      const r = runRow(s, "hq", opts(ai));
      expect(r.n).toBe(3);
      expect(r.clicks).toBeCloseTo(3 * runClick(s), 9);
      const want = r.worth + r.clicks + evaluate(less(s, 3), "runner") - before;
      expect(ai.onBoard(r, s, before)).toBe(want);
      // Untangle U5 V1-5 (arm Ab): installed ice out of the central agenda count raises the HQ breach's worth, -2.41 -> -1.12
      // (the sum is unchanged; tracker R-197: W2's filter now keeps the row and the Normal Runner runs, rc2Pins.test.ts)
      // R-D 2c c1 (R-162): B1's Corp ice is read on the Runner's next turn, not at the clicks the line leaves: -1.12 -> -0.12
      // Zone odds (hiddenPool.ts zoneAgendas): the HQ breach reads HQ by the count: -0.12 -> 5.36; re-counted run
      // pace: 4.89; the played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): 2.02;
      // R-476, the pool's odds for HQ (hiddenPool.ts zoneAgendaOdds): -0.27; the Botulus in the stack at what it takes off
      // its host's ice (iceValues.ts trojanRelief), so the average card is worth less: -0.62
      expect(want).toBeCloseTo(-0.7784, 2);
      // Not one click on the board (the rev 0 reading, +1.141 on the red team's tree)
      expect(want).toBeLessThan(
        r.worth + r.clicks + evaluate(less(s, 1), "runner") - before - 1,
      );
    });
  });

  // R-C2 Part 3 F5: the nudge is deleted, so the row is W1 + p.clicks + the B1 difference exactly (rankRunRows adds nothing)
  it("(i) every finite run row of a ranking is W1 + p.clicks + the B1 difference", () => {
    const s = t15();
    // Archives holds an agenda, so its run passes W2's filter and is ranked
    agendaInArchives(s);
    const ai = probe();
    inDecision(s, "runner", () => {
      const rows = ai.rankMainActions(s) as Rows;
      const before = evaluate(s, "runner");
      const runs = rows.filter(
        (r) => r.action.type === "INITIATE_RUN" && Number.isFinite(r.score),
      );
      expect(runs.length).toBeGreaterThan(0);
      for (const r of runs) {
        const id = (r.action as Extract<GameAction, { type: "INITIATE_RUN" }>)
          .targetServerId;
        const [row] = rankRunRows(s, [
          { server: id, options: { ...opts(ai), successBonus: 0 } },
        ]);
        expect(r.score).toBeCloseTo(
          row.worth +
            row.clicks +
            evaluate(less(s, row.n), "runner") -
            before,
          9,
        );
      }
    });
  });

  // (ii) Maintenance Access (35016): Archives' ice, then HQ breached instead, for one more click (rule 1.16.10). R-D 2c c2
  // (R-190/R-189): the extra click is on the paid board (the clicks the play left plus the run's own), so the walk plans on
  // the clicks the Runner really has and the board charges it once, success or not; the entry gives no successBonus.
  it("(ii) Maintenance Access: its extra click is charged exactly once, by the board", () => {
    const s = t15();
    s.runner.clicks = 3;
    const ma = s.runner.grip[0];
    ma.cardCode = "35016";
    const ai = probe();
    inDecision(s, "runner", () => {
      const play = getLegalActions(s, "runner").find(
        (a) =>
          a.type === "PLAY_OPERATION_OR_EVENT" &&
          a.cardInstanceId === ma.instanceId,
      )!;
      const after = simulate(s, play)!;
      expect(after.activeRun?.server).toBe("archives");
      const pv = paidBoard(s, after);
      const o = { ...runEventOptions("35016", s), ...opts(ai) };
      const r = runRow(pv, "archives", o);
      // The board: the play's two clicks off, the run's own back (the walk takes it), so the walk plans on 1 click
      expect(pv.runner.clicks).toBe(s.runner.clicks - 1);
      expect(o.successBonus ?? 0).toBe(0);
      // The walk prices the same line as a plain Archives run breaching HQ on the same board
      const plain = runRow(pv, "archives", { ...opts(ai), breachAs: "hq" });
      expect(r.n).toBe(plain.n);
      expect(r.clicks).toBe(plain.clicks);
      expect(r.worth).toBeCloseTo(plain.worth, 9);
      // The board: the line's n clicks, no more (so the extra click is not charged a second time)
      const before = evaluate(s, "runner");
      expect(ai.onBoard(r, pv, before)).toBe(
        r.worth + r.clicks + evaluate(less(pv, r.n), "runner") - before,
      );
      // The ranking's row is that sum (synergy off: no nudge on the row, no wary read in the ask)
      const bare = new HeuristicRunnerAI({
        planner: false,
      });
      const rb = runRow(pv, "archives", {
        ...runEventOptions("35016", s),
        memory: bare.knownCards(),
      });
      const row = (bare.rankMainActions(s) as Rows).find(
        (x) =>
          x.action.type === "PLAY_OPERATION_OR_EVENT" &&
          (x.action as { cardInstanceId: string }).cardInstanceId ===
            ma.instanceId,
      )!;
      expect(row.score).toBe(
        rb.worth + rb.clicks + evaluate(less(pv, rb.n), "runner") - before,
      );
    });
  });

  // (iii) V7 (I77 b): a run event that adds nothing over the plain run on the same server (Charm Offensive, 35003: a plain
  // Archives run, cards/elevation.ts) ranks below that run: the board charges its card and its click, where the old row
  // added a hand-set RUNNER_TERMS.runCard (+0.3) and charged no card. Archives holds an agenda, so the plain run is ranked.
  it("(iii) V7: Charm Offensive ranks below the plain Archives run", () => {
    const s = t15();
    agendaInArchives(s);
    const charm = s.runner.grip.find((c) => c.cardCode === "35003")!;
    const ai = probe();
    const rows = inDecision(s, "runner", () => ai.rankMainActions(s)) as Rows;
    const run = rows.find((r) => isRun(r, "archives"))!;
    const ev = rows.find(
      (r) =>
        r.action.type === "PLAY_OPERATION_OR_EVENT" &&
        (r.action as { cardInstanceId: string }).cardInstanceId ===
          charm.instanceId,
    )!;
    expect(Number.isFinite(run.score)).toBe(true);
    expect(ev.score).toBeLessThan(run.score);
  });

  // (iv) Edges (minor 5): a refused ask stays minus infinity; a lined ask with no parts leaves the row exactly W1, never NaN
  it("(iv) a refused row stays minus infinity; a row with no parts is W1", () => {
    const s = t15();
    const ai = probe();
    inDecision(s, "runner", () => {
      const before = evaluate(s, "runner");
      const refused = runRow(s, "remote-99", opts(ai));
      expect(refused).toEqual({ worth: -Infinity, clicks: 0, n: 0 });
      expect(ai.onBoard(refused, s, before)).toBe(-Infinity);
      expect(ai.onBoard({ worth: 1.5, clicks: 0, n: 0 }, s, before)).toBe(1.5);
      expect(ai.onBoard({ worth: -Infinity, clicks: 0, n: 0 }, s, before)).toBe(
        -Infinity,
      );
    });
  });

  // (v) Step 0 (red team S4): Jailbreak (30028, Run HQ or R&D) on 2871 T15 at 2 clicks. The ranking asks on the paid board
  // with the play's click given back; the answer asked on the prompt board, a click short, and ran R&D where the row was
  // priced on HQ. Step 0 answers on the board with that click given back: the server ranked is the server answered.
  it("(v) Jailbreak at 2 clicks: the server ranked is the server answered", () => {
    const s = t15();
    s.runner.clicks = 2;
    const jb = s.runner.grip[0];
    jb.cardCode = "30028";
    const ai = probe();
    inDecision(s, "runner", () => {
      const play = getLegalActions(s, "runner").find(
        (a) =>
          a.type === "PLAY_OPERATION_OR_EVENT" &&
          a.cardInstanceId === jb.instanceId,
      )!;
      const after = simulate(s, play)!;
      const ranked = bestLine(paidBoard(s, after), ["hq", "rd"], () => ({
        ...runEventOptions("30028", s),
        ...opts(ai),
      })).server;
      expect(ranked).toBe("hq");
      const answer = createAgent("runner", "normal").chooseAction(
        structuredClone(after),
      );
      expect(answer).toMatchObject({
        type: "RESOLVE_PROMPT",
        choice: { optionId: ranked },
      });
    });
  });
});
