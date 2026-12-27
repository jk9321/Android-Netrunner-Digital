/**
 * R-496 pair: today's beta (srcbase/, its own engine and AI) and this tree on the same fresh deals of the Standard pool, `per`
 * deals a pairing (15 Corps x 15 Runners), shuffled over the machines. One JSON line a deal: both arms' results and the first
 * move that differs. Measurement only.
 *   ARGS="from=49960000 per=8" SHARD=0/256 bun scripts/r496/pair.ts
 *   corpOnly=1: the open lists with Botulus v the open Corps; the Runner and the engine are srcold/ (R-496 alone) in both arms, the Corp srcold/ or src/
 *   only=<Runner id>: that Runner alone against the open Corps; rest=1: one deal for each list without a trojan; else the lists with one
 */
import type { GameState } from '../../src/core';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '49960000'));
const per = Number(arg('per', '8'));
const max = Number(arg('max', '1000000'));

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool };
}
const corpOnly = !!arg('corpOnly', '');
const trees: Record<string, any> = { base: await load(corpOnly ? 'srcold' : 'srcbase'), new: await load('src') };
const pool = trees.new.pool.STANDARD_POOL_DECKS as any[];
const corps = pool.filter(d => d.side === 'corp');
const runners = pool.filter(d => d.side === 'runner');
// Lists held back from all reading: their games count in the totals only, with no deck name
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', ...corps.filter(d => /A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name)).map(d => d.id)]);
if (shard === 0) console.error(JSON.stringify({ corps: corps.length, runners: runners.length, held: [...HELD] }));

const only = arg('only', '');
/** A list with a trojan (a program installed on ice): the only Runner lists the change can move. */
const trojans = new Set<string>(trees.new.core.scriptedCardCodes().filter((c: string) => trees.new.core.getCardScript(c)?.installsOnIce).map((c: string) => trees.new.core.cardDef({ cardCode: c }).title));
const holds = (d: any) => Object.keys(d.cards).some(t => trojans.has(t));
const lists = runners.filter(r => (corpOnly ? !HELD.has(r.id) && !!r.cards.Botulus : only ? r.id === only : arg('rest', '') ? !holds(r) : holds(r)));
if (shard === 0) console.error(JSON.stringify({ lists: lists.length, open: lists.filter(r => !HELD.has(r.id)).length }));
const deals = arg('rest', '')
  ? lists.map((runner, i) => ({ corp: corps[i % corps.length], runner }))
  : corps.filter(c => (!only && !corpOnly) || !HELD.has(c.id)).flatMap(corp => lists.flatMap(runner => Array.from({ length: per }, () => ({ corp, runner }))));
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}

function play(C: any, seed: number, corp: any, runner: any) {
  const t0 = performance.now(), T = corpOnly ? trees.base : C;
  const s0 = { ...T.core.createInitialGameState(T.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g = new T.playout.GameRunner(s0, { corp: C.ai.createAgent('corp', 'normal'), runner: T.ai.createAgent('runner', 'normal') });
  const moves: string[] = [], turns: number[] = [];
  let runs = 0, stolen = 0, swaps = 0, down = 0, broke = 0, purges = 0, botulus = 0, empty = 0;
  const title = (st: any, id: string) => { const c = T.core.findCardAnywhere(st, id); return c ? T.core.cardDef(c).title : ''; };
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state as GameState;
    if (!g.step()) break;
    const a = g.state as GameState;
    const last = g.last as any;
    moves.push(JSON.stringify(last)); turns.push(b.turnNumber);
    if (a.activeRun && !b.activeRun) runs++;
    if (last.type === 'INSTALL_CARD' && last.player === 'runner' && last.hostInstanceId && last.trashFirst?.length) swaps++;
    if (last.type === 'PURGE_VIRUS') purges++;
    if (last.type === 'INSTALL_CARD' && last.hostInstanceId && title(b, last.cardInstanceId) === 'Botulus') { botulus++; if (Object.values(b.corp.servers).some(v => v.isRemote && !v.root.length && v.ice.some(c => c.instanceId === last.hostInstanceId))) empty++; }
    if (last.type === 'BREAK_SUBROUTINE' && title(b, last.breakerInstanceId) === 'Umbrella') broke = 1;
    if (!down && a.runner.rig.programs.some(c => title(a, c.instanceId) === 'Umbrella')) down = 1;
    stolen += Math.max(0, a.runner.scoreArea.length - b.runner.scoreArea.length);
  }
  const s = g.state as GameState;
  return { moves, turns, out: { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ms: Math.round(performance.now() - t0), runs, stolen, swaps, down, broke, purges, botulus, empty } };
}

for (const i of order.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i];
  // The arms take turns going first, so a warm-up falls on both
  const first = i % 2 ? play(trees.new, from + i, corp, runner) : undefined;
  const base = play(trees.base, from + i, corp, runner);
  const now = first ?? play(trees.new, from + i, corp, runner);
  let d = 0;
  while (d < base.moves.length && base.moves[d] === now.moves[d]) d++;
  const same = d === base.moves.length && d === now.moves.length;
  const held = HELD.has(corp.id) || HELD.has(runner.id);
  console.log(JSON.stringify({ seed: from + i, same, base: base.out, new: now.out, ...(held ? { held } : { corp: corp.id, runner: runner.id, ...(same ? {} : { at: { t: base.turns[d], base: base.moves[d], new: now.moves[d] } }) }) }));
}
