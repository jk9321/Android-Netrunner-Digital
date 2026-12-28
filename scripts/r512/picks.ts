/**
 * R-512 and F400 rows 1 to 3: src (ai-r507-entry d999ad69) v srcrun (the Runner's cards that act on ice paid once) v srccorp
 * (Isaac Liberdade and Vovô Ozetti too). src plays every game; the other trees, and src again as the control, are asked beside
 * it at every decision with one of the cards installed or in the asked side's hand. Lists as published where they hold a
 * card, else three copies added to an open list. At a turn's first changed Runner pick (src v srcrun) the rest of the turn and
 * the Corp's next one are played on by both with `seeds` id variants (ARGS "per=<rounds> seeds=8 only=<card code>"). Measurement only.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('src'), run: await load('srcrun'), corp: await load('srccorp') };
const { C, D, P, L } = T.now;
const CARDS = ['36003', '33090', '34006', '35021', '34129', '34038'];
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds') ?? 8), per = Number(arg('per') ?? 1), from = Number(arg('from') ?? 51100000);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const deck = (id: string) => pool.find((d: any) => d.id === id);
const plus = (id: string, title: string) => ({ ...deck(id), id: `${id}+${title}`, cards: { ...deck(id).cards, [title]: 3 } });
const corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
const lists: any[] = [
  ...['std-i-love-hate', 'std-pop-sound', 'std-umbrella-supremacy'].map(id => ({ runner: deck(id), n: 1 })),
  ...['std-ribbon-factory', 'std-esa-strike-back'].flatMap(id => ['K2CP Turbine', 'Fransofia Ward'].map(t => ({ runner: plus(id, t), n: 1 }))),
];
const only = arg('only');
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
function play(s0: any, n: string, from: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const t = st.turnNumber, g: any = new L.GameRunner(st, { corp: T.now.A.createAgent('corp', 'normal'), runner: copy(T[n], 'runner', from) });
  const o: any = { pts: 0, dead: 0, runs: 0, ok: 0, cr: 0, cards: 0, did: [] as string[] };
  let own = true, steps = 0;
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state; if (!g.step()) break; const x = g.state;
    if (own) {
      if (g.last?.player === 'runner' && !b.activeRun && !C.activePrompt(b)) o.did.push(f(b, g.last));
      if (x.winner || x.activePlayer !== 'runner') { own = false; o.pts = x.runner.score - st.runner.score; o.runs = b.runsThisTurn.length; o.ok = b.runsThisTurn.filter((r: any) => r.successful).length; o.cr = x.runner.credits; o.cards = x.runner.grip.length; }
    } else if (x.activePlayer === 'runner' && x.turnNumber > t) break;
  }
  o.dead = +(g.state.winner === 'corp' && g.state.corp.score < 7);
  return o;
}
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => [
  ...lists.flatMap(({ runner }, ri) => corps.map((corp: any, ci: number) => ({ runner, corp, seed: from + i * 10000 + ri * 100 + ci }))),
  ...['Isaac Liberdade', 'Vovô Ozetti'].flatMap((t, ti) => corps.flatMap((c: any, ci: number) => [0, 1, 2].map(x => ({ runner: runners[(ci + x * 3 + i) % runners.length], corp: plus(c.id, t), seed: from + i * 10000 + 5000 + ti * 1000 + ci * 10 + x })))),
]).filter((g: any) => !only || [g.runner, g.corp].some((d: any) => d.cards[C.getCardDefinition(only).title])).filter((_: any, i: number) => i % of === k);
for (const { runner, corp, seed } of jobs) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const who = { runner: runner.id, corp: corp.id, seed };
  const row: any = { game: 1, ...who, asks: { runner: 0, corp: 0 }, all: { runner: 0, corp: 0 }, control: 0, runHalf: { runner: 0, corp: 0 }, corpHalf: { runner: 0, corp: 0 }, turns: 0 };
  let done = -1;
  const g: any = new L.GameRunner(s0, now);
  while (!g.state.winner && row.steps !== 3000) {
    row.steps = (row.steps ?? 0) + 1;
    const s = g.state, r = s.runner, p = C.activePrompt(s), side = C.actingSide(s) as 'runner' | 'corp';
    const installed = [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources, ...(Object.values(s.corp.servers) as any[]).flatMap(v => v.root)];
    const near = [...installed, ...(side === 'runner' ? r.grip : s.corp.hq)].some((c: any) => CARDS.includes(c.cardCode));
    let before: any, agents: any;
    // The other trees' agents start from what the playing one remembers, before the playing one moves
    if (near && !s.priority?.holder) { before = structuredClone(s); agents = { base: copy(T.now, side, now[side]), now: copy(T.now, side, now[side]), again: copy(T.now, side, now[side]), run: copy(T.run, side, now[side]), corp: copy(T.corp, side, now[side]) }; }
    if (!s.priority?.holder && (side === 'corp' || p || s.activePlayer === 'runner')) row.all[side]++;
    if (!g.step()) break;
    if (!before || (side === 'runner' && !(p || s.activePlayer === 'runner'))) continue;
    const q: any = {};
    for (const n of ['now', 'again', 'run', 'corp']) { try { q[n] = agents[n].chooseAction(structuredClone(before)); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; } }
    row.asks[side]++;
    if (j(q.now) !== j(q.again)) row.control++;
    const runHalf = j(q.now) !== j(q.run), corpHalf = j(q.run) !== j(q.corp);
    if (!runHalf && !corpHalf) continue;
    if (runHalf) row.runHalf[side]++;
    if (corpHalf) row.corpHalf[side]++;
    const out = [...new Set(installed.map((c: any) => c.cardCode).filter((c: string) => CARDS.includes(c)))];
    console.log(j({ pick: 1, ...who, side, runHalf, corpHalf, t: before.turnNumber, clicks: side === 'runner' ? r.clicks : s.corp.clicks, cr: side === 'runner' ? r.credits : s.corp.credits, out, now: f(before, q.now), run: f(before, q.run), corpTree: f(before, q.corp) }));
    if (side === 'runner' && runHalf && done !== before.turnNumber && before.activePlayer === 'runner') {
      done = before.turnNumber; row.turns++;
      for (let v = 0; v < seeds; v++) console.log(j({ turn: 1, ...who, t: before.turnNumber, v, now: play(before, 'now', agents.base, v), run: play(before, 'run', agents.base, v) }));
    }
  }
  row.winner = g.state.winner; row.t = g.state.turnNumber;
  console.log(j(row));
}
