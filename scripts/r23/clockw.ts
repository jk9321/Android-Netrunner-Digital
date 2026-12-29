/* eslint-disable */
// R-23's clock (as r513/clock.ts): the arms' same-game deals, one tree and one game a process. SIDE=corp|runner|both: that side from TREE, the rest srcor. Prints
// its moves, wall ms, the planner's work count, and how many choices took over 10 s. SEED= TREE=
import { readFileSync } from 'node:fs';
const tree = process.env.TREE!, seed = Number(process.env.SEED), who = (process.env.SIDE ?? 'corp') as 'corp' | 'runner' | 'both';
const load = async (at: string) => { const g = (m: string) => import(`${process.cwd()}/${at}/${m}.ts`) as any; return { C: await g('core/index'), A: await g('ai/index'), D: await g('data/decks'), P: await g('data/testDecks/standardPool'), L: await g('ai/playout'), S: await g('ai/turnPlanner') }; };
const B: any = await load('srcor'), N: any = await load(tree), { C, D, P, L } = B;
const back = (d: any) => P.STANDARD_HELD_BACK.includes(d.id), side = (x: string) => P.STANDARD_POOL_DECKS.filter((d: any) => d.side === x && !back(d));
const { corp, runner } = side('corp').flatMap((corp: any) => side('runner').map((runner: any) => ({ corp, runner }))).flatMap((d: any) => Array.from({ length: 8 }, () => d))[seed % 10000];
const pick = (s: 'corp' | 'runner') => (s === who || who === 'both' ? N : B).A.createAgent(s, 'normal');
const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: pick('corp'), runner: pick('runner') });
let ms = 0, work = 0, n = 0, slow = 0, h = 0; const meter = N.S.decisionWork;
while (!g.state.winner) { const m = meter(), t0 = performance.now(); if (!g.step()) break; const t = performance.now() - t0; for (const c of JSON.stringify(g.last)) h = (h * 31 + c.charCodeAt(0)) | 0; if (who === 'both' || g.last.player === who) { ms += t; work += m(); n++; if (t > 10000) slow++; } }
console.log(JSON.stringify({ tree, seed, who, corp: corp.id, runner: runner.id, n, ms: Math.round(ms), work: Math.round(work), slow, h }));
