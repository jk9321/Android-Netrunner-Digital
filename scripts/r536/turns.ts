/**
 * R-536's count (from r533/turns.ts): srcor = beta, srcr = a held pay-by-turn card priced as installed next turn. Beta plays; the
 * build, and beta again as the control, are asked beside it at every decision of both sides. held=1: totals only.
 * ARGS "base=srcor fix=srcr per=2 from=<seed> cap=0 [held=1]"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L } as any; };
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const T: Record<string, any> = { now: await load(arg('base') ?? 'src'), fix: null };
const fixes = (arg('fix') ?? 'srcfix').split(','), trees = Object.fromEntries(await Promise.all(fixes.map(async x => [x, await load(x)])));
const { C, D, P, L } = T.now;
const { isIcebreaker } = (await import(`${process.cwd()}/${arg("base") ?? "src"}/core/engine/ice.ts`)) as any;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds') ?? 8), per = Number(arg('per') ?? 1), from = Number(arg('from') ?? 51200000), cap = Number(arg('cap') ?? 2);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const { NRDB_TEST_DECKS } = (await import(`${process.cwd()}/${arg("base") ?? "src"}/data/testDecks/nrdb.ts`)) as any, { IDENTITY_TEST_DECKS } = (await import(`${process.cwd()}/${arg("base") ?? "src"}/data/testDecks/identityDecks.ts`)) as any;
// The Corp lists with "Trash 1 installed program or end the run" (Ballista, Biawak), held-back ones left out
const orEnd = [...pool, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS].filter((d: any) => d.side === 'corp' && (d.cards.Ballista || d.cards.Biawak));
const corps = arg('corps') === 'orend' ? orEnd : pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
const held = arg('held') === '1', back = (d: any) => P.STANDARD_HELD_BACK.includes(d.id), std = (side: string) => P.STANDARD_POOL_DECKS.filter((d: any) => d.side === side);
const heldPairs = std('runner').flatMap((runner: any, ri: number) => std('corp').map((corp: any, ci: number) => ({ runner, corp, ri, ci }))).filter((d: any) => back(d.runner) || back(d.corp));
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
/** Daily Casts, Open Market. `ours`: changed picks with one in the rig, the grip, or both. */
const FOUR = ['26094', '35022'];
const agendas = (s: any) => [s.runner.score, s.corp.score];
function play(s0: any, side: 'runner' | 'corp', n: string, from: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const other = side === 'runner' ? 'corp' : 'runner';
  const g: any = new L.GameRunner(st, { [other]: T.now.A.createAgent(other, 'normal'), [side]: copy(T[n], side, from) } as any);
  // To the end of the Corp's next turn: from a Runner turn the one after it, from a Corp turn the one after the Runner's
  let corpTurns = 0, was = st.activePlayer, steps = 0;
  const [r0, c0] = agendas(st), t0 = st.turnNumber, on0 = st.activePlayer, moves: string[] = [], runs: any[] = [];
  while (!g.state.winner && steps++ < 1500) {
    const b4 = g.state;
    if (!g.step()) break;
    if (!v && b4.turnNumber === t0 && b4.activePlayer === on0 && g.last?.player === side && !b4.priority?.holder) moves.push(f(b4, g.last));
    const x = g.state;
    // The Runner's runs of the turn played on: server, whether it met unseen ice there, whether it got in
    if (x.turnNumber === t0 && x.activeRun && !b4.activeRun) runs.push([x.activeRun.server, x.corp.servers[x.activeRun.server]?.ice.filter((i: any) => !i.isRezzed && !i.runnerKnows).length ?? 0, 0, 0]);
    if (runs.length && b4.activeRun && x.turnNumber === t0 && (x.activeRun?.isSuccessful || x.log.slice(b4.log.length).some((l: any) => /run successful|successful run/i.test(l.message)))) runs[runs.length - 1][2] = 1;
    if (runs.length && x.turnNumber === t0 && g.last?.type === 'JACK_OUT') runs[runs.length - 1][3] = 1;
    if (x.activePlayer !== was) { if (was === 'corp' && (side === 'runner' || corpTurns++ > 0)) break; was = x.activePlayer; }
  }
  const x = g.state, [r1, c1] = agendas(x);
  return { r: r1 - r0, c: c1 - c0, dead: +(x.winner === 'corp' && x.corp.score < 7), win: x.winner ?? '', cr: [x.runner.credits, x.corp.credits], runs, ...(v ? {} : { moves }) };
}
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => (held ? heldPairs.map((d: any) => ({ ...d, seed: from + i * 10000 + d.ri * 100 + d.ci })) : runners.flatMap((runner: any, ri: number) => corps.map((corp: any, ci: number) => ({ runner, corp, seed: from + i * 10000 + ri * 100 + ci }))))).flatMap((d: any) => fixes.map(fx => ({ ...d, fx }))).filter((_: any, i: number) => i % of === k);
for (const { runner, corp, seed, fx } of jobs) {
  T.fix = trees[fx];
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const who = held ? { fx, held: 1, seed } : { fx, runner: runner.id, corp: corp.id, seed };
  const row: any = { game: 1, ...who, asks: { runner: 0, corp: 0 }, all: { runner: 0, corp: 0 }, control: 0, picks: { runner: 0, corp: 0 }, changedTurns: { runner: 0, corp: 0 }, played: { runner: 0, corp: 0 } };
  const done: any = { runner: -1, corp: -1 };
  const g: any = new L.GameRunner(s0, now);
  while (!g.state.winner && row.steps !== 3000) {
    row.steps = (row.steps ?? 0) + 1;
    const s = g.state, r = s.runner, p = C.activePrompt(s), side = C.actingSide(s) as 'runner' | 'corp', w = s.priority;
    const rez = side === 'corp' && !s.pendingPrompts.length && w?.holder === 'corp' && s.activePlayer === 'runner' && (w.step === 'approach_ice' || w.step === 'approach_server') ? L.rezCandidates(s, w.step) : [];
    const open = !w?.holder || rez.length > 0;
    const near = arg('near') !== '1' || [...r.rig.programs, ...(side === 'runner' ? r.grip : [])].some((c: any) => isIcebreaker(c));
    let before: any, agents: any;
    if (near && open && (!arg('side') || side === arg('side'))) { before = structuredClone(s); agents = { base: copy(T.now, side, now[side]), now: copy(T.now, side, now[side]), again: copy(T.now, side, now[side]), fix: copy(T.fix, side, now[side]) }; }
    if (open && (side === 'corp' || p || s.activePlayer === 'runner')) row.all[side]++;
    if (!g.step()) break;
    if (!before || (side === 'runner' && !(p || s.activePlayer === 'runner'))) continue;
    const q: any = {};
    for (const n of ['now', 'again', 'fix']) { try { const z = structuredClone(before); q[n] = rez.length ? agents[n].chooseRez?.(z, L.rezCandidates(z, w!.step)) ?? null : agents[n].chooseAction(z); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; } }
    row.asks[side]++;
    if (j(q.now) !== j(q.again)) row.control++;
    if (j(q.now) === j(q.fix)) continue;
    row.picks[side]++;
    if ([...before.runner.rig.programs, ...before.runner.grip].some((c: any) => FOUR.includes(c.cardCode))) row.ours = (row.ours ?? 0) + 1;
    const kind = (a: any) => (a?.type ?? '-') + (FOUR.includes(C.findCardAnywhere(before, a?.cardInstanceId ?? '')?.cardCode) ? ' card' : '');
    (row.moved ??= {})[side + ' ' + kind(q.now) + ' > ' + kind(q.fix)] = ((row.moved ?? {})[side + ' ' + kind(q.now) + ' > ' + kind(q.fix)] ?? 0) + 1;
    if (held) continue;
    const own = before.activePlayer === side, note = { ...who, side, t: before.turnNumber, own, clicks: before[side].clicks, cr: before[side].credits, score: agendas(before), has: [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources].filter((c: any) => FOUR.includes(c.cardCode)).map((c: any) => C.cardDef(c).title + ' in play').concat(before.runner.grip.filter((c: any) => FOUR.includes(c.cardCode)).map((c: any) => C.cardDef(c).title + ' in hand')), breakers: r.rig.programs.filter((c: any) => isIcebreaker(c)).map((c: any) => C.cardDef(c).title), now: f(before, q.now), fix: f(before, q.fix) };
    console.log(j({ pick: 1, ...note }));
    if (!own || done[side] === before.turnNumber) continue;
    done[side] = before.turnNumber; row.changedTurns[side]++;
    // A coin on the deal and turn, so the turns played on are not only the early ones
    if (row.played[side] >= cap || (cap < 50 && (seed * 7 + before.turnNumber * 13) % 5 > 2)) continue;
    row.played[side]++;
    for (let v = 0; v < seeds; v++) console.log(j({ turn: 1, ...note, v, a: play(before, side, 'now', agents.base, v), b: play(before, side, 'fix', agents.base, v) }));
  }
  row.winner = g.state.winner; row.t = g.state.turnNumber;
  console.log(j(row));
}
