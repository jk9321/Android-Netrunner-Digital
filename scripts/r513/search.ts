/**
 * R-513 commit 2: srcbase (commit 1) v src (the search that sees its run, runner/searchLine.ts). srcbase plays the `lists` Runners v
 * each open Corp list; at every Runner prompt on its own turn, outside a run, with a click left, src and srcbase again (the
 * control) are asked beside it. Where src's answers to the ability's questions differ, both chains are played on by srcbase's
 * agents with `seeds` id variants to the end of the Corp's next turn. `cap` prompts a game. Times: each answer's.
 * Measurement only. ARGS "from=50600000 per=24 seeds=8 lists=umbrella,emerald"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`../../${at}/${m}`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('srcbase'), fix: await load('src') };
const { C, D, P, L } = T.now;
const arg = (name: string, d: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds', '8')), per = Number(arg('per', '1')), from = Number(arg('from', '50600000')), cap = Number(arg('cap', '4')), max = Number(arg('max', '1000000'));
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner' && arg('lists', '').split(',').some(x => d.id.includes(x)));
const j = (x: any) => JSON.stringify(x), r1 = (x: number) => Math.round(x * 10) / 10;
const say = (s: any, a: any) => { const n = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; }; return [...(a.choice?.cardInstanceIds ?? []).map(n), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.choice?.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' ') || 'none'; };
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
const mine = (s: any) => { const p = C.activePrompt(s); return p?.side === 'runner' && p.source && s.activePlayer === 'runner' && !s.winner && !s.activeRun && s.runner.clicks > 0 ? p : null; };
/** The agent's answers to this ability's questions, one after another, and the time of the first. */
function chain(X: any, s0: any, agent: any) {
  const line: any[] = [], text: string[] = [], id = C.activePrompt(s0).source.instanceId;
  let s = structuredClone(s0), ms = 0;
  for (let i = 0; i < 6; i++) {
    const p = mine(s);
    if (!p || p.source.instanceId !== id) break;
    const t0 = performance.now(), a = agent.chooseAction(s);
    if (!i) ms = performance.now() - t0;
    line.push(a); text.push(say(s, a));
    s = X.C.executeAction(s, a);
  }
  return { line, text: text.join(' > '), ms };
}
/** The rest of this turn and the Corp's next one, from `line` on, by srcbase. */
function play(s0: any, line: any[], agents: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const t = st.turnNumber, g: any = new L.GameRunner(st, { corp: copy(T.now, 'corp', agents.corp), runner: copy(T.now, 'runner', agents.runner) });
  for (const a of line) { if (!C.isLegalAction(g.state, a)) return null; g.apply(a); }
  let own = true, steps = 0;
  const o: any = { pts: 0, ag: 0, runs: 0, cp: 0, win: 0, dead: 0 };
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state; if (!g.step()) break; const x = g.state;
    if (own && (x.winner || x.activePlayer !== 'runner')) { own = false; o.pts = x.runner.score - st.runner.score; o.ag = x.runner.scoreArea.length - st.runner.scoreArea.length; o.runs = b.runsThisTurn.length; }
    else if (!own && x.activePlayer === 'runner' && x.turnNumber > t) break;
  }
  o.cp = g.state.corp.score - st.corp.score; o.win = +(g.state.winner === 'runner'); o.dead = +(g.state.winner === 'corp' && g.state.corp.score < 7);
  return o;
}
const deals = Array.from({ length: per }, (_, i) => i).flatMap(i => runners.flatMap((runner: any, ri: number) => corps.map((corp: any, ci: number) => ({ runner, corp, seed: from + i * 1000 + ri * 100 + ci })))).filter((_, i) => i % of === k).slice(0, max);
for (const { runner, corp, seed } of deals) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') }, g: any = new L.GameRunner(s0, now);
  const row: any = { game: 1, seed, corp: corp.id, runner: runner.id, prompts: 0, moved: 0, control: 0, err: 0, ms: { now: 0, again: 0, fix: 0 }, worst: 0, all: 0 };
  let last = '';
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const s = g.state, p = mine(s), first = p && last !== p.source.instanceId;
    last = p?.source.instanceId ?? '';
    if (first) try {
      const held = { corp: copy(T.now, 'corp', now.corp), runner: copy(T.now, 'runner', now.runner) };
      // Each tree is asked on its own copy; the control tells what a second asking alone changes
      const a = chain(T.now, s, copy(T.now, 'runner', now.runner)), again = chain(T.now, s, copy(T.now, 'runner', now.runner)), b = chain(T.fix, s, copy(T.fix, 'runner', now.runner));
      row.prompts++; row.ms.now += a.ms; row.ms.again += again.ms; row.ms.fix += b.ms; row.worst = Math.max(row.worst, b.ms - a.ms);
      if (j(a.line) !== j(again.line)) row.control++;
      if (j(a.line) !== j(b.line) && row.moved++ < cap) {
        const was: any[] = [], then: any[] = [];
        for (let v = 0; v < seeds; v++) { const x = play(s, a.line, held, v), y = play(s, b.line, held, v); if (x && y) { was.push(x); then.push(y); } }
        console.log(j({ prompt: 1, seed, corp: corp.id, runner: runner.id, t: s.turnNumber, clicks: s.runner.clicks, cr: s.runner.credits, score: [s.runner.score, s.corp.score], card: C.cardDef({ cardCode: p!.source.cardCode }).title, was: a.text, now: b.text, a: was, b: then }));
      }
    } catch (e: any) { row.err++; row.msg = String(e.stack).slice(0, 300); }
    const t0 = performance.now();
    if (!g.step()) break;
    row.all += performance.now() - t0;
  }
  row.all = Math.round(row.all); row.worst = Math.round(row.worst); for (const m of ['now', 'again', 'fix']) row.ms[m] = r1(row.ms[m]);
  row.win = g.state.winner; row.turns = g.state.turnNumber;
  console.log(j(row));
}
