/**
 * F146 (brief netrunner-ai/untangle/briefs/f146-hold-question-speed.md rev 0, form A, bar 3): `turnQuestion` asks the
 * rig's bypass modes once before its rez-set loop, and builds no per-set board when there are none. A speed fix only:
 * the question must be byte-equal to the parent's (beta 158a0c6), whose loop asked `runTarget` (a `bypassBoard` and
 * `fitMasks` per set, its approach tolls thrown away) for every affordable set.
 *
 * The reference below is the parent's loop, verbatim but for its name, on the parent's own exported pieces (`walkStart`,
 * `walkIce` as `turnIce` memoises it, `runTarget`). The rest of the question (`turnInput`, the budget, the ice, the
 * approach tolls) is code F146 does not touch, so the parent's question is the branch's with the parent's sets.
 * Boards: the recorded human games (the pins' fixtures) every few moves, each server, the Corp's credits and an unlimited
 * rez budget (holdingRez), the next turn and the rest of a turn, every turn's-end derez pick; and hand-built boards with
 * rig bypass cards (Malandragem 34081, Curupira 34015, Laser Pointer 34016; card text in tests/holdBypassOption.test.ts),
 * where the fits differ from set to set, so the "has modes" branch is read too.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { TurnQuestion, nextTurnBoard, questionKey, runTarget, turnEndDerezPicks, turnQuestion, walkIce, walkStart } from '../src/ai/corp/hold';
import { TurnFrom, nextTurn } from '../src/ai/nextTurnMoney';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installIceForTest, newGame } from './helpers';
import { rezSetPricer } from '../src/ai/rezPayment';
import '../src/ai';
import { installCorpFloorCheck } from './helpers/corpFloor';

// F241: every Corp walk value on this file's boards is checked against the Corp reading's floor (tests/helpers/corpFloor.ts)
beforeAll(() => installCorpFloorCheck());

const inCorp = <X>(s: GameState, f: () => X): X => asSide('corp', () => inDecision(s, 'corp', () => f()));

/**
 * The parent's rez sets (beta 158a0c6 hold.ts turnQuestion's loop and sort), with F240's rule since: an ice the Corp
 * cannot rez on the board money aside (WalkIce.unrezzable) is in no affordable set; and ai-corp-rez-pay's: a set's rez is
 * what it takes from the pool (rezSetPricer, forfeits planned against the Corp's credits or its pool where the budget is
 * unbounded), with each ice's pool part (`costs`) where the set pays some of it another way.
 */
function parentSets(state: GameState, server: string, corpCredits: number, from: TurnFrom, picked?: string[]): TurnQuestion['sets'] {
  const all = state.corp.servers[server]?.ice ?? [];
  const start = walkStart(state, true, !from.rest, picked);
  const base = walkIce(state, start, all);
  const n = Math.min(all.length, 10);
  const sets: TurnQuestion['sets'] = [];
  const price = rezSetPricer(state, all.slice(0, n));
  for (let mask = 0; mask < 1 << n; mask++) {
    let rez = 0;
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) base[i].rezzed || base[i].unrezzable ? (rez = Infinity) : idx.push(i);
    const paid = rez < Infinity && idx.length ? price(idx, Number.isFinite(corpCredits) ? corpCredits : state.corp.credits) : undefined;
    if (paid) rez = paid.pool;
    const affordable = rez < Infinity && rez <= corpCredits;
    if (!affordable && mask) continue;
    const costs = paid && idx.some((i, k) => paid.each[k] !== base[i].rezCost) ? base.map((c, i) => (idx.includes(i) ? paid.each[idx.indexOf(i)] : c.rezCost)) : undefined;
    const target = runTarget(state, base, server, new Set(all.slice(0, n).filter((_, i) => mask & (1 << i)).map(c => c.instanceId)));
    const fits = target.ice.some(c => c.fits !== undefined) ? target.ice.map(c => c.fits ?? 0) : undefined;
    sets.push({ mask, rez, affordable, ...(fits ? { fits } : {}), ...(costs ? { costs } : {}) });
  }
  sets.sort((a, b) => a.rez - b.rez || a.mask - b.mask);
  return sets;
}

/** Every question serverHold's 'runnerTurn' and 'restOfTurn' could ask of `s`: branch and parent keys side by side. */
function compare(s: GameState, out: { questions: number; fitted: number; varied: number; misses: string[] }, label: string) {
  inCorp(s, () => {
    const board = nextTurnBoard(s);
    for (const server of Object.keys(board.corp.servers)) {
      const froms: TurnFrom[] = [nextTurn(board), { rest: true, clicks: Math.max(0, board.runner.clicks), credits: board.runner.credits }];
      for (const from of froms)
        for (const picked of from.rest ? [undefined] : turnEndDerezPicks(board, [server]))
          for (const credits of [board.corp.credits, Infinity]) {
            const q = turnQuestion(board, server, credits, from, picked);
            const want = questionKey({ ...q, sets: parentSets(board, server, credits, from, picked) });
            out.questions++;
            if (questionKey(q) !== want) out.misses.push(`${label} ${server} rest=${from.rest} credits=${credits} picked=${picked}`);
            if (q.sets.some(x => x.fits)) out.fitted++;
            if (new Set(q.sets.map(x => JSON.stringify(x.fits ?? null))).size > 1) out.varied++;
          }
    }
  });
}

const DIR = new URL('./fixtures/human-games/', import.meta.url);
const EVERY = 12;

describe('F146: the hold question is the parent\'s (form A)', () => {
  it('on the recorded human games, every few moves', { timeout: 600_000 }, () => {
    const out = { questions: 0, fitted: 0, varied: 0, misses: [] as string[] };
    for (const f of readdirSync(DIR).filter(x => x.endsWith('.json')).sort()) {
      const r = JSON.parse(readFileSync(new URL(f, DIR), 'utf8'));
      if (!r.moves?.length) continue;
      let s: GameState = r.startsAt === 'state' ? structuredClone(r.state) : createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
      if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
      for (const [k, m] of (r.moves as GameAction[]).entries()) {
        if (k % EVERY === 0 && !s.winner) compare(s, out, `${f} move ${k}`);
        try {
          s = executeAction(s, m);
        } catch {
          break; // a fixture recorded on an older engine stops here (as tests/agendaDiscard.test.ts)
        }
      }
    }
    expect(out.misses).toEqual([]);
    // 16,724 questions at 158a0c6's fixtures, 884 of them with fits (a rig bypass card installed)
    expect(out.questions).toBeGreaterThan(2000);
    expect(out.fitted).toBeGreaterThan(0);
  });

  it('on boards with rig bypass cards, where the fits differ from set to set', { timeout: 120_000 }, () => {
    const out = { questions: 0, fitted: 0, varied: 0, misses: [] as string[] };
    const rigs: [string, Record<string, number>][][] = [
      [['34081', { power: 2 }]],
      [['34015', { power: 3 }]],
      [['34016', {}]],
      [['34081', { power: 1 }], ['34015', { power: 3 }], ['34016', {}]],
    ];
    rigs.forEach((rig, k) => {
      const s = newGame(5 + k);
      s.turnNumber = 7;
      s.corp.credits = 9;
      for (const [code, tokens] of rig) s.runner.rig.programs.push({ ...createCardInstance(s, code), isRezzed: true, tokens });
      // Palisade rezzed (barrier, 2), then unrezzed Tithe (sentry AP, 1), Pharos (barrier, 5), Diviner (code gate AP, 3)
      installIceForTest(s, '30072', 'remote1', true);
      installIceForTest(s, '30073', 'remote1', false);
      installIceForTest(s, '30063', 'remote1', false);
      installIceForTest(s, '30046', 'remote1', false);
      compare(s, out, `rig ${k}`);
    });
    expect(out.misses).toEqual([]);
    // The "has modes" branch: sets carry fits, and on some question they differ by set (the set's ice rezzed)
    expect(out.fitted).toBeGreaterThan(0);
    expect(out.varied).toBeGreaterThan(0);
  });
});
