/* R-401 step 0 count (count-only branch ai-rd-r401-count, never merges): the three "cost to get through" owners on the g3
   deals (beta Runner v beta Corp). At each Runner turn start, for every server with rezzed ice: per rezzed ice icePrice
   (credits, value, block, way), iceCreditNeed, and the hold walk's per-ice need (serverHold runnerTurn, corpCredits 0, the
   server with that ice alone, less the server with none); per server the sums, the full walk's need and verdicts, and the
   cold time of each owner on that board. Per game the probe's calls/time/sampled callers by deciding side.
   One JSON line a game. Args: SHARD=<k>/<n> OUT_DIR=...; or <dealIndex> <out.jsonl>. */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner, type Agent } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { icePrice, iceCreditNeed, tankPrice, physarumCost, clickBreaks, runBudget, runBypasses } from '../../src/ai/runs';
import { serverHold, runnerBudget } from '../../src/ai/corp/hold';
type Row = { calls: number; ms: number; depth: number; callers: Record<string, number> };
const G = globalThis as { R401?: { off?: boolean; side: string; rows: Record<string, Row> } };
const fin = (x: number) => (Number.isFinite(x) && x < 1e6 ? Math.round(x * 100) / 100 : 'B');
const withIce = (s: GameState, id: string, ice: CardInstance[]): GameState => ({ ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [id]: { ...s.corp.servers[id], ice } } } });
const walkNeed = (s: GameState, id: string) => serverHold({ ...s }, id, { when: 'runnerTurn', corpCredits: 0 });
function ms<T>(f: () => T): [T, number] { const t = performance.now(); const v = f(); return [v, performance.now() - t]; }
function board(s: GameState) {
  const out: unknown[] = [];
  for (const sv of Object.values(s.corp.servers)) {
    const rezzed = sv.ice.filter(c => c.isRezzed);
    if (!rezzed.length) continue;
    const ices = rezzed.map(ice => {
      const ip = icePrice({ ...s }, ice);
      const icn = iceCreditNeed({ ...s }, ice);
      const tank = tankPrice(s, ice);
      const phys = physarumCost(s, ice);
      const byp = runBypasses(s, sv.id).ids.has(ice.instanceId);
      const w0 = walkNeed(withIce(s, sv.id, []), sv.id).need;
      const w1 = walkNeed(withIce(s, sv.id, [ice]), sv.id).need;
      const ipT = ip.credits + ip.value;
      const way = ip.credits >= 1e6 ? 'block' : phys !== undefined && ip.credits === phys && ip.value === 0 ? 'bypass' : tank.credits < 1e6 && Math.abs(tank.credits + tank.value - ipT) < 1e-9 && ip.credits === 0 ? 'tank' : 'break';
      return {
        code: ice.cardCode, subs: getCardDefinition(ice.cardCode).keywords ?? '',
        ip: [fin(ip.credits), fin(ip.value), ip.damage ?? 0, ip.noDamage ? fin(ip.noDamage.credits) : null], way,
        icn: fin(icn), w: fin(w1 - w0), w1: fin(w1), w0: fin(w0),
        bio: clickBreaks(s, ice), tankable: tank.credits < 1e6, bypass: phys !== undefined || byp,
      };
    });
    const [full, tW] = ms(() => walkNeed(s, sv.id));
    const [sumIp, tIp] = ms(() => rezzed.reduce((n, c) => n + icePrice({ ...s }, c).credits, 0));
    const [sumIcn, tIcn] = ms(() => rezzed.reduce((n, c) => n + iceCreditNeed({ ...s }, c), 0));
    out.push({
      sv: sv.id, remote: sv.isRemote, nIce: sv.ice.length, nRez: rezzed.length, ices,
      sumIp: fin(sumIp), sumIcn: fin(sumIcn), walk: fin(full.need), holds: full.holds, entries: full.entries,
      wBudget: fin(full.budget), rBudget: fin(runBudget(s, sv.id)), nBudget: fin(runnerBudget(s)), credits: s.runner.credits, clicks: s.runner.clicks,
      t: [Math.round(tW * 1000) / 1000, Math.round(tIp * 1000) / 1000, Math.round(tIcn * 1000) / 1000],
    });
  }
  return out;
}
function wrap(a: Agent): Agent {
  return new Proxy(a, { get(t, k, r) { const v = Reflect.get(t, k, r); return typeof v === 'function' ? (...args: unknown[]) => { const P = G.R401!; const prev = P.side; P.side = a.side; const d = (P.rows[`${a.side}:decide`] ??= { calls: 0, ms: 0, depth: 0, callers: {} }); d.calls++; const t0 = performance.now(); try { return v.apply(t, args); } finally { d.ms += performance.now() - t0; P.side = prev; } } : v; } });
}
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  G.R401 = { side: 'none', rows: {} };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: wrap(createAgent('corp', 'normal')), runner: wrap(createAgent('runner', 'normal')) });
  const turns: unknown[] = [];
  let last = -1;
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= 40 && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    if (b.activePlayer === 'runner' && last !== b.turnNumber && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0) {
      last = b.turnNumber;
      G.R401!.off = true;
      try { const sv = board(structuredClone(b)); if (sv.length) turns.push({ turn: b.turnNumber, sv }); } catch (e) { turns.push({ turn: b.turnNumber, err: String(e).slice(0, 200) }); }
      G.R401!.off = false;
    }
    if (!gr.step()) break;
  }
  const probe = Object.fromEntries(Object.entries(G.R401!.rows).map(([k, r]) => [k, { calls: r.calls, ms: Math.round(r.ms), callers: r.callers }]));
  appendFileSync(OUT, JSON.stringify({ corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turnsPlayed: gr.state.turnNumber, turns, probe }) + '\n');
}
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: [typeof corpDecks[number], typeof runnerDecks[number], number][] = [];
let pairing = 0;
for (const c of corpDecks) for (const r of runnerDecks) { pairing++; for (let g = 0; g < 3; g++) deals.push([c, r, 1000 + (pairing - 1) * 10 + g + 1]); }
const args = process.argv.slice(2).filter(x => x !== '--');
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(d[0], d[1], d[2], outFile); } });
} else { const d = deals[Number(args[0])]; game(d[0], d[1], d[2], args[1]); }
