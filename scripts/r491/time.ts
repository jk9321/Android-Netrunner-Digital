/** R-491: the Runner's decision time, by deck: one JSON line a game with the ms of each of its picks and whole turns. ARGS="runner=umbrella|pool from= n=", SHARD env. Timings are this machine's. */
import { createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HELD = ['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', 'std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const a = Object.fromEntries((process.env.ARGS ?? '').split(' ').filter(Boolean).map(x => x.split('=')));
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const open = STANDARD_POOL_DECKS.filter(d => !HELD.includes(d.id));
const corps = open.filter(d => d.side === 'corp');
const runners = a.runner === 'pool' ? open.filter(d => d.side === 'runner' && d.id !== 'std-umbrella-supremacy') : open.filter(d => d.id === 'std-umbrella-supremacy');
for (let x = k; x < Number(a.n); x += of) {
  const corp = corps[x % corps.length], runner = runners[x % runners.length];
  const mine = createAgent('runner', 'normal');
  const picks: number[] = [];
  const turns: Record<number, number> = {};
  const wrap = { ...mine, chooseAction: (s: any) => { const t = performance.now(); const r = mine.chooseAction(s); const ms = performance.now() - t; picks.push(Math.round(ms)); turns[s.turnNumber] = (turns[s.turnNumber] ?? 0) + ms; return r; } };
  const agent = Object.assign(Object.create(mine as any), wrap);
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(Number(a.from) + x, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as any, { corp: createAgent('corp', 'normal'), runner: agent });
  for (let n = 0; n < 6000 && !g.state.winner && g.step(); n++);
  console.log(JSON.stringify({ x, corp: corp.id, runner: runner.id, picks, turns: Object.values(turns).map(Math.round) }));
}
