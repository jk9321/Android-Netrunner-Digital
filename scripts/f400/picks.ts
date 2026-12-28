/**
 * F400 row 4: src (beta 95c0e94a) v srcfix (one more HQ access on the Runner's next turn charged once). src plays the open
 * Standard lists with Docklands Pass or Manuel Lattes de Moura, at 3 copies so it is seen often, v each open Corp list; srcfix, and src again as the control,
 * are asked beside it at every decision with one of them installed or in the asked side's hand (ARGS "per=<rounds>").
 * Measurement only: changed picks of both sides (the Runner's should be 0).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('src'), fix: await load('srcfix') };
const { C, D, P, L } = T.now;
const CARDS = ['30013', '34075'];
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const per = Number(arg('per') ?? 1), from = Number(arg('from') ?? 51100000);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const deck = (id: string) => pool.find((d: any) => d.id === id);
const corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
const lists: any[] = runners.flatMap((d: any) => { const t = ['Docklands Pass', 'Manuel Lattes de Moura'].find(x => d.cards[x]); return t ? [{ ...d, id: `${d.id}, 3 ${t}`, cards: { ...d.cards, [t]: 3 } }] : []; });
const j = (x: any) => JSON.stringify(x);
const f = (s: any, a: any) => { const n = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; }; return !a ? '-' : [a.type, n(a.cardInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map(n).join('+'), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' '); };
const copy = (X: any, side: string, a: any) => {
  const c = X.A.createAgent(side, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => lists.flatMap((runner, ri) => corps.map((corp: any, ci: number) => ({ runner, corp, seed: from + i * 10000 + ri * 100 + ci })))).filter((_: any, i: number) => i % of === k);
for (const { runner, corp, seed } of jobs) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const who = { runner: runner.id, corp: corp.id, seed };
  const row: any = { game: 1, ...who, asks: { runner: 0, corp: 0 }, all: { runner: 0, corp: 0 }, control: 0, picks: { runner: 0, corp: 0 } };
  const g: any = new L.GameRunner(s0, now);
  while (!g.state.winner && row.steps !== 3000) {
    row.steps = (row.steps ?? 0) + 1;
    const s = g.state, r = s.runner, p = C.activePrompt(s), side = C.actingSide(s) as 'runner' | 'corp';
    const installed = [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources, ...(Object.values(s.corp.servers) as any[]).flatMap(v => v.root)];
    const near = [...installed, ...(side === 'runner' ? r.grip : s.corp.hq)].some((c: any) => CARDS.includes(c.cardCode));
    let before: any, agents: any;
    // The other trees' agents start from what the playing one remembers, before the playing one moves
    if (near && !s.priority?.holder) { before = structuredClone(s); agents = { now: copy(T.now, side, now[side]), again: copy(T.now, side, now[side]), fix: copy(T.fix, side, now[side]) }; }
    if (!s.priority?.holder && (side === 'corp' || p || s.activePlayer === 'runner')) row.all[side]++;
    if (!g.step()) break;
    if (!before || (side === 'runner' && !(p || s.activePlayer === 'runner'))) continue;
    const q: any = {};
    for (const n of ['now', 'again', 'fix']) { try { q[n] = agents[n].chooseAction(structuredClone(before)); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; } }
    row.asks[side]++;
    if (j(q.now) !== j(q.again)) row.control++;
    if (j(q.now) === j(q.fix)) continue;
    row.picks[side]++;
    const out = installed.map((c: any) => c.cardCode).filter((c: string) => CARDS.includes(c));
    console.log(j({ pick: 1, ...who, side, t: before.turnNumber, clicks: side === 'runner' ? r.clicks : s.corp.clicks, cr: side === 'runner' ? r.credits : s.corp.credits, agendasInHq: s.corp.hq.filter((c: any) => C.cardDef(c).type_code === 'agenda').length, out, now: f(before, q.now), fix: f(before, q.fix) }));
  }
  row.winner = g.state.winner; row.t = g.state.turnNumber;
  console.log(j(row));
}
