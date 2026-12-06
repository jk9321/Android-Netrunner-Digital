/**
 * Item 4' count for the Parhelion Corp gaps (brief netrunner-ai/fixes/parhelion-corp/brief.md REV 1: Nanisivik's rez,
 * count only, after R-261b's fact). No pool deck holds Nanisivik Grid, so a probe: the Thule pool deck (nrdb-hb-sg-ph)
 * with its 3 Mr. Hendrik swapped for 3 Nanisivik Grid, against every pool Runner deck. Counts the Corp's rez windows
 * with an unrezzed Nanisivik among the candidates (playout's chooseRez at approach_ice/approach_server), how many had a
 * facedown ice in Archives (the Corp may look, rule 4.4.6c) and the credits to rez it, how many it rezzed, and the
 * approaches it fired on; `offered` counts the windows with Nanisivik a legal rez whether or not the playout asked the Corp
 * (wantsStop). Measurement only.
 *
 *   SHARD=0/4 npx vite-node scripts/parhelion-corp/nanisivik-count.ts -- SEEDS=1
 */
import { createAgent } from "../../src/ai";
import { GameRunner, rezCandidates } from "../../src/ai/playout";
import {
  availableCredits,
  cardDef,
  CardInstance,
  createInitialGameState,
  GameAction,
  GameState,
  rezCostOf,
} from "../../src/core";
import { deckGameSetup, STARTER_DECKS } from "../../src/data/decks";
import { NSG_SAMPLE_DECKS } from "../../src/data/testDecks/nsgSamples";
import { NRDB_TEST_DECKS } from "../../src/data/testDecks/nrdb";
import { IDENTITY_TEST_DECKS } from "../../src/data/testDecks/identityDecks";

const NANISIVIK = "33111";
const [shard, shards] = (process.env.SHARD ?? "0/1").split("/").map(Number);
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.includes("="))
    .map((a) => a.split("=")),
);
const SEEDS = Number(args.SEEDS ?? 1);
type Deck = {
  id: string;
  name: string;
  side: "corp" | "runner";
  cards: Record<string, number>;
};
const thule = (IDENTITY_TEST_DECKS as Deck[]).find(
  (d) => d.id === "nrdb-hb-sg-ph",
)!;
const { "Mr. Hendrik": hendrik, ...rest } = thule.cards;
if (hendrik !== 3) throw new Error("probe deck: expected 3 Mr. Hendrik");
const probe: Deck = {
  ...thule,
  id: "probe-thule-nanisivik",
  cards: { ...rest, "Nanisivik Grid": 3 },
};
const runners = (
  [...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS] as Deck[]
).filter((d) => d.side === "runner");
const roots = (s: GameState) =>
  Object.values(s.corp.servers).flatMap((v) => v.root);
const facedownIce = (s: GameState) =>
  s.corp.archives.faceDown.filter((c) => cardDef(c).type_code === "ice").length;
let deal = 0;
for (const [ri, r] of runners.entries())
  for (let g = 0; g < SEEDS; g++) {
    if (deal++ % shards !== shard) continue;
    const seed = 60001 + ri * 10 + g;
    const n = {
      installedTurns: 0,
      windows: 0,
      windowsWithIce: 0,
      windowsAffordable: 0,
      windowsBoth: 0,
      rezzed: 0,
      rezzedWithIce: 0,
      fired: 0,
      offered: 0,
    };
    const seen = new Set<number>();
    const corp = createAgent("corp", "normal", {});
    const wrapped = {
      side: "corp" as const,
      chooseAction: (s: GameState) => {
        if (
          !seen.has(s.turnNumber) &&
          roots(s).some((c) => c.cardCode === NANISIVIK)
        ) {
          seen.add(s.turnNumber);
          n.installedTurns++;
        }
        return corp.chooseAction(s);
      },
      chooseRez: (s: GameState, cands: CardInstance[]): GameAction | null => {
        const a = corp.chooseRez!(s, cands);
        const nan = cands.find((c) => c.cardCode === NANISIVIK);
        if (nan) {
          const ice = facedownIce(s) > 0,
            pay = availableCredits(s, "corp") >= rezCostOf(s, nan);
          n.windows++;
          if (ice) n.windowsWithIce++;
          if (pay) n.windowsAffordable++;
          if (ice && pay) n.windowsBoth++;
          if (
            a &&
            a.type === "REZ_CARD" &&
            a.cardInstanceId === nan.instanceId
          ) {
            n.rezzed++;
            if (ice) n.rezzedWithIce++;
          }
        }
        return a;
      },
    };
    const t0 = Date.now();
    let rec: Record<string, unknown> = { runner: r.id, seed };
    try {
      const gr = new GameRunner(
        createInitialGameState(deckGameSetup(seed, probe as never, r as never)),
        {
          corp: wrapped as never,
          runner: createAgent("runner", "normal", {}) as never,
        },
      );
      // Every Corp rez window with Nanisivik a legal rez, asked by the playout's wantsStop or not (`offered`, once per window)
      const offers = new Set<string>();
      for (let k = 0; k < 4000 && gr.state.turnNumber <= 80; k++) {
        const s = gr.state,
          w = s.priority;
        if (
          w &&
          w.holder === "corp" &&
          s.activePlayer === "runner" &&
          !s.pendingPrompts.length &&
          (w.step === "approach_ice" || w.step === "approach_server")
        ) {
          const key = `${s.turnNumber}:${s.runsThisTurn.length}:${w.step}:${s.activeRun?.icePosition}`;
          if (
            !offers.has(key) &&
            rezCandidates(s, w.step).some((c) => c.cardCode === NANISIVIK)
          ) {
            offers.add(key);
            n.offered++;
          }
        }
        if (!gr.step()) break;
      }
      const log = gr.state.log.map(
        (l) => (l as { message?: string }).message ?? "",
      );
      n.fired = log.filter((m) => /faceup \(Nanisivik Grid\)\./.test(m)).length;
      rec = {
        ...rec,
        winner: gr.state.winner ?? null,
        turns: gr.state.turnNumber,
        rezLog: log.filter((m) => /to rez Nanisivik Grid\./.test(m)).length,
      };
    } catch (e) {
      rec = { ...rec, crashed: String((e as Error).message).slice(0, 200) };
    }
    console.log(
      JSON.stringify({
        ...rec,
        ...n,
        secs: Math.round((Date.now() - t0) / 1000),
      }),
    );
  }
