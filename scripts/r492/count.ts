/**
 * R-492 count: beta (srcbase/) plays open Standard games; at every Runner prompt on a successful run at a server with ice,
 * both trees' agents (carrying the playing agent's memory) are asked on the board. new=k: every k-th game, and each game
 * with a changed pick, is played again by the fixed tree. One JSON line a game. Measurement only.
 */
import { appendFileSync } from 'node:fs';
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = +arg('from', '49810000'), n = +arg('n', '132'), again = +arg('new', '4'), boards = arg('boards', '');
/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool };
}
const B = await load('srcbase'), F = await load('src');
const open = (B.pool.STANDARD_POOL_DECKS as any[]).filter(d => !/KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name));
const corps = open.filter(d => d.side === 'corp'), runners = open.filter(d => d.side === 'runner');
const copy = (T: any, a: any) => { const c = T.ai.createAgent('runner', 'normal'); for (const k of ['memory', 'planMemory', 'walkLine']) { const v = structuredClone(a[k]); if (k === 'walkLine') Object.assign(c.walkLine, v); else c[k] = v; } return c; };
const start = (T: any, seed: number, corp: any, runner: any) => { const r = T.ai.createAgent('runner', 'normal'); return { r, g: new T.playout.GameRunner({ ...T.core.createInitialGameState(T.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: T.ai.createAgent('corp', 'normal'), runner: r }) }; };
const end = (s: any) => ({ win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber });
for (let i = shard; i < n; i += shards) {
  const corp = corps[i % corps.length], runner = runners[Math.floor(i / corps.length) % runners.length];
  const { g, r } = start(B, from + i, corp, runner);
  const moves: string[] = [], changed: any[] = [];
  let asked = 0, askedRez = 0, off = 0;
  const kinds: Record<string, number> = {};
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const s = g.state, p = B.core.activePrompt(s), run = s.activeRun;
    let pair: any = null;
    if (run && p?.side === 'runner' && (run.isSuccessful || run.breached || run.phase === 'access') && s.corp.servers[run.server]?.ice.length) {
      asked++;
      if (s.corp.servers[run.server].ice.some((c: any) => c.isRezzed)) askedRez++;
      const key = `${p.kind}:${p.source?.cardCode ? B.core.cardDef({ cardCode: p.source.cardCode })?.title : ''}`;
      kinds[key] = (kinds[key] ?? 0) + 1;
      pair = { key, base: JSON.stringify(copy(B, r).chooseAction(structuredClone(s))), fix: JSON.stringify(copy(F, r).chooseAction(structuredClone(s))) };
    }
    if (!g.step()) break;
    const m = JSON.stringify(g.last);
    moves.push(m);
    if (pair) {
      if (pair.base !== m) off++;
      if (pair.base !== pair.fix) {
        changed.push({ t: s.turnNumber, at: moves.length - 1, server: run.server, ...pair });
        if (boards) appendFileSync(boards, JSON.stringify({ seed: from + i, corp: corp.id, runner: runner.id, ...pair, state: s }) + '\n');
      }
    }
  }
  const out: any = { seed: from + i, corp: corp.id, runner: runner.id, asked, askedRez, off, kinds, changed, base: end(g.state) };
  if (changed.length || i % again === 0) {
    const h = start(F, from + i, corp, runner).g;
    let d = -1;
    for (let k = 0; k < 20000 && !h.state.winner; k++) { if (!h.step()) break; if (d < 0 && JSON.stringify(h.last) !== moves[k]) d = k; }
    Object.assign(out, { new: end(h.state), diffAt: d, diffMove: d < 0 ? undefined : moves[d] });
  }
  console.log(JSON.stringify(out));
}
