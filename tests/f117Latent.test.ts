/**
 * F130 and F131 (brief netrunner-ai/f130-f131/brief.md rev 0; audit 2026-11-28-beta-to-main, AI-F117-ROOTRD-AFTER-SHUFFLE
 * and AI-F117-ASIDE-ALL-HELD, the probes in its probes/ folder): two latent misreads of F117's arrival pricing, each with a
 * twin where nothing changes.
 *  - F130: on a simulated step a card drawn from R&D was a seen arrival if the Corp knew its place at the decision's root,
 *    even after the simulated line shuffled R&D. A shuffle forgets every place (rules 4.2.2, 8.7.3: "shuffle ... randomize
 *    the order"); the engine empties rdKnownToCorp (rdKnowledge.ts shuffleRD). Twin: no shuffle, the card stays seen.
 *  - F131: scoreAnswer priced as held every own card newly set aside at the chain's end. The Wizard's Chest (34070) sets
 *    aside many and installs one; no answer named them, so none is priced as held. Twin: Off the Books' search past the
 *    budget (one step), whose answer named the card it set aside: still priced as held (f117Arrivals bar 10).
 */
import { describe, expect, it } from "vitest";
import {
  GameAction,
  GameState,
  activePrompt,
  createCardInstance,
  executeAction,
  findCardAnywhere,
} from "../src/core";
import "../src/ai";
import { knownToCorpInRd, shuffleRD } from "../src/core/engine/rdKnowledge";
import {
  answer,
  installCorpForTest,
  installIceForTest,
  keepGoing,
  newGame,
  passTurn,
  startRunnerTurn,
  useAbility,
} from "./helpers";
import { inDecision } from "./helpers/pricing";
import { chainStats } from "../src/ai/prompts";
import { CHAIN_BUDGET, scoreAnswer, withChainWork } from "../src/ai/promptChain";
import { arrivalHow, scoreOutcome, seenArrivals, simulate } from "../src/ai/promptOutcome";

const WIZARDS_CHEST = "34070";
const OFF_THE_BOOKS = "35071";
const PALISADE = "30072";
const DRAW: GameAction = { type: "DRAW_CARD", player: "corp" };

/** The Corp on its turn, knowing the place of R&D's top card X at the root. */
function knownTop(): { root: GameState; X: string } {
  const root = newGame();
  root.activePlayer = "corp";
  root.phase = "corp_turn";
  root.corp.clicks = 3;
  const X = root.corp.rd[0].instanceId;
  root.corp.rdKnownToCorp = [{ id: X, at: 0 }];
  return { root, X };
}

/** A simulated step from the root's copy (`shuffle`: R&D shuffled first, X put back on top as the RNG might): what seenArrivals says of the draw. */
function drawAfter(shuffle: boolean): {
  seen: string[];
  X: string;
  drew: boolean;
  knownAfterShuffle: number;
} {
  const { root, X } = knownTop();
  return inDecision(root, "corp", () => {
    const how = arrivalHow(root, "corp", false);
    expect(how.rootRd.has(X)).toBe(true);
    const mid: GameState = structuredClone(root);
    if (shuffle) {
      shuffleRD(mid);
      const i = mid.corp.rd.findIndex((c) => c.instanceId === X);
      const [x] = mid.corp.rd.splice(i, 1);
      mid.corp.rd.unshift(x);
    }
    const after = executeAction(mid, DRAW);
    return {
      seen: seenArrivals(mid, DRAW, after, "corp", how),
      X,
      drew: after.corp.hq.some((c) => c.instanceId === X),
      knownAfterShuffle: knownToCorpInRd(mid).length,
    };
  });
}

describe("F130: the root's known R&D places on a simulated line", () => {
  it("after a simulated shuffle, a card known at the root and drawn is not a seen arrival (4.2.2, 8.7.3)", () => {
    const r = drawAfter(true);
    expect(r.knownAfterShuffle).toBe(0);
    expect(r.drew).toBe(true);
    expect(r.seen).toEqual([]);
  });
  it("twin: no shuffle, the card known at the root and drawn stays a seen arrival", () => {
    const r = drawAfter(false);
    expect(r.drew).toBe(true);
    expect(r.seen).toEqual([r.X]);
  });
});

/** One answer's score by scoreAnswer less scoreOutcome (no frame terms), and the set-aside count by stop key. */
function excess(s: GameState, side: "corp" | "runner", a: GameAction): number {
  const after = simulate(s, a)!;
  const p = activePrompt(s)!;
  return (
    withChainWork(s, (at) =>
      scoreAnswer(s, p, a, after, side, undefined, at),
    ) - scoreOutcome(s, after, side, undefined, false)
  );
}

describe("F131: the set-aside cards priced as held", () => {
  it("The Wizard's Chest: the cards it set aside, which no answer named, are not priced as held", () => {
    let s = newGame();
    const wc = createCardInstance(s, WIZARDS_CHEST);
    wc.isRezzed = true;
    s.runner.rig.hardware.push(wc);
    startRunnerTurn(s);
    s.runsThisTurn = (["hq", "rd", "archives"] as const).map((server) => ({
      server,
      successful: true,
    })) as GameState["runsThisTurn"];
    s = useAbility(s, "runner", wc.instanceId);
    const p = activePrompt(s)!;
    expect(p.kind).toBe("effect_choice");
    const options = (
      p as Extract<typeof p, { kind: "effect_choice" }>
    ).options.map((o) => o.id);
    expect(options.length).toBeGreaterThan(1);
    chainStats.on = true;
    try {
      inDecision(s, "runner", () => {
        let asideSome = false;
        for (const optionId of options) {
          const a: GameAction = {
            type: "RESOLVE_PROMPT",
            player: "runner",
            promptId: p.id,
            choice: { kind: "effect_choice", optionId },
          };
          asideSome ||= (simulate(s, a)!.setAside ?? []).length > 1;
          expect(excess(s, "runner", a)).toBeCloseTo(0, 9);
        }
        expect(asideSome).toBe(true);
      });
    } finally {
      chainStats.on = false;
    }
  });

  it("twin: Off the Books' search past the budget still prices the card its answer named as held", () => {
    let s = newGame();
    const id = installCorpForTest(s, OFF_THE_BOOKS, "remote-score");
    findCardAnywhere(s, id)!.advancementCounters = 4;
    s.activePlayer = "corp";
    s.phase = "corp_turn";
    s.corp.clicks = 3;
    s = executeAction(s, {
      type: "SCORE_AGENDA",
      player: "corp",
      cardInstanceId: id,
    });
    const found = createCardInstance(s, "30069");
    s.corp.rd.push(found);
    s.corp.servers["remote-2"] = {
      id: "remote-2",
      name: "Server 2",
      isRemote: true,
      ice: [],
      root: [],
    };
    installIceForTest(s, PALISADE, "remote-2");
    s.corp.credits = 12;
    s = passTurn(s);
    s = keepGoing(answer(s, { kind: "effect_choice", optionId: "use" }));
    const a: GameAction = {
      type: "RESOLVE_PROMPT",
      player: "corp",
      promptId: activePrompt(s)!.id,
      choice: { kind: "effect_cards", cardInstanceIds: [found.instanceId] },
    };
    expect(
      (simulate(s, a)!.setAside ?? []).some(
        (c) => c.instanceId === found.instanceId,
      ),
    ).toBe(true);
    const was = CHAIN_BUDGET.size;
    chainStats.on = true;
    const before = chainStats.aside.get(`${OFF_THE_BOOKS}:one`) ?? 0;
    try {
      CHAIN_BUDGET.size = 0;
      inDecision(s, "corp", () =>
        expect(Math.abs(excess(s, "corp", a))).toBeGreaterThan(1e-6),
      );
    } finally {
      CHAIN_BUDGET.size = was;
      chainStats.on = false;
    }
    expect(chainStats.aside.get(`${OFF_THE_BOOKS}:one`) ?? 0).toBeGreaterThan(
      before,
    );
  });
});
