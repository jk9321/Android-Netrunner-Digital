/**
 * R-464: the checks before part B, on boards replayed from recorded games.
 *   bun scripts/r464/checks.ts <boards.jsonl: seed, turn, at, line.target> <recordings.jsonl> redeal|traps <k/n> <out.jsonl>
 * redeal: the search on a real board and on the same board with every card the Runner can't see dealt again (twice).
 * traps: the target's one facedown card becomes an advanced Urtica Cipher with two more unseen in R&D; the turn is played.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { cardDef, createInitialGameState, executeAction, type GameState } from '../../src/core';
import { ALL_CARDS } from '../../src/core/cards';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withPricing } from '../../src/ai/pricing';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { HIDDEN_DRAW_SAMPLE } from '../../src/ai/turnPlanner';
import { deck, lineKey, search, stepWithSteals, watchedRunner } from './steal';

/* eslint-disable @typescript-eslint/no-explicit-any */
const [boards, recordings, what, sh, out] = process.argv.slice(2);
const [k0, of] = sh.split('/').map(Number);
const read = (f: string) => readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const recs = new Map(read(recordings).map(r => [r.config.seed, r]));
const put = (row: unknown) => appendFileSync(out, JSON.stringify(row) + '\n');
const URTICA = ALL_CARDS.find(c => c.title === 'Urtica Cipher')!.code;

read(boards).forEach((e, i) => {
  if (i % of !== k0) return;
  const g = recs.get(e.seed);
  let s: any = { ...createInitialGameState(deckGameSetup(g.config.seed, deck(g.config.corp), deck(g.config.runner))), stops: g.startStops };
  try { for (let k = 0; k < e.at; k++) s = executeAction(s, g.moves[k]); } catch { put({ seed: e.seed, turn: e.turn, stale: true }); return; }
  if (what === 'redeal') {
    const say = (q: GameState) => { const r = search(q, new Set()); return r.line ? `${lineKey(q, r.line)} @ ${r.pts!.toFixed(3)}` : 'none'; };
    const real = say(s);
    if (real === 'none') return;
    const deal = (n: number): GameState => {
      const q: any = structuredClone(withPricing({ decisionSeed: 77_000 + n }, () => guessRunnerView(s, HIDDEN_DRAW_SAMPLE)));
      return { ...q, rng: s.rng, stops: s.stops };
    };
    const hidden = (q: GameState) => [...q.corp.hq, ...q.corp.rd, ...Object.values(q.corp.servers).flatMap(v => [...v.ice, ...v.root]).filter(c => !c.isRezzed)].map(c => c.cardCode);
    const was = hidden(s);
    put({ seed: e.seed, turn: s.turnNumber, real, redealt: [1, 2].map(n => { const d = deal(n); const now = hidden(d); return { line: say(d), moved: now.filter((c, j) => c !== was[j]).length, of: was.length }; }) });
    return;
  }
  const root = s.corp.servers[e.line.target]?.root ?? [];
  if (root.length !== 1 || root[0].isRezzed || root[0].runnerKnows) return;
  const c: any = {};
  for (const [name, adv, grip] of [['2 counters, grip 2', 2, 2], ['1 counter', 1, 99], ['2 counters', 2, 99]] as const) {
    const t: any = structuredClone(s);
    const spare = t.corp.rd.filter((x: any) => !['agenda', 'ice'].includes(cardDef(x).type_code));
    if (spare.length < 3) return;
    const card = t.corp.servers[e.line.target].root[0];
    spare[0].cardCode = card.cardCode; spare[1].cardCode = URTICA; spare[2].cardCode = URTICA;
    card.cardCode = URTICA; card.advancementCounters = adv;
    t.runner.grip = t.runner.grip.slice(0, grip);
    const w = watchedRunner();
    const game = new GameRunner(t, { corp: createAgent('corp', 'normal'), runner: w.agent });
    const { row } = stepWithSteals(game, w, -1);
    const all = search(t, new Set());
    c[name] = { text: row?.text, today: row?.ran === e.line.target, plays: row?.to === e.line.target ? row!.did : (row?.to ? 'another server' : 'no'), died: !!row?.died, lost: row?.did === 'ran' ? t.runner.grip.length - game.state.runner.grip.length : null, open: all.line?.target === e.line.target, refusedByTrap: all.refusedByTrap };
  }
  put({ seed: e.seed, turn: s.turnNumber, grip: s.runner.grip.length, c });
});
console.log('done');
