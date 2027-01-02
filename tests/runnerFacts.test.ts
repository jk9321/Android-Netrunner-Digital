/**
 * R-A A-move (spec netrunner-ai/runner-rework/specs/r-a.md, bar 1c and 6): the Runner's card facts moved into the card
 * entries change no reader. Every golden board (tests/fixtures/runner-facts/golden.json, captured by A-log on the base
 * src tree fd7831eb, read only here) is built again and every reader must give the golden number, on the board and on its
 * twin; the L11 checks (entry against engine) must read as they did. Then every moved fact is read back from its entry.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
// Learned round 1 part 7: the golden boards were recorded at round 0 and the file is not edited, so the whole file reads
// round 0 in every role (a structure guard: facts moved change no reader). FIRST import: the boards are read as
// facts-golden-lib loads.
import "./helpers/roundZeroFile";
// plan.tagUseWorth off: the golden boards were recorded under the flat tag read (Jeff 12-20, Behold!)
import "./helpers/flatTagFile";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { L11, golden, stops } from "../scripts/runner-rework/facts-golden-lib";
import { CARDS } from "../src/ai/cards";
import { runEventOptions } from "../src/ai/prompts";
import { counterWorthOf } from "../src/ai/effectValues";
import { runBypasses } from "../src/ai/iceCosts";
import { createCardInstance } from "../src/core/engine/gameState";
import { getCardScript } from "../src/core";
import { onceKey } from "../src/core/engine/cardEffects";
import {
  spikeKey,
} from "../src/core/scripts/liberation/runner/helpers";
import { newGame, startRunnerTurn } from "./helpers";

const GOLDEN = JSON.parse(
  readFileSync(
    new URL("./fixtures/runner-facts/golden.json", import.meta.url),
    "utf8",
  ),
);
// The rounding and Infinity encoding of the file: compare as the file was written
const asFile = (x: unknown) => JSON.parse(JSON.stringify(x));

describe("the golden boards (leg 1c)", () => {
  it("builds the same 60 boards, each with a live twin", () => {
    expect(golden.length).toBe(GOLDEN.boards.length);
    // Untangle U1c commit 2: the two Bangun boards' only live reader was runScore (deleted with the fenced path, tracker
    // R-140); none of the recorded readers asks the walk (runner/read.ts), so they stand with this named reason
    expect(stops).toEqual([
      "BANGUN / faceup agenda, grip 3: no reader differs from its twin (another identity)",
      "BANGUN / faceup agenda, grip 1 (less than its 2 damage): no reader differs from its twin (grip 3)",
      // The twins differed only in the hand size the damage clock read Clearinghouse's 1 damage against (0 on the Runner's
      // turn: cards/answers.ts turnStartDamage)
      "Chain Reaction / two centrals run, Archives left: no reader differs from its twin (no Chain Reaction in grip)",
    ]);
    expect(golden.map((g) => `${g.case} / ${g.branch}`)).toEqual(
      GOLDEN.boards.map((g: any) => `${g.case} / ${g.branch}`),
    );
  });

  // The one recorded reader whose output is the moved fact itself: Jailbreak's run options now carry its draw
  // (successDraws, a success rider in the walk since R-D 3b B2; the golden ranked list checks its rows); every number is compared as recorded
  const lessDraws = (r: any) => {
    if (r?.runEventOptions?.successDraws === undefined) return r;
    expect(r.runEventOptions.successDraws).toBe(1);
    const rest = { ...r.runEventOptions };
    delete rest.successDraws;
    return { ...r, runEventOptions: rest };
  };
  // F108 (2026-11-25, Jeff's yes in the build thread): one golden number moves, nothing else; the file is not edited. On
  // "Funhouse / rezzed, tagged" the run's click was priced through a card's worth at the tagged rate (clickPrice, clickWorth,
  // cardRate: VRcation's playedWorth and the deck's average card 1.2499 tagged against 1.9694 untagged). F108 waits every
  // Runner card at the untagged rate, tagged or not, so the click costs 1.9694 on this board and runScore goes 1.6284 to
  // 0.9018. Breach, the ice's price, credits, approach and tagsWorth (3.25) are unchanged; so are the twin and every other board.
  const F108: Record<string, Record<string, number>> = {
    "Funhouse / rezzed, tagged": { runScore: 0.9018 },
  };
  // B3b (2026-11-26, brief b3-prompt-view rev 2 S2; the Runner rework coordinator's ruling in runner-rework/b3/
  // b3b-cap-question.md): trojanHostValue left the install action (the host's worth is counterValues.ts trojanHostWorth's,
  // which the outcome already reads). On the six in-grip trojan boards (and their twins) each install on a rezzed host scores
  // the recorded number less the recorded trojanHostValue of its host (the same on every rezzed host of these boards: 3.7;
  // an unrezzed host recorded none and keeps the -3, now RUNNER_TERMS.facedownTrojanHost) and the list sorts again. The extra
  // itself has no reader left, so it leaves the readers and the live list. Every other recorded number compares as recorded;
  // the file is not edited.
  // B4b (b), brief b4-hidden-zones ruling 9 case (iv): one golden number moves, on one twin. The unrezzed Manegarm twin has
  // two facedown cards in remote-1's root (Manegarm and an advanced Offworld Office), and a remote root holds one agenda
  // or asset (rules 3.2.1, 3.3.1, 4.6.6e): the unadvanced card is an agenda at A / (U + 2 (A + S)) of the unseen pool, not
  // A / (A + S + U), so the run scores 17.1517 rather than 20.6809. The advanced card's odds, the board and every other
  // board and twin are unchanged; the file is not edited.
  const B4B_TWIN: Record<string, Record<string, number>> = {
    "Manegarm Skunkworks / rezzed, clicks cover it": { runScore: 17.1517 },
  };
  // R-C1 W0b commit 1, class 1 (brief rc1-w0b-walk-misreads.md rev 1, row 88a, cut row 13): the hold count takes a rig
  // bypass as an option of its walk with its true spends, and adds no bypass price (a worth) to `need`. On the boards with
  // a bypass card that fits the server's ice, serverHold's and serverHoldNextTurn's `need` moves to the walk's credits
  // (Laser Pointer, Fransofia at 15, Malandragem's counter: 0, the bypass costs no credits; Curupira with 3 counters: one
  // barrier bypassed, 3; with 6: both, 0); `holds`, `budget` and `rez` stay, and so does every other reader and board.
  // The once-per-turn flag set: the next turn has the use again (0), this turn not (unchanged). The file is not edited.
  // R-C1 W0b commit 2, class 2 (row 106 a): the walk reads Manegarm's approach toll at 6.9.4g, so on its boards `need`
  // rises by the toll the Runner pays, its cheaper way: [this turn, the next turn] (2 clicks on the next turn, 2 in
  // earned credits; this turn 2 where the clicks cover it, else the 5 credits; a twin is the next branch's board, so two
  // twins move too); `holds` and every other reader stay.
  // R-445: the walk reads Curupira's counter gained by a full break, so at 2 counters it breaks Capacitor fully (both
  // subroutines, 4 credits; the ETR alone is 3) for the third counter and bypasses Pharos: 9 -> 4 (the 2-counter board,
  // and the 3-counter board's twin); `holds` and every other reader stay.
  const W0B: Record<
    "readers" | "twin",
    Record<string, number | [number, number]>
  > = {
    readers: {
      "Manegarm Skunkworks / rezzed, clicks cover it": [2, 2],
      "Manegarm Skunkworks / rezzed, 2 clicks: credits": [5, 2],
      "Manegarm Skunkworks / rezzed, neither": [5, 2],
      "Malandragem / counter, strength 3 ice, flag unset": 0,
      "Curupira / 2 counters": 4,
      "Curupira / 3 counters": 3,
      "Curupira / 6 counters": 0,
      "Laser Pointer / AP ice": 0,
      "Laser Pointer / destroyer ice": 0,
      "Laser Pointer / observer ice": 0,
      "Fransofia Ward / Corp 15 credits": 0,
    },
    twin: {
      "Manegarm Skunkworks / rezzed, 2 clicks: credits": [2, 2],
      "Manegarm Skunkworks / rezzed, neither": [5, 2],
      "Malandragem / counter, its once-per-turn flag set": 0,
      "Malandragem / counter, ice of strength 4 (does not fit)": 0,
      "Curupira / 2 counters": 3,
      "Curupira / 3 counters": 4,
      "Curupira / 6 counters": 3,
      "Laser Pointer / none ice": 0,
      "Fransofia Ward / Corp 14 credits": 0,
    },
  };
  /** The flag-set board's next turn only (its own turn has the use spent). */
  const W0B_NEXT_ONLY: Record<string, number> = {
    "Malandragem / counter, its once-per-turn flag set": 0,
  };
  const w0b = (
    part: "readers" | "twin",
    name: string,
    r: Record<string, any>,
  ) => {
    const need = W0B[part][name];
    const next = part === "readers" ? W0B_NEXT_ONLY[name] : undefined;
    if (need === undefined && next === undefined) return r;
    const out = { ...r };
    const [now, later] = Array.isArray(need) ? need : [need, need ?? next];
    if (now !== undefined) out.serverHold = { ...r.serverHold, need: now };
    out.serverHoldNextTurn = { ...r.serverHoldNextTurn, need: later };
    return out;
  };
  const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
  const B3B = (readers: Record<string, any>) => {
    if (!("trojanHostValue" in readers)) return readers;
    const { trojanHostValue, ...rest } = readers;
    const term = [...new Set(trojanHostValue as number[])];
    if (term.length > 1)
      throw new Error(
        "a board whose hosts differ in trojanHostValue: name each host",
      );
    if (!term.length) return rest;
    const trojan = /^INSTALL_CARD:(Botulus|Tranquilizer)@/;
    const ranked = (rest.rankMainActions as { a: string; score: number }[]).map(
      (r) => (trojan.test(r.a) ? { ...r, score: r4(r.score - term[0]) } : r),
    );
    return {
      ...rest,
      rankMainActions: [...ranked].sort((x, y) => y.score - x.score),
    };
  };
  const B3BLive = (live: string[]) =>
    live.filter((k) => k !== "trojanHostValue");
  // R-C1 W2 commit 2 (reader 1): the ranking's runs and run events read the walk (runner/read.ts), so rankMainActions moves
  // on the boards with a run, a run event or a Trojan's install beside a run (recorded on the branch,
  // tests/fixtures/w2/golden-rank.json); every other reader stays, and the golden file is not edited. Bar 9 (ruling
  // 2026-11-30 00:14Z): a run worth no more than its click is not offered (minus infinity), re-recorded the same way
  const W2_RANK: Record<string, { readers?: unknown; twin?: unknown }> =
    JSON.parse(
      readFileSync(
        new URL("./fixtures/w2/golden-rank.json", import.meta.url),
        "utf8",
      ),
    );
  const w2 = (
    part: "readers" | "twin",
    name: string,
    r: Record<string, any>,
  ) =>
    W2_RANK[name]?.[part] ? { ...r, rankMainActions: W2_RANK[name][part] } : r;
  // Untangle U1c commit 2 (brief u1c-reply-reads-walk.md rev 1 item 4): runScore is deleted with the fenced path, so the
  // golden file's runScore column (and F108's and B4b's moved runScore numbers) has no reader; it is dropped from the
  // expected readers and the live list, and the file is not edited
  const U1C = (r: Record<string, any>) => {
    const rest = { ...r };
    delete rest.runScore;
    return rest;
  };
  const U1CLive = (live: string[]) => live.filter((k) => k !== "runScore");
  // R-C1 CP2 V8: Window of Opportunity's planning walk asks with the derezzed ice known (runLine.ts), now walked as its
  // card (the Corp's rez its choice), so its play's rank moves on its board (recorded on the branch,
  // tests/fixtures/v8/golden-rank.json); the golden file is not edited
  const V8_RANK: Record<string, { readers?: unknown; twin?: unknown }> =
    JSON.parse(
      readFileSync(
        new URL("./fixtures/v8/golden-rank.json", import.meta.url),
        "utf8",
      ),
    );
  const v8 = (
    part: "readers" | "twin",
    name: string,
    r: Record<string, any>,
  ) =>
    V8_RANK[name]?.[part] ? { ...r, rankMainActions: V8_RANK[name][part] } : r;
  // R-C1 CP2 O (the evaluate.ts hosted term, Read-Write Share's hosts left): the share's facedown cards are no longer rig
  // worth (only Bling's and Madani's, playsHosted), so the plays' ranks move on the two share boards (recorded on the
  // branch, tests/fixtures/o/golden-rank.json); the golden file is not edited
  const O_RANK: Record<string, { readers?: unknown; twin?: unknown }> =
    JSON.parse(
      readFileSync(
        new URL("./fixtures/o/golden-rank.json", import.meta.url),
        "utf8",
      ),
    );
  const o = (part: "readers" | "twin", name: string, r: Record<string, any>) =>
    O_RANK[name]?.[part] ? { ...r, rankMainActions: O_RANK[name][part] } : r;
  // R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1): the run and run-event rows are on the board's scale (W1 + p.clicks +
  // the B1 difference; spendCost and runCard gone), so the ranked lists move on the nine boards with a ranked run or run
  // event (recorded on the branch, tests/fixtures/rc2-2a/golden-rank.json); the golden file is not edited
  const P2A_RANK: Record<string, { readers?: unknown; twin?: unknown }> =
    JSON.parse(
      readFileSync(
        new URL("./fixtures/rc2-2a/golden-rank.json", import.meta.url),
        "utf8",
      ),
    );
  const p2a = (
    part: "readers" | "twin",
    name: string,
    r: Record<string, any>,
  ) =>
    P2A_RANK[name]?.[part]
      ? { ...r, rankMainActions: P2A_RANK[name][part] }
      : r;
  // Untangle U5 V1 (brief u5-v1-one-pool.md rev 1): V1-4 (S3) prices an unseen agenda by the hidden-card pool's own agendas
  // and a sure HQ agenda at its points, so HQ and R&D swap ranks on the two Read-Write Share boards; V1-5 (arm Ab) leaves
  // installed ice and open root cards out of the central count, so the agenda odds rise on every board with ice and the
  // ranked list moves on eight more boards (Botulus, Tranquilizer, Window of Opportunity, Jailbreak); only rankMainActions
  // moves. Recorded on the branch, reader by reader (tests/fixtures/u5/golden-readers.json); the golden file is not edited
  const U5_READERS: Record<string, { readers?: Record<string, unknown>; twin?: Record<string, unknown> }> = JSON.parse(readFileSync(new URL("./fixtures/u5/golden-readers.json", import.meta.url), "utf8"));
  const u5 = (part: "readers" | "twin", name: string, r: Record<string, any>) => ({ ...r, ...U5_READERS[name]?.[part] });
  // R-C2 Part 3 (brief rc2-part3-terms.md rev 1, F1): the nudge's bigHand answer (a draw with 2 or fewer cards against a
  // damage Corp, about +0.41 on these boards) is deleted, so DRAW_CARD's row moves on the Botulus and Tranquilizer boards and
  // Jailbreak's, and only it (recorded on the branch over U5 V1, tests/fixtures/rc2-3/golden-rank.json); the golden file is
  // not edited
  const P3_RANK: Record<string, { readers?: unknown; twin?: unknown }> = JSON.parse(readFileSync(new URL("./fixtures/rc2-3/golden-rank.json", import.meta.url), "utf8"));
  const p3 = (part: "readers" | "twin", name: string, r: Record<string, any>) => (P3_RANK[name]?.[part] ? { ...r, rankMainActions: P3_RANK[name][part] } : r);
  // Untangle U7b (brief u7b-rez-reads-walk.md rev 1, R1): each board's corpRez is asked with its ice moved outermost and
  // nothing further in, so the rez model reads the walk there (rezModel.ts rezReading: the Runner's line on the rez and
  // pass boards and where each ends); 19 picks move on 17 boards (11 rez to pass, 8 pass to rez). Recorded on the
  // branch, reader by reader (tests/fixtures/u7b/golden-readers.json); the golden file is not edited
  const U7B_READERS: Record<string, { readers?: Record<string, unknown>; twin?: Record<string, unknown> }> = JSON.parse(readFileSync(new URL("./fixtures/u7b/golden-readers.json", import.meta.url), "utf8"));
  const u7b = (part: "readers" | "twin", name: string, r: Record<string, any>) => ({ ...r, ...U7B_READERS[name]?.[part] });
  // R-D 3b B3 (tracker R-203, coordinator ruling 2026-12-02 22:41Z): chainReactionBonus is deleted (0 fires in Part 0's 331
  // games; cardPlans.ts's hand payoff is Chain Reaction's one owner), so its extra reader leaves every board
  // R-D 3b B2: Jailbreak's draw is a success rider in the walk at the drawn-card owner, cardRate(state, 'runner', 'now'),
  // instead of scoreMain's flat RATES.drawnCard (1.6) on every row: on "Jailbreak / in grip" (its best line breaches) the
  // Jailbreak row goes 5.9865 to 6.2841 (the deck's card at 'now' less 1.6); nothing else moves
  const RD3B_RANK: Record<string, Record<string, number>> = { "Jailbreak / in grip": { "PLAY_OPERATION_OR_EVENT:Jailbreak": 6.2841 } };
  const rd3b = (part: "readers" | "twin", name: string, r: Record<string, any>) => {
    const out = { ...r };
    delete out.chainReactionBonus;
    const moved = part === "readers" ? RD3B_RANK[name] : undefined;
    if (moved && Array.isArray(out.rankMainActions)) out.rankMainActions = out.rankMainActions.map((x: any) => (moved[x.a] !== undefined ? { ...x, score: moved[x.a] } : x));
    return out;
  };
  // R-253 (count first, brief rd-253-count-first.md rev 3): the break plans' spends read their owners (Hantu's,
  // Lobisomem's and Audrey's counters at counterWorth, Audrey's discards at damageWorth, a bioroid's click at clickRate),
  // so breakPlans' value and the readers over it move on the Hantu, Lobisomem and Audrey boards (and Mayfly's ice it does
  // not break, through the board's other plans). Recorded on the branch, reader by reader, with WRITE_R253=1
  // (tests/fixtures/r253/golden-readers.json); the golden file is not edited. The same overlay holds every later move
  // (WRITE_R253=1 rewrites it whole): zone odds (hiddenPool.ts zoneAgendas) moved the HQ and R&D readers on 12 boards; the
  // re-counted run pace (scripts/odds-recount.ts) moved readers on most boards, corpRez's pick on some; the played cards
  // weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT) moved rankMainActions' scores on 10 boards (20 entries with
  // the twins), the top row unchanged where the overlay held one; the damage clock on the Corp's hand chance (R-336) moved
  // rankMainActions' scores on 9 boards (one order, Chain Reaction's; no top pick) and corpRez on Audrey v2's ice it does not break (pass -> rez);
  // R-476 (HQ and R&D at the pool's odds, hiddenPool.ts zoneAgendaOdds) moved 28 of 424 values on 10 of 50 boards
  // R-385 (a breaker covers every subtype it breaks now, evaluate.ts breakerTypesNow): Lobisomem covers barriers, so the Corp
  // passes Capacitor on both Lobisomem barrier twins (rez -> the earlier layers' pass). The no-counter board is built
  // without the engine's install (installedTurn unset), which reads as a Lobisomem about to place its install counter
  // R-389 (Lamplighter's "tag unless they pay 3" on paysOr): Laser Pointer's observer-ice board, iceCost 3.9871, the Corp's rez a pass
  // R-390 S12 (subroutineCosts.ts corpGainPrice: the Corp's gains at creditsLessCost outside the hold count): Laser Pointer's no-ice
  // board's iceCost moves (to 4.98), and Botulus's install score on its two grip boards (19.08 -> 16.25 with the draw rows read once per decision,
  // the order unchanged)
  // R-396 (an agenda's damage as it is scored counts on the damage clock only when the Corp can score it): Audrey v2's
  // board's corpRez back to the fixture's (rez -> pass, the R-336 move undone: the hand chance's agenda threat is out)
  // R-388 (Orbital Superiority no longer a tag punisher, its damage is the damage clock's): a tag is cheaper where the Corp
  // holds Orbital: Laser Pointer's observer ice 3.9871 -> 3.1609, Funhouse untagged 5.3388 and tagged 0.2; on Botulus'
  // 0-target board the install falls below GAIN_CREDIT (-0.6465 -> -0.926), the top pick (run R&D) unchanged
  // R-390 S7(b) (subroutineCosts.ts trashedCardCost: a trashed breaker at least at the coverage the rig loses; the tag's price reads
  // the trash price): Funhouse untagged and the tagged board's twin 5.3388 -> 6.1015
  // The old Corp's deletion: corpRez is asked of the Corp createAgent gives (SimpleCorpAI chooseRez): it moves on 29 boards
  // (42 entries over readers and twins, rez and pass both ways); no other reader moves
  // The Runner's decision frame stands on its own view (runner/core.ts): the Corp's average draw (subroutineCosts.ts corpDrawRate) is read
  // on the dealt R&D, not the real one: Botulus's install score on its two grip boards 16.2468 -> 16.0468, the order unchanged
  // An extra access counts what its steal denies the Corp (effectValues.ts accessWorth): 96 scores and 4 costs move, no order does
  // Damage "when your turn begins" out of the Runner's own turn (cards/answers.ts turnStartDamage; the core deck's Clearinghouse):
  // rankMainActions' scores on 9 boards (18 entries with the twins); Chain Reaction's board reads as its twin. One top pick:
  // Window of Opportunity steps behind Mayfly's install, its scores in the same order, as the click order (bestClick.ts) reads
  // it worth 0.005 more a click later (0.75 less while a hand card was cover against Clearinghouse)
  // A deck card is priced once a decision, on its root board (handValues.ts atDeckRoot): the board after an action no longer
  // reprices the cards still in the deck, so rankMainActions' scores move on 11 boards (at most 0.17 either way: GAIN_CREDIT up
  // 0.05 to 0.08, DRAW_CARD up 0.13 where it moves, Mayfly's install up 0.16, Botulus's and Tranquilizer's down 0.05). Two
  // orders: Window of Opportunity leads its board again, Botulus's install falls a place on its 0-target board
  // Botulus priced once, by its host's ice (iceValues.ts standingCost) at how often the Runner gets there (accessRisk.ts
  // encounterShare): its installs move on its own boards (1 target 2.71 -> 8.92, HQ's one-subroutine ice; 2 targets 16.84 ->
  // 8.52 and 2.72 -> 8.92; none rezzed -0.24 -> -7.75), and its share of the average draw moves rankMainActions' scores on
  // the other boards by at most 0.6
  // The Runner's own run averages (effectValues.ts RUNNER_PACE: fewer runs on HQ, more on R&D): Botulus's installs on HQ's ice fall
  // (8.92 -> 3.92) and still lead their boards; the prices of a bypass fall by up to 0.5; the other scores move by at most 0.6
  // "or end the run" (subroutineCosts.ts orEndRun) is the end with a program installed too (1.14.5): the boards beside a Ballista move
  const R253_FILE = new URL("./fixtures/r253/golden-readers.json", import.meta.url);
  const R253_READERS: Record<string, { readers?: Record<string, unknown>; twin?: Record<string, unknown> }> = process.env.WRITE_R253 ? {} : JSON.parse(readFileSync(R253_FILE, "utf8"));
  const r253 = (part: "readers" | "twin", name: string, r: Record<string, any>) => ({ ...r, ...R253_READERS[name]?.[part] });
  const r253Record = (part: "readers" | "twin", name: string, got: Record<string, any>, want: Record<string, any>) => {
    const moved = Object.fromEntries(Object.keys(got).filter(k => JSON.stringify(got[k]) !== JSON.stringify(want[k])).map(k => [k, got[k]]));
    if (Object.keys(moved).length) (R253_READERS[name] ??= {})[part] = moved;
  };
  afterAll(() => {
    if (process.env.WRITE_R253) writeFileSync(R253_FILE, JSON.stringify(R253_READERS, null, 1) + "\n");
  });
  for (const [i, want] of (GOLDEN.boards as any[]).entries()) {
    it(`${want.case} / ${want.branch}: every reader gives the golden number`, () => {
      const got = asFile(golden[i]);
      got.readers = lessDraws(got.readers);
      got.twin = lessDraws(got.twin);
      expect(got.board).toEqual(want.board);
      const name = `${want.case} / ${want.branch}`;
      const readers = r253("readers", name, rd3b("readers", name, u7b("readers", name, p3("readers", name, u5("readers", name, p2a(
        "readers",
        name,
        U1C(
          o(
            "readers",
            name,
            v8(
              "readers",
              name,
              w2(
                "readers",
                name,
                w0b("readers", name, { ...B3B(want.readers), ...F108[name] }),
              ),
            ),
          ),
        ),
      ))))));
      const twin = r253("twin", name, rd3b("twin", name, u7b("twin", name, p3("twin", name, u5("twin", name, p2a(
        "twin",
        name,
        U1C(
          o(
            "twin",
            name,
            v8(
              "twin",
              name,
              w2(
                "twin",
                name,
                w0b("twin", name, { ...B3B(want.twin), ...B4B_TWIN[name] }),
              ),
            ),
          ),
        ),
      ))))));
      if (process.env.WRITE_R253) {
        r253Record("readers", name, got.readers, readers);
        r253Record("twin", name, got.twin, twin);
        return;
      }
      expect(got.readers).toEqual(readers);
      expect(got.twin).toEqual(twin);
      // W0b: where the moved needs make the board and its twin read alike (or apart), serverHold leaves (or joins) the
      // live readers, by the file's own rule (a reader whose output differs from its twin's)
      // U7b: on a board whose corpRez moved, corpRez is live by the same rule
      // Re-counted run pace: where the overlay moves corpRez, it is live by the same rule
      const rezMoved = U7B_READERS[name] !== undefined || R253_READERS[name]?.readers?.corpRez !== undefined || R253_READERS[name]?.twin?.corpRez !== undefined;
      // R-389: iceCost moved by the overlay is live by the same rule
      const costMoved = R253_READERS[name]?.readers?.iceCost !== undefined || R253_READERS[name]?.twin?.iceCost !== undefined;
      // R-515: iceCreditNeed too
      const needMoved = R253_READERS[name]?.readers?.iceCreditNeed !== undefined || R253_READERS[name]?.twin?.iceCreditNeed !== undefined;
      const moved = (k: string) =>
        k === "serverHold" || k === "serverHoldNextTurn" || (k === "rankMainActions" && stops.some((x) => x.startsWith(`${name}:`))) || (k === "corpRez" && rezMoved) || (k === "iceCost" && costMoved) || (k === "iceCreditNeed" && needMoved);
      const w0bLive = Object.keys(readers).filter((k) =>
        moved(k)
          ? JSON.stringify(readers[k]) !== JSON.stringify(twin[k])
          : U1CLive(B3BLive(want.live)).includes(k),
      );
      expect(got.live).toEqual(
        W0B.readers[name] !== undefined || W0B.twin[name] !== undefined || rezMoved || stops.some((x) => x.startsWith(`${name}:`))
          ? w0bLive
          : U1CLive(B3BLive(want.live)),
      );
    });
  }

  it("reads every L11 entry against the engine as before", () => {
    expect(asFile(L11)).toEqual(GOLDEN.l11);
  });
});

// ------------------------------------------------------------------------------------------------ the moved facts (bar 6)

/** The codes whose entry has the field, sorted: a new card with it fails here until someone looks (ruling A). */
const carrying = (has: (e: (typeof CARDS)[string]) => unknown) =>
  Object.keys(CARDS)
    .filter((code) => has(CARDS[code]))
    .sort();

describe("the facts read from the card entries (R-A A-move)", () => {
  it("names the cards each generic reader reads today", () => {
    // holdFacts, now read by both sides
    expect(carrying((e) => e.holdFacts?.breaksHostSubroutine)).toEqual([
      "30004",
    ]); // Botulus: botulusBreaks, the encounter's use
    expect(carrying((e) => e.holdFacts?.hostBypass)).toEqual(["34082"]); // Physarum Entangler: physarumCost
    // plainIcePrice reads one encounter shape: the run ends unless N tags, no threat line (Funhouse)
    expect(
      carrying(
        (e) =>
          e.holdFacts?.encounter?.toll?.endRun &&
          e.holdFacts.encounter.unless?.tags &&
          e.holdFacts.encounter.threatAtLeast === undefined,
      ),
    ).toEqual(["30054"]);
    // runFacts, by field
    const breaker = (k: string) =>
      carrying(
        (e) =>
          (e.runFacts?.breaker as Record<string, unknown> | undefined)?.[k],
      );
    expect(breaker("trashedWhenRunEnds")).toEqual(["30032"]); // Mayfly
    expect(breaker("breaksPerEncounter")).toEqual(["34026"]); // Slap Vandal
    expect(breaker("boostPerCounter")).toEqual(["33027", "35008"]); // Propeller, Hantu
    expect(breaker("boostPerGripCard")).toEqual(["34004"]); // Audrey v2
    expect(breaker("breakByCounter")).toEqual(["33018", "34004", "34090"]); // Revolver, Audrey v2, Lobisomem
    expect(breaker("boostOnce")).toEqual(["34092"]); // Pressure Spike
    expect(breaker("lowerPerStealthCredit")).toEqual(["36004"]); // Corsair
    expect(breaker("noEndRun")).toEqual(["34005"]); // Banner
    expect(carrying((e) => e.runFacts?.bypass)).toEqual([
      "33019",
      "34015",
      "34016",
      "34081",
      "35021",
    ]); // Backstitching, Curupira, Laser Pointer, Malandragem, Fransofia Ward
    expect(carrying((e) => e.runFacts?.firstIce)).toEqual(["34012", "34078"]); // S-Dobrado, Alarm Clock
    expect(carrying((e) => e.runFacts?.lowerPerCounter)).toEqual(["30008"]); // Leech (R-D 2d-2)
    expect(carrying((e) => e.runFacts?.trojan)).toEqual(["30004", "30017"]); // Botulus, Tranquilizer
    expect(carrying((e) => e.runFacts?.faceupAgendaAccess)).toEqual(["35068"]); // BANGUN
    expect(carrying((e) => e.runFacts?.hostileNotTrap)).toEqual(["33041", "35061"]); // Bladderwort, Idiosyncresis
    expect(carrying((e) => e.runFacts?.playsAfterSuccessfulRuns)).toEqual([
      "33022",
      "36001",
    ]); // Deep Dive, Chain Reaction
    expect(carrying((e) => e.run?.().successDraws)).toEqual(["30028"]); // Jailbreak
  });

  it("reads back every moved fact from its entry", () => {
    const f = (code: string) => CARDS[code].runFacts;
    expect(f("30032")?.breaker?.trashedWhenRunEnds).toBe(true);
    expect(f("35068")?.faceupAgendaAccess).toEqual({ meatDamage: 2, tags: 1 });
    expect(f("35008")?.breaker?.boostPerCounter).toEqual({
      kind: "virus",
      strength: 2,
    });
    expect(CARDS["30004"].holdFacts?.breaksHostSubroutine).toEqual({
      counter: "virus",
    });
    expect(f("30004")?.trojan).toEqual({ second: "adds" });
    expect(f("30017")?.trojan).toEqual({ second: "idle" });
    expect(f("34004")?.breaker).toEqual({
      breakByCounter: { kind: "virus" },
      boostPerGripCard: { strength: 3 },
    });
    expect(f("34005")?.breaker?.noEndRun).toEqual({
      credits: 2,
      fits: { subtype: "barrier", allSubsEndTheRun: true },
    });
    expect(f("34090")?.breaker?.breakByCounter).toEqual({
      kind: "power",
      fits: { subtype: "barrier" },
      creditsPerSubroutine: 1,
    });
    expect(f("34092")?.breaker?.boostOnce).toEqual({
      strength: 9,
      credits: 2,
      when: { threatAtLeast: 4 },
      once: { per: "run", flag: "pressure-spike:<instance>" },
    });
    expect(f("36004")?.breaker?.lowerPerStealthCredit).toEqual({ strength: 3 });
    expect(f("34026")?.breaker?.breaksPerEncounter).toBe(1);
    expect(CARDS["34082"].holdFacts?.hostBypass).toEqual({
      creditsPerSubroutine: 1,
      unlessSubtype: "barrier",
    });
    expect(CARDS["30054"].holdFacts?.encounter).toEqual({
      toll: { endRun: true },
      unless: { tags: 1 },
    });
    // S-Dobrado's first ice is free: its branch charges nothing (its policy), so its entry must say 0 clicks
    expect(f("34012")?.firstIce).toEqual({
      option: "bypassFirst",
      clicks: 0,
      next: { when: { threatAtLeast: 4 }, clicks: 1 },
    });
    expect(f("34078")?.firstIce).toEqual({ option: "alarmClock", clicks: 2 });
    // R-D 2d (R-33a): "When your turn begins, you may run HQ" (5.7.1d); the only card with a turn-start run, and it
    // carries a first-ice use for that run (corp/hold.ts turnStartOf reads the two together)
    expect(CARDS["34078"].holdFacts?.turnStartRun).toEqual({ server: "hq" });
    const turnStart = Object.entries(CARDS).filter(([, e]) => e.holdFacts?.turnStartRun).map(([code]) => code);
    expect(turnStart).toEqual(["34078"]);
    for (const code of turnStart) expect(CARDS[code].runFacts?.firstIce, code).toBeDefined();
    expect(f("35061")?.hostileNotTrap).toBe(true);
    expect(f("34081")?.bypass).toEqual([
      {
        fits: { strengthAtMost: 3 },
        cost: {
          counter: { kind: "power", n: 1 },
          once: { per: "turn", flag: "once:<instance>:0" },
        },
      },
      { when: { threatAtLeast: 4 }, cost: { removed: true } },
    ]);
    expect(f("34016")?.bypass).toEqual([
      {
        fits: { keywordAny: ["ap", "destroyer", "observer"] },
        cost: { trashed: true },
      },
    ]);
    expect(f("34015")?.bypass).toEqual([
      {
        fits: { subtype: "barrier" },
        cost: { counter: { kind: "power", n: 3 } },
      },
    ]);
    expect(f("35021")?.bypass).toEqual([
      { when: { corpCreditsAtLeast: 15 }, cost: { trashed: true } },
    ]);
    expect(f("36001")?.playsAfterSuccessfulRuns).toEqual([
      "hq",
      "rd",
      "archives",
    ]);
    expect(runEventOptions("30028")).toEqual({
      extraAccesses: 1,
      successDraws: 1,
    });
  });

  it("has one entry for each first-ice option, a runner formula for every bypass used up on use, and a grip boost for every counter break without credits", () => {
    const options = Object.values(CARDS).flatMap((e) =>
      e.runFacts?.firstIce ? [e.runFacts.firstIce.option] : [],
    );
    expect(options.sort()).toEqual(["alarmClock", "bypassFirst"]);
    for (const [code, e] of Object.entries(CARDS))
      for (const mode of e.runFacts?.bypass ?? [])
        if (mode.cost.trashed || mode.cost.removed)
          expect(e.runner, `${code}: priced by runnerEffect`).toBeTypeOf(
            "function",
          );
    for (const [code, e] of Object.entries(CARDS)) {
      const b = e.runFacts?.breaker;
      if (
        b?.breakByCounter &&
        b.breakByCounter.creditsPerSubroutine === undefined
      )
        // Audrey's plan (a grip card a boost), or the script's credit boost (Revolver: 2 credits, +3)
        expect(!!b.boostPerGripCard || (getCardScript(code)?.breaker?.boostAmount({} as never, {} as never) ?? 0) > 0, `${code}: Audrey's plan or a credit boost`).toBe(true);
    }
  });

  it("states the engine's own flag names (A-log L10)", () => {
    const s = newGame(1);
    const spike = createCardInstance(s, "34092");
    const mal = createCardInstance(s, "34081");
    const flag = (code: string, card: typeof spike, i: number) => {
      const breakerOnce = CARDS[code].runFacts?.breaker?.boostOnce?.once.flag;
      return (
        breakerOnce ?? CARDS[code].runFacts!.bypass![i].cost.once!.flag
      ).replace("<instance>", card.instanceId);
    };
    expect(flag("34092", spike, 0)).toBe(spikeKey(spike));
    expect(flag("34081", mal, 0)).toBe(onceKey(mal));
  });

  it("gives Malandragem's counter mode one use a turn with two counters and two fitting ice (ruling B)", () => {
    const s = structuredClone(newGame(1));
    startRunnerTurn(s);
    s.runner.credits = 10;
    s.corp.credits = 10;
    for (const code of ["30047", "30047"]) {
      const ice = createCardInstance(s, code); // Karuna: strength 3, fits
      ice.isRezzed = true;
      ice.runnerKnows = true;
      s.corp.servers.hq.ice.push(ice);
    }
    const mal = createCardInstance(s, "34081");
    mal.isRezzed = true;
    mal.tokens = { ...mal.tokens, power: 2 };
    s.runner.rig.programs.push(mal);
    const b = runBypasses(s, "hq");
    expect(b.ids.size).toBe(1);
    expect(b.price).toBe(counterWorthOf(s, "34081", "power"));
  });
});
