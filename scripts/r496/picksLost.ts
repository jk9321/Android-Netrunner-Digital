/**
 * R-500 check 4: srcbase/ (R-496) plays open Standard games, both sides; at every ask of an agent the new tree's agent, carrying
 * the playing agent's memory, is asked on the same board. One JSON line a game (asks, changed picks, time, purges on the boards
 * where Botulus sits on ice), one line a changed pick with its board, at most 4 a side a game. Measurement only.
 *   ARGS="from=50020000 per=8"  per deals a Corp for each open list with Botulus; rest=1: one deal a pairing for the others
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50020000')), per = Number(arg('per', '8')), rest = !!arg('rest', ''), max = Number(arg('max', '1000000'));
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool };
}
const B = await load('srcbase'), F = await load('src');
const open = (B.pool.STANDARD_POOL_DECKS as any[]).filter(d => !/KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name));
// KhusYUM is held back: its games are counted, never named or shown (hidden below)
const [ids, nrdb, nsg, startup] = await Promise.all(['identityDecks', 'nrdb', 'nsgSamples', 'startupPool'].map(m => import(`../../srcbase/data/testDecks/${m}`)));
const all = [ids, nrdb, nsg, startup].flatMap(m => Object.values(m).filter(Array.isArray).flat()) as any[];
const trashers = [...new Map(all.filter(d => d?.side === 'corp' && d.cards && (d.cards.Retribution || d.cards['Trust Operation'])).map(d => [d.id, d])).values()];
const held = (B.pool.STANDARD_POOL_DECKS as any[]).find(d => /KhusYUM/i.test(d.name));
const corps = [...open.filter(d => d.side === 'corp'), ...trashers];
const runners = [...open.filter(d => d.side === 'runner' && (d.cards.Botulus || /umbrella/i.test(d.id))), held];
const deals = Array.from({ length: per }).flatMap(() => runners.flatMap(runner => corps.map(corp => ({ corp, runner }))));
const copy = (side: string, a: any) => {
  const c = F.ai.createAgent(side, 'normal');
  for (const k of Object.keys(a)) {
    if (typeof a[k] === 'function') continue;
    try {
      const v = structuredClone(a[k]), d = Object.getOwnPropertyDescriptor(c, k), pr = c[k] && typeof c[k] === 'object' ? Object.getPrototypeOf(c[k]) : null;
      const plain = !pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr);
      if (d?.writable && plain) c[k] = v; else Object.assign(c[k], v);
    } catch { /* a field that can't be copied keeps the fresh agent's own */ }
  }
  return c;
};
for (let i = shard, done = 0; i < deals.length && done < max; i += shards, done++) {
  const { corp, runner } = deals[i], seed = from + i;
  const a: any = { corp: B.ai.createAgent('corp', 'normal'), runner: B.ai.createAgent('runner', 'normal') };
  const hide = runner === held;
  const row: any = { game: 1, seed: hide ? 0 : seed, corp: hide ? '' : corp.id, trasher: +trashers.includes(corp), runner: hide ? 'held' : runner.id, asks: { corp: 0, runner: 0 }, changed: { corp: 0, runner: 0 }, ms: { base: 0, new: 0 }, purge: { boards: 0, base: 0, new: 0 }, turns: 0 };
  let k = 0;
  const watch = (side: 'corp' | 'runner') => new Proxy(a[side], { get: (t: any, f: string) => (!['chooseAction', 'chooseRez', 'chooseOffTurn'].includes(f) || !t[f] ? (typeof t[f] === 'function' ? t[f].bind(t) : t[f]) : (s: any, ...more: any[]) => {
    const n = copy(side, t), mem = side === 'runner' ? { memory: [...t.memory], planMemory: structuredClone(t.planMemory) } : undefined;
    const ask = (x: any) => { const t0 = performance.now(); const m = x[f](s, ...more); return { m, ms: performance.now() - t0 }; };
    let was, now; if (k++ % 2) { now = ask(n); was = ask(t); } else { was = ask(t); now = ask(n); }
    row.asks[side]++; row.ms.base += was.ms; row.ms.new += now.ms;
    const hosted = s.runner.rig.programs.some((c: any) => c.cardCode === '30004' && c.hostedOnId);
    if (hosted && side === 'corp' && f === 'chooseAction' && s.corp.clicks >= 3 && B.core.getLegalActions(s, 'corp').some((q: any) => q.type === 'PURGE_VIRUS')) { row.purge.boards++; row.purge.base += +(was.m.type === 'PURGE_VIRUS'); row.purge.new += +(now.m.type === 'PURGE_VIRUS'); }
    if (JSON.stringify(was.m) !== JSON.stringify(now.m) && ++row.changed[side] <= (side === 'corp' ? 40 : 8) && !hide) console.log(JSON.stringify({ pick: 1, f, seed, corp: corp.id, runner: runner.id, side, t: s.turnNumber, was: was.m, now: now.m, hosted, mem, state: s }));
    return was.m;
  }) });
  const g = new B.playout.GameRunner({ ...B.core.createInitialGameState(B.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: watch('corp'), runner: watch('runner') });
  for (let m = 0; m < 20000 && !g.state.winner && g.step(); m++);
  const s = g.state;
  row.turns = s.turnNumber; row.win = s.winner === 'runner' ? 1 : 0; row.ms = { base: Math.round(row.ms.base), new: Math.round(row.ms.new) };
  console.log(JSON.stringify(row));
}
