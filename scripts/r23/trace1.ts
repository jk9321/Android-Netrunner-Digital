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

const name = (st: any, id: string) => { const c = C.findCardAnywhere(st, id); return c ? C.cardDef(c).title : id; };
const alt = [['base', 'srcbase2'], ['new', tree]]; const BB: any = await load('srcbase2');
let n = 0;
while (!g.state.winner) {
  const s = g.state, side = C.actingSide(s), ag = g.agents?.corp ?? null; if (!g.step()) break; n++;
  console.log(n, s.turnNumber, g.last.player, JSON.stringify(g.last).replace(/"(inst-\d+)"/g, (_: any, id: string) => name(s, id)).slice(0, 200));
}
