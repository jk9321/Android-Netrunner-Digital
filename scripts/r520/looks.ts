/**
 * R-520 step 1.2: beta plays the open lists; when a run on the Runner's own turn ends that rezzed or showed a Corp card, with a click
 * left and no steal line held, the steal search is asked again on that board (every remote). A miss = it finds a line and the Runner
 * makes no run on that server in the rest of the turn. Misses are played on, `seeds` id variants, today's play against
 * the line, to the end of the Corp's next turn. ARGS "from=51700000 per=1 seeds=8 cap=3"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const [C, A, D, P, L]: any[] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`../../src/${m}`)));
const arg = (name: string, d: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const per = Number(arg('per', '1')), from = Number(arg('from', '51700000')), max = Number(arg('max', '1000000')), seeds = Number(arg('seeds', '8')), cap = Number(arg('cap', '3'));
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
const T = (c: any) => C.cardDef(c).title, name = (s: any, i: any) => { const c = i && C.findCardAnywhere(s, i); return c ? T(c) : ''; };
const main = (s: any) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !C.activePrompt(s) && !s.winner;
const copy = (side: string, a: any) => {
  const c = A.createAgent(side, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const known = (s: any) => new Set(Object.values(s.corp.servers).flatMap((v: any) => [...v.ice, ...v.root]).filter((c: any) => c.isRezzed || c.faceUp || c.runnerKnows).map((c: any) => c.instanceId));
/** The rest of this turn and the Corp's next one; `held`: with that steal line under way. */
function play(s0: any, agents: any, v: number, held: any) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const t = st.turnNumber, runner = copy('runner', agents.runner);
  if (held) runner.planMemory.steal = { ...structuredClone(held), turn: `${st.id}|${t}` };
  const g: any = new L.GameRunner(st, { corp: copy('corp', agents.corp), runner });
  let own = true, steps = 0; const o: any = { pts: 0, runs: 0, cp: 0, win: 0, dead: 0, ran: 0 };
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state; if (!g.step()) break; const x = g.state;
    if (own && !b.activeRun && x.activeRun?.server === held?.line.target) o.ran = 1;
    if (own && (x.winner || x.activePlayer !== 'runner')) { own = false; o.pts = x.runner.score - st.runner.score; o.runs = b.runsThisTurn.length; }
    else if (!own && x.activePlayer === 'runner' && x.turnNumber > t) break;
  }
  o.cp = g.state.corp.score - st.corp.score; o.win = +(g.state.winner === 'runner'); o.dead = +(g.state.winner === 'corp' && g.state.corp.score < 7);
  return o;
}
const deals = Array.from({ length: per * corps.length }, (_, i) => i).flatMap(i => runners.map((runner: any, ri: number) => ({ runner, corp: corps[(i + ri * 5) % corps.length], seed: from + i * 100 + ri }))).filter((_, i) => i % of === k).slice(0, max);
for (const { runner, corp, seed } of deals) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') }, g: any = new L.GameRunner(s0, now);
  const row: any = { game: 1, seed, corp: corp.id, runner: runner.id, turns: 0, runs: 0, asked: 0, capped: 0, work: 0, askMs: 0, found: 0, taken: 0, missed: 0, real: 0, held: 0, err: 0 };
  let before: any = null, asks: any[] = [], did: string[] = [], played = 0; const t0 = performance.now(); let extra = 0;
  const close = () => {
    const open = asks.filter(a => !a.taken); row.found += +(asks.length > 0); row.taken += +(asks.length > 0 && !open.length);
    if (open.length) {
      const a = open[0]; row.missed++; row.real += +a.real;
      const out: any = { miss: 1, seed, corp: corp.id, runner: runner.id, t: a.s.turnNumber, clicks: a.s.runner.clicks, cr: [a.s.runner.credits, a.s.corp.credits], score: [a.s.runner.score, a.s.corp.score], ran: a.ran, line: a.text, server: a.server, real: a.real, today: did.slice(a.from) };
      if (seeds && played++ < cap) { const t1 = performance.now(); try { out.a = Array.from({ length: seeds }, (_, v) => play(a.s, a.agents, v, null)); out.b = Array.from({ length: seeds }, (_, v) => play(a.s, a.agents, v, a.held)); } catch (e: any) { row.err++; out.msg = String(e.stack).slice(0, 300); } extra += performance.now() - t1; }
      console.log(JSON.stringify(out));
    }
    asks = []; did = [];
  };
  let ended = '';
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const p = g.state;
    if (ended && main(p)) {
      const mem = now.runner.planMemory.steal;
      if (mem?.turn === `${p.id}|${p.turnNumber}` && mem.line) row.held++;
      else try {
        const agents = { corp: copy('corp', now.corp), runner: copy('runner', now.runner) }, t1 = performance.now();
        const got = copy('runner', now.runner).askSteal(structuredClone(p)), ms = performance.now() - t1;
        row.asked++; row.capped += +got.capped; row.work += got.work; row.askMs += ms; extra += ms;
        if (got.held) { const l = got.held.line, v = p.corp.servers[l.target]; asks.push({ s: p, agents, held: got.held, ran: ended, from: did.length, real: v.root.some((c: any) => C.cardDef(c).type_code === 'agenda'), text: [...l.steps.map((x: any) => name(p, x.action.cardInstanceId) || x.action.type), 'run ' + l.target].join(' > '), server: `[${v.ice.map((c: any) => T(c) + (c.isRezzed ? '' : '*'))}] ${v.root.map(T)}` }); }
      } catch (e: any) { row.err++; row.msg = String(e.stack).slice(0, 300); }
      ended = '';
    }
    if (!g.step()) break;
    const s = g.state, a = g.last;
    if (p.activePlayer === 'runner' && a?.player === 'runner' && main(p)) did.push(`${a.type} ${name(p, a.cardInstanceId)}${a.targetServerId ?? ''}`.trim());
    if (s.turnNumber !== p.turnNumber || s.activePlayer !== p.activePlayer || s.winner) { close(); ended = ''; if (s.activePlayer === 'runner') row.turns++; }
    if (s.activePlayer !== 'runner') continue;
    if (!p.activeRun && s.activeRun) { before = { at: s.activeRun.server, known: known(p) }; row.runs++; for (const x of asks) if (x.held.line.target === s.activeRun.server) x.taken = true; }
    if (p.activeRun && !s.activeRun && before) { const was = before.known; if ([...known(s)].some(i => !was.has(i))) ended = before.at; before = null; }
  }
  row.ms = Math.round(performance.now() - t0 - extra); row.askMs = Math.round(row.askMs); row.work = Math.round(row.work); row.win = g.state.winner; row.end = g.state.turnNumber;
  console.log(JSON.stringify(row));
}
