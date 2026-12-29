/**
 * R-521 step 0: srcbase (beta) v src (the planner plays Magdalene's install from the discard out, answered as today) v srctake (the
 * same, and an install she offers is always taken). srcbase plays The Emerald Tablet v each open Corp list. At each main decision of
 * the Runner's own turn and at her two prompts, src and srctake are asked beside the pick played (and srcbase again, the control, one
 * decision in five). At a turn's first changed pick of an arm the rest of the turn is played on by each, `seeds` id variants, for
 * `rounds` Corp turns, read after each. The other side is srcbase throughout. ARGS "arms=new" asks srcnew alone (the build of ai-r521-discard); "arms=chain" srcchain (`fix`, and the discard is picked with the install it opens played out). Measurement only. ARGS "per=16 seeds=8 cap=3 rounds=3"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L, TP] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/turnPlanner'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L, TP } as any; };
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
// arms=chain asks the third tree alone: srcchain, `fix` plus the discard pick that follows her install (promptChain.ts followChain)
const TREES: Record<string, string> = { fix: 'src', take: 'srctake', chain: 'srcchain', new: 'srcnew' }, arms = (arg('arms') ?? 'fix,take').split(','), lead = arms[0];
const T: Record<string, any> = { now: await load('srcbase') };
for (const n of arms) T[n] = await load(TREES[n]);
const { C, D, P, L } = T.now;
const zero = () => Object.fromEntries(arms.map(n => [n, 0])) as Record<string, number>;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds') ?? 8), per = Number(arg('per') ?? 1), from = Number(arg('from') ?? 52100000), cap = Number(arg('cap') ?? 3), rounds = Number(arg('rounds') ?? 3);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter((d: any) => d.side === 'corp'), runner = pool.find((d: any) => d.id.includes('emerald'));
const j = (x: any) => JSON.stringify(x);
const f = (s: any, a: any) => { const n = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; }; return !a ? '-' : [a.type, n(a.cardInstanceId), a.targetServerId ?? '', (a.choice?.cardInstanceIds ?? []).map(n).join('+'), a.choice?.optionId ?? '', ...(a.trashFirst ?? a.choice?.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' '); };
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
const rig = (s: any) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, ...Object.values(s.corp.servers).flatMap((v: any) => v.ice.flatMap((i: any) => (i.hostedCards ?? []).filter((c: any) => C.cardDef(c).side_code === 'runner')))];
const breakers = (s: any) => new Set(rig(s).filter((c: any) => /icebreaker/i.test(C.cardDef(c).keywords ?? '')).map((c: any) => c.cardCode)).size;
/** The Runner's plays on from `s0`, read after each of the next `rounds` Corp turns; `inst` click installs, `free` Magdalene's. */
function play(s0: any, n: string, from: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const g: any = new L.GameRunner(st, { corp: T.now.A.createAgent('corp', 'normal'), runner: copy(T[n], 'runner', from) } as any);
  const at: any[] = []; let was = st.activePlayer, steps = 0, inst = 0, free = 0, over = 0;
  const [r0, c0] = [st.runner.score, st.corp.score];
  const read = () => { const x = g.state; return { r: x.runner.score - r0, c: x.corp.score - c0, dead: +(x.winner === 'corp' && x.corp.score < 7), w: x.winner ?? '', cr: x.runner.credits, grip: x.runner.grip.length, rig: rig(x).length, br: breakers(x), inst, free, over }; };
  while (!g.state.winner && steps++ < 4000 && at.length < rounds) {
    const b = g.state, p = C.activePrompt(b);
    if (!g.step()) break;
    const a = g.last;
    if (a.player === 'runner') { if (a.type === 'INSTALL_CARD' && !b.activeRun) inst++; if (p?.kind === 'discard') over++; if (p?.source?.cardCode === '35024' && p.source.step === 'install' && a.choice.cardInstanceIds.length) free++; }
    const x = g.state;
    if (x.activePlayer !== was) { if (was === 'corp') at.push(read()); was = x.activePlayer; }
  }
  while (at.length < rounds) at.push(read());
  return at;
}
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => corps.map((corp: any, ci: number) => ({ corp, seed: from + i * 100 + ci }))).filter((_: any, i: number) => i % of === k);
for (const { corp, seed } of jobs) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const who = { corp: corp.id, seed };
  const row: any = { game: 1, ...who, mains: 0, asks: 0, planned: 0, control: 0, again: 0, picks: zero(), turns: zero(), br5: -1 };
  const done: any = {};
  const g: any = new L.GameRunner(s0, now);
  // The game as record.ts writes it, for the turn-end count
  const moves: any[] = [], step = () => { const ok = g.step(); if (ok) moves.push(g.last); return ok; };
  let steps = 0;
  while (!g.state.winner && steps++ < 4000) {
    const s = g.state, p = C.activePrompt(s);
    if (s.turnNumber === 6 && row.br5 < 0) row.br5 = breakers(s);
    const hers = p?.side === 'runner' && (p.kind === 'discard' || p.source?.cardCode === '35024');
    const main = s.activePlayer === 'runner' && !p && !s.activeRun && !s.priority?.holder && s.runner.clicks > 0;
    if (!hers && !main) { if (!step()) break; continue; }
    const before = structuredClone(s), base = copy(T.now, 'runner', now.runner);
    row.asks++; if (main) row.mains++;
    if (!step()) break;
    const q: any = { now: g.last };
    // The end of turn no line plays an install at is the same for both arms
    if (T[lead].TP.r521) T[lead].TP.r521.played = 0;
    const ask = (n: string) => { try { return copy(T[n], 'runner', base).chooseAction(structuredClone(before)); } catch (e: any) { return { type: 'ERR ' + e.message }; } };
    q[lead] = ask(lead);
    const planned = T[lead].TP.r521?.played > 0;
    if (planned) row.planned++;
    for (const n of arms.slice(1)) q[n] = hers || planned ? ask(n) : q[lead];
    if (row.asks % 5 === 0) { row.again++; if (j(ask('now')) !== j(q.now)) row.control++; }
    if (hers) console.log(j({ prompt: 1, ...who, t: before.turnNumber, kind: p.kind, cr: before.runner.credits, mu: before.runner.memoryUnitsUsed, offered: (p.candidateIds ?? before.runner.grip.map((c: any) => c.instanceId)).map((i: string) => C.cardDef(C.findCardAnywhere(before, i)).title), now: f(before, q.now), ...Object.fromEntries(arms.map(n => [n, f(before, q[n])])) }));
    const same: any = {};
    for (const n of arms) {
      if (j(q[n]) === j(q.now)) continue;
      row.picks[n]++;
      const note = { ...who, arm: n, t: before.turnNumber, hers: +hers, clicks: before.runner.clicks, cr: before.runner.credits, grip: before.runner.grip.length, score: [before.runner.score, before.corp.score], now: f(before, q.now), new: f(before, q[n]) };
      console.log(j({ pick: 1, ...note }));
      if (done[n] === before.turnNumber) continue;
      done[n] = before.turnNumber;
      if (row.turns[n]++ >= cap) continue;
      for (let v = 0; v < seeds; v++) { same[v] ??= play(before, 'now', base, v); console.log(j({ turn: 1, ...note, v, a: same[v], b: play(before, n, base, v) })); }
    }
  }
  Object.assign(row, { winner: g.state.winner, T: g.state.turnNumber, cp: g.state.corp.score, rp: g.state.runner.score });
  console.log(j(row));
  console.log(j({ config: { seed, corp: corp.name, runner: runner.name }, winner: g.state.winner, turns: g.state.turnNumber, corpPts: g.state.corp.score, runnerPts: g.state.runner.score, startStops: { corp: 'ai', runner: 'ai' }, moves }));
}
