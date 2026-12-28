/**
 * Pair: today's beta (srcbase/, its own engine and AI) and this tree on the same fresh deals of the Standard pool, `per`
 * deals a pairing (15 Corps x 15 Runners), shuffled over the machines. One JSON line a deal: both arms' results and the first
 * move that differs. Measurement only.
 *   ARGS="from=50000000 per=40 only=std-umbrella-supremacy" SHARD=0/256 bun scripts/r498/pair.ts
 *   only=<Runner id>: that Runner alone against the open Corps; has=<title|title>: the lists with one of these cards; else every list; not=<id>: without that one
 */
import type { GameState } from '../../src/core';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '49960000'));
const per = Number(arg('per', '8'));
const max = Number(arg('max', '1000000'));

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool, inRun] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/runner/inRun'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool, inRun };
}
const trees: Record<string, any> = { base: await load('srcbase'), new: await load('src') };
const pool = trees.new.pool.STANDARD_POOL_DECKS as any[];
const corps = pool.filter(d => d.side === 'corp');
const runners = pool.filter(d => d.side === 'runner');
// Lists held back from all reading: their games count in the totals only, with no deck name
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', ...corps.filter(d => /A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name)).map(d => d.id)]);
if (shard === 0) console.error(JSON.stringify({ corps: corps.length, runners: runners.length, held: [...HELD] }));

const only = arg('only', '');
const has = arg('has', '').split('|').filter(Boolean).map(t => t.replace(/_/g, ' '));
const lists = runners.filter(r => (only ? r.id === only : !has.length || has.some(t => r.cards[t])) && r.id !== arg('not', ''));
if (shard === 0) console.error(JSON.stringify({ lists: lists.length, open: lists.filter(r => !HELD.has(r.id)).length }));
const deals = corps.filter(c => !only || !HELD.has(c.id)).flatMap(corp => lists.flatMap(runner => Array.from({ length: per }, () => ({ corp, runner }))));
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}

// corpOnly=1: the Runner and the engine are srcbase/ in both arms, the Corp srcbase/ or src/
const corpOnly = !!arg('corpOnly', '');
function play(Arm: any, seed: number, corp: any, runner: any) {
  const T = corpOnly ? trees.base : Arm;
  const t0 = performance.now();
  const s0 = { ...T.core.createInitialGameState(T.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g = new T.playout.GameRunner(s0, { corp: Arm.ai.createAgent('corp', 'normal'), runner: T.ai.createAgent('runner', 'normal') });
  const moves: string[] = [], turns: number[] = [];
  let asks = 0, rms = 0, over10 = 0, most = 0;
  let runs = 0, stolen = 0, puts = 0, down = 0, broke = 0, fetchU = 0, fetches = 0;
  const stats = T.inRun.inRunStats;
  const KEPT = ['26090', '26085'];
  const keptDown = (st: any) => [...st.runner.rig.programs, ...st.runner.rig.hardware].filter(c => KEPT.includes(c.cardCode)).length;
  // A line a Runner turn: hand, credits, kept cards on the table at its end, its kept cards installed and used, its draws
  const tr: any[] = []; let cur = { put: 0, usedRun: 0, usedTurn: 0, draws: 0 };
  Object.assign(stats, { on: true, installs: 0, held: 0, heldMissed: 0 });
  const title = (st: any, id: string) => { const c = T.core.findCardAnywhere(st, id); return c ? T.core.cardDef(c).title : ''; };
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state as GameState;
    const ts = performance.now();
    if (!g.step()) break;
    const took = performance.now() - ts;
    const a = g.state as GameState;
    const last = g.last as any;
    if (last.player === 'runner') { asks++; rms += took; if (took > 10000) over10++; if (took > most) most = took; }
    moves.push(JSON.stringify(last)); turns.push(b.turnNumber);
    if (a.activeRun && !b.activeRun) runs++;
    const code = last.cardInstanceId ? T.core.findCardAnywhere(b, last.cardInstanceId)?.cardCode : undefined;
    if (last.player === 'runner' && last.type === 'INSTALL_CARD' && KEPT.includes(code)) cur.put++;
    if (last.player === 'runner' && last.type === 'USE_ABILITY' && KEPT.includes(code)) { if (b.activeRun) cur.usedRun++; else cur.usedTurn++; }
    if (last.player === 'runner' && last.type === 'DRAW_CARD') cur.draws++;
    if (b.activePlayer === 'runner' && (a.activePlayer !== 'runner' || a.winner)) { tr.push({ t: b.turnNumber, hand: a.runner.grip.length, cr: a.runner.credits, kept: keptDown(a), ...cur }); cur = { put: 0, usedRun: 0, usedTurn: 0, draws: 0 }; }
    if (last.type === 'USE_ABILITY' && last.player === 'runner' && b.activeRun && ['34020', '26090', '26085'].includes(last.cardInstanceId === b.runner.identity.instanceId ? b.runner.identity.cardCode : T.core.findCardAnywhere(b, last.cardInstanceId)?.cardCode)) puts++;
    // A search answered: a program taken out of the stack
    if (last.type === 'RESOLVE_PROMPT' && last.player === 'runner' && last.choice.kind === 'effect_cards') for (const id of last.choice.cardInstanceIds) if (b.runner.stack.some(c => c.instanceId === id) && T.core.cardDef(T.core.findCardAnywhere(b, id)).type_code === 'program') { fetches++; if (title(b, id) === 'Umbrella') fetchU++; }
    if (last.type === 'BREAK_SUBROUTINE' && title(b, last.breakerInstanceId) === 'Umbrella') broke = 1;
    if (!down && a.runner.rig.programs.some(c => title(a, c.instanceId) === 'Umbrella')) down = 1;
    stolen += Math.max(0, a.runner.scoreArea.length - b.runner.scoreArea.length);
  }
  const s = g.state as GameState;
  const by = /flatline/i.test(s.winReason ?? '') ? s.log.slice(-40).map((l: any) => l.message as string).filter(m => /damage|flatline|scored|plays|played|uses|used|accessed|access|steal|stole/i.test(m)).slice(-9).map(m => m.slice(0, 110)) : undefined;
  return { moves, turns, out: { tr, ...(by ? { by, onTurnOf: s.activePlayer } : {}), win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ms: Math.round(performance.now() - t0), asks, rms: Math.round(rms), over10, most: Math.round(most), runs, stolen, puts, down, broke, fetches, fetchU, tries: stats.installs, held: stats.held, missed: stats.heldMissed } };
}

const want = new Set(arg('seeds', '').split(',').filter(Boolean).map(Number)), some = Number(arg('some', '0'));
const picked = want.size || some ? [...order.filter(i => want.has(from + i)), ...order.filter(i => !want.has(from + i)).slice(0, some)] : order;
// arms=4: beta, then src/ with the two builds off, with the trojans of the hand only, whole; one line a deal
const flag = (noHand: boolean, noGrip: boolean) => { (globalThis as any).noHand = noHand; (globalThis as any).noGrip = noGrip; };
if (arg('arms', '')) {
  for (const i of picked.filter((_, k) => k % shards === shard).slice(0, max)) {
    const { corp, runner } = deals[i];
    const one: [string, () => any][] = [['base', () => play(trees.base, from + i, corp, runner)], ['r508', () => { flag(true, true); return play(trees.new, from + i, corp, runner); }], ['r503', () => { flag(false, true); return play(trees.new, from + i, corp, runner); }], ['new', () => { flag(false, false); return play(trees.new, from + i, corp, runner); }]];
    const got: any = {};
    // The order turns with the deal, so a warm-up falls on every arm
    for (let k = 0; k < 4; k++) { const [n, f] = one[(i + k) % 4]; got[n] = f(); flag(false, false); }
    console.log(JSON.stringify({ seed: from + i, corp: corp.id, runner: runner.id, ...Object.fromEntries(one.map(([n]) => [n, { ...got[n].out, same: JSON.stringify(got[n].moves) === JSON.stringify(got.base.moves), moves: got[n].moves.map((m: string) => JSON.parse(m)) }])) }));
  }
  process.exit(0);
}
for (const i of picked.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i];
  // The arms take turns going first, so a warm-up falls on both
  const first = i % 2 ? play(trees.new, from + i, corp, runner) : undefined;
  const base = play(trees.base, from + i, corp, runner);
  const now = first ?? play(trees.new, from + i, corp, runner);
  let d = 0;
  while (d < base.moves.length && base.moves[d] === now.moves[d]) d++;
  const same = d === base.moves.length && d === now.moves.length;
  const held = HELD.has(corp.id) || HELD.has(runner.id);
  console.log(JSON.stringify({ seed: from + i, same, base: { ...base.out, ...(arg('moves', '') && !held ? { moves: base.moves.map(m => JSON.parse(m)) } : {}) }, new: { ...now.out, ...(arg('moves', '') && !held ? { moves: now.moves.map(m => JSON.parse(m)) } : {}) }, ...(held ? { held } : { corp: corp.id, runner: runner.id, ...(same ? {} : { at: { t: base.turns[d], base: base.moves[d], new: now.moves[d] } }) }) }));
}
