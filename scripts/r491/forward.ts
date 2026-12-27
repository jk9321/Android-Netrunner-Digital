/**
 * R-491 step 3: a missed line played to the end of the game against the Runner's own turn, on deals of the hidden cards
 * from the Runner's view (real=1: the real cards, other dice). Both AIs play on. One JSON line a game.
 *   ARGS="kind=I n=20"  jobs in scripts/r491/jobs.json: { id, seed, corp, i, moves, kind, allow, server }
 * kind V: Urban Art Vernissage is installed first instead.
 */
import { readFileSync } from 'node:fs';
import { activePrompt, executeAction, getLegalActions, isLegalAction, type GameState } from '../../src/core';
import { createRng, shuffleInPlace } from '../../src/core/rng';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { adapt, fresh, guess, redo, start, T, type Step } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const agents = () => ({ corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const finish = (s: GameState): any => { const g = new GameRunner(s, agents()); for (let n = 0; n < 6000 && !g.state.winner && g.step(); n++); return { win: g.state.winner, why: g.state.winReason, rp: g.state.runner.score, cp: g.state.corp.score, turns: g.state.turnNumber }; };

/** The line made on this deal: its set-up, the credits, then the run with its installs at the first ice where they are legal. */
function force(s0: GameState, f: { prep: Step[]; credits: number; id: string }, allow: string): { s: GameState; done: string; stole: number } {
  let s = s0;
  for (const x of f.prep) { const n = redo(s, x, [f.id]); if (!n) return { s, done: 'set-up not possible', stole: 0 }; s = n; }
  fresh(600);
  let run: ReturnType<typeof adapt>;
  try { run = s.runner.clicks > f.credits ? adapt({ ...s, runner: { ...s.runner, clicks: s.runner.clicks - f.credits, credits: s.runner.credits + f.credits } }, [f.id], allow) : null; } catch { return { s, done: 'budget', stole: 0 }; }
  for (let k = 0; k < f.credits; k++) { const a = getLegalActions(s, 'runner').find(x => x.type === 'GAIN_CREDIT'); if (a) s = executeAction(s, a); }
  const over = run?.how.startsWith('OVERCLOCK') ? s.runner.grip.find(c => T(s, c.instanceId) === 'Overclock') : undefined;
  const legal = getLegalActions(s, 'runner') as any[];
  const go = over ? legal.find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === over.instanceId) : legal.find(a => a.type === 'INITIATE_RUN' && a.targetServerId === f.id);
  if (!go) return { s, done: 'no run', stole: 0 };
  const g = new GameRunner(executeAction(s, go), agents());
  const left = [...(run?.steps ?? [])];
  const had = s.runner.score;
  let began = false;
  for (let n = 0; n < 400 && !g.state.winner; n++) {
    const b = g.state;
    if (b.activeRun) began = true; else if (began && !activePrompt(b)) break;
    const p = activePrompt(b) as any;
    if (p?.side === 'runner' && !began) {
      const a = (getLegalActions(b, 'runner') as any[]).find(x => x.type === 'RESOLVE_PROMPT' && x.choice.optionId === f.id);
      if (a) { g.apply(a); continue; }
    }
    const x = !p && b.activeRun?.encounter ? left[0] : undefined;
    const mine = (o: GameState) => (getLegalActions(o, 'runner') as any[]).filter(y => y.type === 'RESOLVE_PROMPT');
    // An install lent by the search is the identity's ability in the game: once a turn, during a run
    const use = x && (x.a.type === 'INSTALL_CARD' ? (getLegalActions(b, 'runner') as any[]).find(y => y.type === 'USE_ABILITY' && y.cardInstanceId === b.runner.identity.instanceId) : isLegalAction(b, x.a) ? x.a : undefined);
    if (x && use) {
      left.shift();
      g.apply(use);
      if (x.a.type === 'INSTALL_CARD') {
        const card = mine(g.state).find(o => o.choice.cardInstanceIds?.[0] === x.a.cardInstanceId && JSON.stringify(o.choice.trashFirst ?? []) === JSON.stringify(x.a.trashFirst ?? [])) ?? mine(g.state).find(o => o.choice.cardInstanceIds?.[0] === x.a.cardInstanceId);
        if (card) g.apply(card);
        const host = mine(g.state).find(o => x.a.hostInstanceId && o.choice.optionId === x.a.hostInstanceId);
        if (host) g.apply(host);
      }
      for (let q = 0; q < 12; q++) {
        const pr = activePrompt(g.state) as any;
        if (!pr || pr.side !== 'runner') break;
        const want = mine(g.state).find(o => o.choice.cardInstanceIds?.length === 1 && x.label.includes(T(g.state, o.choice.cardInstanceIds[0])) && (!o.choice.trashFirst?.length || x.label.includes('(trash')));
        const host = mine(g.state).find(o => typeof o.choice.optionId === 'string' && x.label.includes(`@${o.choice.optionId.slice(-4)}`));
        if (want ?? host) g.apply(want ?? host); else if (!g.step()) break;
      }
      continue;
    }
    if (!g.step()) break;
  }
  return { s: g.state, done: run ? (left.length ? 'run, install not made' : 'run') : 'run, no line on this deal', stole: g.state.runner.score - had };
}

const args = Object.fromEntries((process.env.ARGS ?? '').split(' ').filter(Boolean).map(x => x.split('=')));
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = Number(args.n ?? 20);
const jobs = JSON.parse(readFileSync(new URL('./jobs.json', import.meta.url), 'utf8')) as any[];
const tasks = jobs.flatMap(j => Array.from({ length: j.kind === 'base' ? Math.ceil(N / 2) : N }, (_, n) => ({ j, n }))).filter(({ j }) => !args.kind || j.kind === args.kind);
tasks.filter((_, x) => x % of === k).forEach(({ j, n }) => {
  let s: any = start(j);
  for (const m of j.moves) s = executeAction(s, m);
  const f = j.kind === 'V' || !j.prep ? null : { prep: j.prep as Step[], credits: j.credits as number, id: j.server as string };
  if (j.kind !== 'V' && !f) { console.log(JSON.stringify({ id: j.id, kind: j.kind, n, bad: 'line not found again' })); return; }
  const base: GameState = structuredClone(args.real ? s : guess(s, 100 + n));
  const rng = createRng((Math.imul(j.seed, 31) + 7919 * n + j.i) >>> 0);
  const deal: GameState = { ...base, rng, runner: { ...base.runner, stack: shuffleInPlace(rng, [...base.runner.stack]) } };
  const own = finish(deal);
  let sForced: { s: GameState; done: string; stole: number };
  if (j.kind === 'V') {
    const c = deal.runner.grip.find(x => T(deal, x.instanceId) === 'Urban Art Vernissage');
    const a = c && getLegalActions(deal, 'runner').find((x: any) => x.type === 'INSTALL_CARD' && x.cardInstanceId === c.instanceId);
    sForced = a ? { s: executeAction(deal, a), done: 'installed', stole: 0 } : { s: deal, done: 'not legal', stole: 0 };
  } else sForced = force(deal, f!, j.allow);
  console.log(JSON.stringify({ id: j.id, seed: j.seed, corp: j.corp, kind: j.kind, n, own, made: finish(sForced.s), done: sForced.done, stole: sForced.stole }));
});
