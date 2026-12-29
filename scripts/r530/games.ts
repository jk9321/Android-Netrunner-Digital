/**
 * R-530's whole games (R-D's ruling, r-d/r530/ruling-2.md): every deal played by beta (srcnow) on both sides, then with the throwaway rule
 * (rule.ts) on beta's Runner against the same Corp. One JSON line a deal; held-back lists are never named. `per` deals a pairing.
 * A game where the rule never acts must be beta's own, move for move (the control). r521/pair.ts with one tree. Measurement only.
 *   ARGS="from=<seed> per=16" SHARD=0/256; the held-back lists: held=1
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { arg, C, D, hidden, L, P, T } from '../r524/lib';
import { inBand, legal, playedOut, priced, viewOf } from './rule';
const V: any = await import(`${process.cwd()}/srcnow/ai/valueModel.ts`);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from')), per = Number(arg('per') ?? 16), max = Number(arg('max') ?? 1000000), heldOnly = arg('held') === '1';
const back = (d: any) => P.STANDARD_HELD_BACK.includes(d.id), side = (s: string) => (P.STANDARD_POOL_DECKS as any[]).filter(d => d.side === s);
const deals = side('corp').flatMap(corp => side('runner').map(runner => ({ corp, runner }))).filter(d => (back(d.corp) || back(d.runner)) === heldOnly).flatMap(d => Array.from({ length: per }, () => d));
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}
const kind = (id: string) => (id.startsWith('remote') ? 'remote' : id);

/** Beta's Runner with the rule before it. */
function ruled() {
  const a: any = T.now.A.createAgent('runner', 'normal'), st = { asked: 0, band: 0, own: 0, acts: 0, hq: 0, rd: 0, ms: 0 };
  let turn = -1;
  return { side: 'runner', st, chooseOffTurn: (s: any) => a.chooseOffTurn(s), chooseAction(s: any) {
    if (s.activePlayer === 'runner' && s.turnNumber !== turn && !s.activeRun && !s.pendingPrompts.length && !s.priority?.holder && s.runner.clicks > 0) {
      turn = s.turnNumber; st.asked++;
      const t0 = performance.now(), view = viewOf(s, a), best = priced(view, a.runnerContext().memory)[0];
      let run = false;
      if (inBand(best) && legal(s, best.v)) { st.band++; if (playedOut(view, a)) st.own++; else run = true; }
      st.ms += performance.now() - t0;
      if (run) { st.acts++; st[best.v as 'hq' | 'rd']++; return { type: 'INITIATE_RUN', player: 'runner', targetServerId: best.v }; }
    }
    return a.chooseAction(s);
  } };
}
function play(arm: 'base' | 'rule', seed: number, corp: any, runner: any) {
  V.clearBuildTargets();
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, r: any = arm === 'rule' ? ruled() : T.now.A.createAgent('runner', 'normal');
  const g: any = new L.GameRunner(s0, { corp: T.now.A.createAgent('corp', 'normal'), runner: r });
  const moves: string[] = [], o = { runs: {}, unseen: {}, into: {}, steals: {}, pts: {} } as Record<string, Record<string, number>>, ms = { corp: 0, runner: 0 };
  const add = (k: string, at: string, n = 1) => (o[k][at] = (o[k][at] ?? 0) + n);
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state, t0 = performance.now();
    if (!g.step()) break;
    const a = g.state;
    ms[g.last.player as 'corp' | 'runner'] += performance.now() - t0;
    moves.push(JSON.stringify(g.last));
    if (a.activeRun && !b.activeRun) { add('runs', kind(a.activeRun.server)); if (b.corp.servers[a.activeRun.server]?.ice.some(hidden)) add('unseen', kind(a.activeRun.server)); }
    if (a.runsThisTurn.length >= b.runsThisTurn.length) for (let i = 0; i < a.runsThisTurn.length; i++) if (a.runsThisTurn[i].successful && !b.runsThisTurn[i]?.successful) add('into', kind(a.runsThisTurn[i].server));
    if (a.runner.score > b.runner.score) { const at = b.activeRun ? kind(b.activeRun.server) : 'no run'; add('steals', at); add('pts', at, a.runner.score - b.runner.score); }
  }
  const s = g.state;
  return { moves, out: { win: +(s.winner === 'runner'), dead: +/flatline/i.test(s.winReason ?? ''), done: +!!s.winner, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ...o, cms: Math.round(ms.corp), rms: Math.round(ms.runner), ...(r.st ? { st: { ...r.st, ms: Math.round(r.st.ms) } } : {}) } };
}
for (const i of order.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i], seed = from + i, who = heldOnly ? { held: 1 } : { corp: corp.id, runner: runner.id }, res: any = {};
  try { for (const w of i % 2 ? (['rule', 'base'] as const) : (['base', 'rule'] as const)) res[w] = play(w, seed, corp, runner); } catch (e) { console.log(JSON.stringify({ seed, err: String(e).slice(0, 200), ...who })); continue; }
  console.log(JSON.stringify({ seed, ...who, same: +(res.base.moves.join('|') === res.rule.moves.join('|')), base: res.base.out, rule: res.rule.out }));
}
