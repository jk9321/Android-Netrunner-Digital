/**
 * R-290 (GitHub issue #96; brief runner-rework/briefs/rd-290-corp-draw-hq.md, ruling r290/ruling-step0.md and its
 * Corp co-read addendum). Piranhas: "[sub] You may draw 1 card. [sub] Do 1 net damage. [sub] End the run if there are
 * more cards in HQ than in the grip." Subroutines resolve one at a time in order (CR v26.03 6.9.3c, 9.8.2), so the third
 * reads HQ after the first's draw and the grip after the second's damage. The walk read HQ as the board's fixed size, so
 * in Jeff's game (T12) the Runner drew to a grip of 6 against an HQ of 5 and ran: it read 5 > 5 false, but the Corp drew
 * to 6 and the run ended. The Corp's hold read the same line, so it under-read Piranhas too. A Corp draw is capped at
 * R&D's size (drawing from an empty R&D loses the game, 1.7.2c, so the Corp never takes that draw). Anemone's rez use
 * ("you may trash 1 card from HQ to do 2 net damage") takes a card out of HQ for the rest of the run.
 * Move numbers index the fixture's moves (the board before that move).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { GameRunner, HeuristicCorpAI, createAgent } from '../src/ai';
import { subroutineBlocks } from '../src/ai/runs';
import { iceSubroutines } from '../src/core/engine/ice';
import { holdAt, made, mismatches, questions } from './helpers/holdHq';
import { Walk, serverHold } from '../src/ai/corp/hold';
import { asSide } from '../src/ai/pricing';
import { breakerCodes } from '../scripts/stage-d/golden-prices';

const T = 600_000;
const C = { ANEMONE: '33043', BOTO: '34109', PIRANHAS: '34117' };

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/r290/report-96.json', import.meta.url), 'utf8'));

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

/** The board with its first `n` HQ cards taken out (the Runner sees only the count). */
const fewerInHq = (s: GameState, n: number): GameState => structuredClone({ ...s, corp: { ...s.corp, hq: s.corp.hq.slice(n) } });

describe('R-290: the Corp draws during a run (Piranhas, issue #96)', () => {
  // T12, move 192: HQ 5, grip 6 (drawn from 4), 0 credits, 2 clicks; remote 4 is Ping (unrezzed, inner) and Piranhas
  // (rezzed, outer), no breaker the Runner can pay for. Every subroutine fires: HQ 6, grip 5, the run ends
  it('#96 T12: the Runner does not run into Piranhas when the Corp\'s draw makes HQ bigger than the grip', { timeout: T }, () => {
    const s = replayTo(192);
    expect([s.corp.hq.length, s.runner.grip.length, s.runner.clicks, s.runner.credits]).toEqual([5, 6, 2, 0]);
    const a = createAgent('runner', 'normal').chooseAction(s);
    expect(a).not.toEqual({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-4' });
  });

  it('#96 T12 with one card fewer in HQ: the grip still beats HQ after the draw (5 against 5), and the Runner runs', { timeout: T }, () => {
    const a = createAgent('runner', 'normal').chooseAction(fewerInHq(replayTo(192), 1));
    expect(a).toEqual({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-4' });
  });

  // Jeff's ruling (2026-12-14): with the Runner unable to get back in this turn, either answer is right so long as the run
  // stops. Here both do: the draw ends the run on Piranhas' third subroutine (HQ 6 against a grip of 5), and without it
  // the Corp's 10 credits rez Ping (2) further in, which this Runner (0 credits, Audrey v2 with no counter, Botulus on HQ's
  // ice) can't break. The pin: the Corp's hold reads remote-4 as held this run, and the Corp's own answers, played on by
  // both agents, stop the run before Next Big Thing is reached
  it("#96 T12: the Corp's answer to Piranhas' draw stops the run, as its hold reads it", { timeout: T }, () => {
    const s = replayTo(195);
    const p = s.pendingPrompts[0];
    expect(p && 'source' in p ? p.source?.cardCode : undefined).toBe(C.PIRANHAS);
    expect(asSide('corp', () => serverHold(s, 'remote-4', { when: 'thisRun', mustRez: [] })).holds).toBe(true);
    const nbt = s.corp.servers['remote-4'].root[0].instanceId;
    // The Corp's own answer, then each answer forced: every one stops the run
    const forced = (id: string) => executeAction(structuredClone(s), { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId: id } } as GameAction);
    for (const start of [s, forced('yes'), forced('no')]) {
      const g = new GameRunner(structuredClone(start), { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
      for (let i = 0; i < 200 && g.state.activeRun && !g.state.winner; i++) if (!g.step()) break;
      expect(g.state.activeRun).toBeNull();
      expect(g.state.runner.score).toBe(s.runner.score);
      expect(g.state.corp.servers['remote-4'].root.map(c => c.instanceId)).toContain(nbt);
    }
  });

  // Piranhas alone, rezzed, nothing to break it with, one click (the run). Grip g, HQ h: the run ends when h + 1 > g - 1
  it('the Corp hold: Piranhas holds when the draw makes HQ bigger than the grip after the damage (HQ 4, grip 5)', { timeout: T }, () => {
    expect(holdAt(made([[C.PIRANHAS, true]], { grip: 5, clicks: 1, hq: 4 })).holds).toBe(true);
    expect(holdAt(made([[C.PIRANHAS, true]], { grip: 5, clicks: 1, hq: 3 })).holds).toBe(false);
  });

  // The Corp still owes its turn-start draw (5.6.1e): taking R&D's last card decks it there (1.7.2c; valueModel.ts
  // corpDrawRoom), so at R&D 1 the walk draws nothing and the Corp's own answer declines
  it("the Corp hold: at R&D 1 the draw would deck the Corp, so Piranhas does not hold at HQ 4, grip 5, and the Corp AI declines Piranhas' draw", { timeout: T }, () => {
    const s = made([[C.PIRANHAS, true]], { grip: 5, clicks: 1, hq: 4 });
    s.corp.rd = s.corp.rd.slice(0, 1);
    expect(holdAt(s).holds).toBe(false);
    const p = replayTo(195);
    p.corp.rd = p.corp.rd.slice(0, 1);
    expect(new HeuristicCorpAI().chooseAction(p)).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'no' } });
  });

  it('the Corp hold: no draw from an empty R&D (1.7.2c), so Piranhas does not hold at HQ 4, grip 5', { timeout: T }, () => {
    const s = made([[C.PIRANHAS, true]], { grip: 5, clicks: 1, hq: 4 });
    s.corp.rd = [];
    expect(holdAt(s).holds).toBe(false);
  });

  // Anemone (unrezzed, outer) then Piranhas (rezzed, inner), grip 6, one click. The Corp rezzes Anemone and trashes a
  // card from HQ for 2 net damage (grip 4), Anemone's subroutine does 1 (grip 3), then Piranhas: HQ h - 1 + 1, grip 2
  const anemoneThenPiranhas = (hq: number) => made([[C.PIRANHAS, true], [C.ANEMONE, false]], { grip: 6, clicks: 1, hq });
  it("Anemone then Piranhas: Anemone's trash leaves HQ a card smaller for Piranhas (HQ 2 gets in, HQ 3 holds)", { timeout: T }, () => {
    expect(holdAt(anemoneThenPiranhas(2)).holds).toBe(false);
    expect(holdAt(anemoneThenPiranhas(3)).holds).toBe(true);
  });

  it('Anemone then Piranhas: the HQ key answers as the full HQ size, the whole Hold and every reach order, at HQ 0 to 5', { timeout: T }, () => {
    for (const hq of [0, 1, 2, 3, 4, 5]) expect(mismatches(anemoneThenPiranhas(hq), `anemone-piranhas hq ${hq}`).found).toEqual([]);
  });

  // Red team S1: Anemone (outer, unrezzed) then Boto (inner, rezzed), HQ 1, grip 5, one click. Taking Anemone's use
  // empties HQ, and Boto's "trash 1 card from HQ to end the run" can no longer end it; the Corp declines it and Boto ends
  // the run. The use is the Corp's choice where HQ is read after it
  it('Anemone then Boto at HQ 1: the Corp keeps its card for Boto (declines Anemone\'s use), and the server holds', { timeout: T }, () => {
    expect(holdAt(made([[C.BOTO, true], [C.ANEMONE, false]], { grip: 5, clicks: 1, hq: 1 })).holds).toBe(true);
  });

  it("endRunIfHqBigger's price reads Piranhas' draw and damage before it (#96 T12: blocks at HQ 5, grip 6; not at HQ 4)", { timeout: T }, () => {
    const s = replayTo(192);
    const ice = s.corp.servers['remote-4'].ice.find(c => c.cardCode === C.PIRANHAS)!;
    const label = iceSubroutines(s, ice)[2].label;
    expect(subroutineBlocks(s, label, ice)).toBe(true);
    expect(subroutineBlocks(fewerInHq(s, 1), label, ice)).toBe(false);
    // With no host (a label priced alone), the counts as they are: 5 > 6 is false
    expect(subroutineBlocks(s, label)).toBe(false);
  });
});

describe("R-290: an end's HQ trash carries to the turn's later runs (red team S2)", () => {
  // Boto alone, rezzed, the Runner with 0 credits. HQ 1, grip 3, four clicks: run 1 takes 2 net damage and Boto ends it
  // by trashing HQ's last card; a draw (grip 2); run 2 takes 2 net damage and Boto can no longer end it (HQ empty), so
  // the Runner gets in for 0. At HQ 2 run 2 ends too, and a third run's damage is a flatline (10.4.4)
  it('Boto at HQ 1: holds against one run, not against a turn of four clicks (its trash leaves HQ empty)', { timeout: T }, () => {
    expect(holdAt(made([[C.BOTO, true]], { grip: 3, clicks: 1, credits: 0, hq: 1 })).holds).toBe(true);
    expect(holdAt(made([[C.BOTO, true]], { grip: 3, clicks: 4, credits: 0, hq: 1 })).holds).toBe(false);
    expect(holdAt(made([[C.BOTO, true]], { grip: 3, clicks: 4, credits: 0, hq: 2 })).holds).toBe(true);
  });

  it('Boto over several runs: the HQ key answers as the full HQ size at HQ 0 to 4', { timeout: T }, () => {
    for (const hq of [0, 1, 2, 3, 4]) expect(mismatches(made([[C.BOTO, true]], { grip: 3, clicks: 4, credits: 0, hq }), `boto hq ${hq}`).found).toEqual([]);
  });
});

describe("R-290: the gate's bracketing walks bound the exact one (corp/hold.ts needAtMost)", () => {
  const T = 600_000;
  // A decoder (Piranhas is a code gate) or any breaker in turn, and the money to use it, so the Runner can break the
  // draw on some boards and the bracket is not trivial
  const DECODERS = ['35020', '26005', '34090', '33070'];
  const BREAKERS = [...DECODERS, ...breakerCodes()];
  const boards = (hq: number, k: number) => [
    made([[C.PIRANHAS, true]], { grip: 5, clicks: 1 + (k % 4), credits: k % 7, programs: [DECODERS[k % DECODERS.length]], hq }),
    made([[C.PIRANHAS, true], [C.ANEMONE, false]], { grip: 6, clicks: 1 + (k % 3), credits: k % 8, programs: [DECODERS[(k + 1) % DECODERS.length]], hq }),
    made([[C.BOTO, true], [C.PIRANHAS, true]], { grip: 4, clicks: 1 + (k % 4), credits: k % 9, programs: [DECODERS[(k + 2) % DECODERS.length], BREAKERS[(k * 7) % BREAKERS.length]], hq }),
  ];
  it("the walk that never grows HQ needs no more than the exact walk, and the one that never breaks a draw no less, on one run and a turn's", { timeout: T }, () => {
    let apart = 0;
    let read = 0;
    for (let k = 0; k < 24; k++)
      for (const hq of [3, 4, 5, 6])
        for (const s of boards(hq, k))
          for (const q of asSide('corp', () => questions(s, 'remote1')))
            for (const retries of [false, true]) {
              const target = [{ server: q.server, ice: q.ice }];
              const need = (mode?: 'none' | 'grow') => asSide('corp', () => new Walk(q.board, target, undefined, retries, mode).turn({ ...q.first, clicks: q.maxClicks }));
              const exact = new Walk(q.board, target, undefined, retries);
              if (!exact.drawsRead) continue;
              read++;
              const [none, mid, grow] = [need('none'), need(), need('grow')];
              expect(none, `board ${k} hq ${hq}`).toBeLessThanOrEqual(mid);
              expect(mid, `board ${k} hq ${hq}`).toBeLessThanOrEqual(grow);
              if (none < grow) apart++;
            }
    // Some boards read the draw, and on some the two bounds differ (the exact walk is asked between them)
    expect(read).toBeGreaterThan(50);
    expect(apart).toBeGreaterThan(5);
  });
});
