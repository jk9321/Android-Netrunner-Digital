/**
 * R-511: src (beta 95c0e94a) v srcnew (Knickknack's loop starts a turn later while a Principia is installed). src plays each
 * Startup pool list with both cards v each Startup Corp (no Standard pool list plays the two together); srcnew is asked beside it at every decision with Knickknack installed or in the grip and Principia
 * in the grip or installed. At a turn's first changed Runner pick the rest of the turn and the Corp's next one are played on by
 * each with `seeds` id variants (ARGS "per=<rounds of every pairing> seeds=8"). Measurement only.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/startupPool', 'ai/playout'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('src'), fix: await load('srcnew') };
const { C, D, P, L } = T.now;
const KN = '35033', PR = '35032';
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds') ?? 8), per = Number(arg('per') ?? 1), from = Number(arg('from') ?? 51100000);
const pool: any[] = P.STARTUP_POOL_DECKS.filter((d: any) => !P.STARTUP_HELD_BACK.includes(d.id));
const deck = (id: string) => pool.find((d: any) => d.id === id);
const both = pool.filter((d: any) => d.side === 'runner' && d.cards['Principia'] && d.cards['“Knickknack” O’Brian']).map((d: any) => d.id);
const corps = pool.filter((d: any) => d.side === 'corp').map((d: any) => d.id);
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
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => both.flatMap((r: string, ri: number) => corps.map((c: string, ci: number) => ({ runner: r, corp: c, seed: from + i * 10000 + ri * 100 + ci })))).filter((_: any, i: number) => i % of === k);
for (const { runner, corp, seed } of jobs) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const row: any = { game: 1, runner, corp, seed, asks: 0, both: 0, picks: 0, corpAsks: 0, corpPicks: 0, turns: 0 };
  let done = -1;
  const g: any = new L.GameRunner(s0, now);
  while (!g.state.winner && row.steps !== 3000) {
    row.steps = (row.steps ?? 0) + 1;
    const s = g.state, r = s.runner, p = C.activePrompt(s), side = C.actingSide(s);
    const kn = [...r.rig.resources, ...r.grip].some((c: any) => c.cardCode === KN);
    const pr = [...r.rig.programs, ...r.grip].some((c: any) => c.cardCode === PR);
    const inPlay = r.rig.resources.some((c: any) => c.cardCode === KN) && r.rig.programs.some((c: any) => c.cardCode === PR);
    let before: any, agents: any;
    // The other tree's agent starts from what the playing one remembers, before the playing one moves
    if (kn && pr && !s.priority?.holder) { before = structuredClone(s); agents = { base: copy(T.now, side, now[side]), now: copy(T.now, side, now[side]), fix: copy(T.fix, side, now[side]) }; }
    if (!g.step()) break;
    if (!before || (side === 'runner' && !(p || s.activePlayer === 'runner'))) continue;
    const q: any = {};
    for (const n of ['now', 'fix']) { try { q[n] = agents[n].chooseAction(structuredClone(before)); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; } }
    const changed = j(q.now) !== j(q.fix);
    if (side === 'corp') { row.corpAsks++; if (changed) { row.corpPicks++; console.log(j({ corpPick: 1, runner, corp, seed, t: before.turnNumber, now: f(before, q.now), fix: f(before, q.fix) })); } continue; }
    row.asks++; row.both += +inPlay;
    if (!changed) continue;
    row.picks++;
    const note = { runner, corp, seed, t: before.turnNumber, clicks: r.clicks, cr: r.credits, inPlay, now: f(before, q.now), fix: f(before, q.fix) };
    console.log(j({ pick: 1, ...note }));
    if (done !== before.turnNumber && before.activePlayer === 'runner') {
      done = before.turnNumber; row.turns++;
      const from = agents.base;
      for (let v = 0; v < seeds; v++) console.log(j({ turn: 1, runner, corp, seed, t: before.turnNumber, v, now: play(before, 'now', from, v), fix: play(before, 'fix', from, v) }));
    }
  }
  row.winner = g.state.winner; row.t = g.state.turnNumber;
  console.log(j(row));
}
