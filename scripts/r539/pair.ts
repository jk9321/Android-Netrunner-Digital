/**
 * R-539's test (r539/bar.md): Gauss and Euler wait for a turn that uses them. Every deal played by srcor (beta) on
 * both sides, then with the Runner (srcr) or the Corp (srcc) of the build against beta's other side. Measurement only.
 *   ARGS="from=61000000 per=160 only=std-the-emerald-tablet arms=runner" SHARD=0/256 bun scripts/r539/pair.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50300000')), per = Number(arg('per', '16')), max = Number(arg('max', '1000000')), heldOnly = arg('held', '') === '1';
const only = arg('only', ''), vs = arg('vs', '');
const arms = arg('arms', 'runner,corp').split(',') as ('runner' | 'corp')[];
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool, value] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/valueModel'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool, value };
}
const beta = await load('srcor'), next: Record<string, any> = Object.fromEntries(await Promise.all(arms.map(async w => [w, await load(w === 'runner' ? 'srcr' : 'srcc')])));
const { core } = beta;
const back = (d: any) => beta.pool.STANDARD_HELD_BACK.includes(d.id);
const side = (s: string) => (beta.pool.STANDARD_POOL_DECKS as any[]).filter(d => d.side === s);
const deals = side('corp').flatMap(corp => side('runner').map(runner => ({ corp, runner }))).filter(d => (back(d.corp) || back(d.runner)) === heldOnly && (!only || only.split(',').includes(d.runner.id)) && (!vs || vs.split(',').includes(d.corp.id))).flatMap(d => Array.from({ length: per }, () => d));
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}
// todo=1: only the deals the first run did not reach (its pieces met the time limit)
const todo: Set<number> | null = arg('todo', '') === '1' ? new Set(await Bun.file(`${process.cwd()}/scripts/r539/todo.json`).json()) : null;
const left = todo ? order.filter(i => todo.has(i)) : order;
const kind = (id: string) => (id.startsWith('remote') ? 'remote' : id);
const STOWAWAY = 'Stowaway';
const PAYS = ['26094', '35022'];

function play(which: 'base' | 'runner' | 'corp', seed: number, corp: any, runner: any) {
  // The build target is kept per game id: no arm reads another's
  for (const T of [beta, ...Object.values(next)]) T.value.clearBuildTargets();
  const s0 = { ...core.createInitialGameState(beta.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const agent = (s: 'corp' | 'runner') => (which === s ? next[s] : beta).ai.createAgent(s, 'normal');
  const g = new beta.playout.GameRunner(s0, { corp: agent('corp'), runner: agent('runner') });
  const moves: string[] = [];
  const runs: Record<string, number> = {}, into: Record<string, number> = {}, steals: Record<string, number> = {}, points: Record<string, number> = {}, stow: Record<string, number> = {};
  const add = (o: Record<string, number>, k: string, n = 1) => (o[k] = (o[k] ?? 0) + n);
  const ms = { corp: 0, runner: 0 };
  // Daily Casts and Open Market: turns with a click for a credit while a payable one is in the grip, copies seen, put down, turns waited; cards drawn, credits clicked
  const casts = { turns: 0, seen: 0, down: 0, waited: 0, sameTurn: 0 }, since = new Map<string, number>();
  let clickedOn = -1, drawn = 0, drawClicks = 0, creditClicks = 0, turnEnds = 0, bank = 0, runnerTurn = -1;
  // R-539, Gauss and Euler: put down, used that turn, turns from landing to first break, never used; held in the grip, lost to damage and to the hand limit
  const land = { down: 0, own: 0, used: 0, later: 0, waited: 0, free: 0, muse: 0, held: 0, damage: 0, limit: 0, other: 0 };
  const LAND = ['26024', '26087'], live = new Map<string, { t: number; own: boolean; used: number | null; title: string }>(), seenIn = new Set<string>();
  let thrown: { id: string; t: number }[] = [];
  const landing = (b: any, a: any, last: any) => {
    const was = new Set(b.runner.rig.programs.map((c: any) => c.instanceId));
    for (const c of a.runner.grip) if (LAND.includes(c.cardCode) && !seenIn.has(c.instanceId)) { seenIn.add(c.instanceId); land.held++; }
    for (const c of a.runner.rig.programs) if (LAND.includes(c.cardCode) && !was.has(c.instanceId)) {
      const own = b.activePlayer === 'runner' && !b.activeRun, host = c.hostedOnId && a.runner.rig.programs.find((p: any) => p.instanceId === c.hostedOnId);
      land.down++; if (own) land.own++;
      if (host?.cardCode === '34091') land.muse++;
      if (own && b.runner.heap.some((h: any) => h.instanceId === c.instanceId) && b.turnStep?.kind === 'end_turn' && host?.cardCode !== '34091') land.free++;
      live.set(c.instanceId, { t: own ? b.turnNumber : a.turnNumber, own, used: null, title: core.cardDef(c).title });
      thrown = thrown.filter(x => x.id !== c.instanceId);
    }
    for (const l of a.log.slice(b.log.length)) {
      const q = /to break \d+ subroutine\(s\) on (.+) with (.+?)\.?$/.exec(l.message);
      if (q) for (const [id, x] of live) if (x.title === q[2] && x.used === null && a.runner.rig.programs.some((c: any) => c.instanceId === id)) { x.used = b.turnNumber; if (x.t === b.turnNumber) land.used++; else { land.later++; land.waited += b.turnNumber - x.t; } }
    }
    for (const c of b.runner.grip) if (LAND.includes(c.cardCode) && a.runner.heap.some((h: any) => h.instanceId === c.instanceId)) {
      if (last.type === 'RESOLVE_PROMPT' && last.choice?.kind === 'discard') thrown.push({ id: c.instanceId, t: b.turnNumber });
      else if (last.player === 'corp' || b.activeRun || a.activeRun) land.damage++;
      else land.other++;
    }
    if (a.activePlayer !== b.activePlayer) { land.limit += thrown.length; thrown = []; }
  };
  let slow = 0;
  const stowed = (s: any) => new Map<string, string>(s.runner.rig.programs.filter((c: any) => core.cardDef(c).title === STOWAWAY && c.hostedOnId).map((c: any) => [c.instanceId, c.hostedOnId]));
  const serverOf = (s: any, ice: string) => (Object.values(s.corp.servers) as any[]).find(v => v.ice.some((c: any) => c.instanceId === ice))?.id;
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state, t0 = performance.now();
    if (!g.step()) break;
    const took = performance.now() - t0, a = g.state, last = g.last;
    ms[last.player as 'corp' | 'runner'] += took;
    if (took > 10000) slow++;
    moves.push(JSON.stringify(last));
    landing(b, a, last);
    if (a.activeRun && !b.activeRun) add(runs, kind(a.activeRun.server));
    if (a.runsThisTurn.length >= b.runsThisTurn.length) for (let r = 0; r < a.runsThisTurn.length; r++) if (a.runsThisTurn[r].successful && !b.runsThisTurn[r]?.successful) add(into, kind(a.runsThisTurn[r].server));
    const won = a.runner.scoreArea.length - b.runner.scoreArea.length;
    if (won > 0) add(points, b.activeRun ? kind(b.activeRun.server) : 'no run', a.runner.score - b.runner.score);
    if (b.activePlayer === 'runner' && b.turnNumber !== runnerTurn) { runnerTurn = b.turnNumber; turnEnds++; }
    if (b.activePlayer === 'runner' && a.activePlayer !== 'runner') bank += a.runner.credits;
    if (b.activePlayer === 'runner' || b.runner.stack.length !== a.runner.stack.length) drawn += Math.max(0, b.runner.stack.length - a.runner.stack.length);
    for (const c of a.runner.grip) if (PAYS.includes(c.cardCode) && !since.has(c.instanceId)) { since.set(c.instanceId, a.turnNumber); casts.seen++; }
    if (last.player === 'runner') {
      if (last.type === 'DRAW_CARD') drawClicks++;
      if (last.type === 'GAIN_CREDIT') {
        creditClicks++;
        if (clickedOn !== b.turnNumber && b.runner.grip.some((c: any) => PAYS.includes(c.cardCode) && (core.cardDef(c).cost ?? 0) <= b.runner.credits)) { clickedOn = b.turnNumber; casts.turns++; }
      }
      if (last.type === 'INSTALL_CARD') {
        const c = b.runner.grip.find((c: any) => c.instanceId === last.cardInstanceId);
        if (c && PAYS.includes(c.cardCode)) { const w = b.turnNumber - (since.get(c.instanceId) ?? b.turnNumber); casts.down++; casts.waited += w; if (!w) casts.sameTurn++; }
      }
    }
    if (won > 0) add(steals, b.activeRun ? kind(b.activeRun.server) : 'no run', won);
    if (!b.activeRun) { const had = stowed(b); for (const [id, ice] of stowed(a)) if (!had.has(id)) { const v = serverOf(a, ice); if (v) add(stow, kind(v)); } }
  }
  const s = g.state;
  return { moves, out: { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, done: s.winner ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, runs, into, steals, points, casts, land, drawn, drawClicks, creditClicks, bank, rturns: turnEnds, credits: s.runner.credits, stow, cms: Math.round(ms.corp), rms: Math.round(ms.runner), slow } };
}

for (const i of left.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i], seed = from + i;
  // The arms take turns going first, so a warm-up falls on each
  const list = ['base', ...arms] as ('base' | 'runner' | 'corp')[];
  const at = i % list.length, res: Record<string, ReturnType<typeof play>> = {};
  try {
    for (const w of [...list.slice(at), ...list.slice(0, at)]) res[w] = play(w, seed, corp, runner);
  } catch (e) {
    console.log(JSON.stringify({ seed, err: String(e).slice(0, 200), ...(heldOnly ? { held: 1 } : { deck: runner.id, vs: corp.id }) }));
    continue;
  }
  const same = Object.fromEntries(arms.map(w => [w, res.base.moves.join('|') === res[w].moves.join('|') ? 1 : 0]));
  console.log(JSON.stringify({ seed, ...(heldOnly ? { held: 1 } : { deck: runner.id, vs: corp.id }), same, ...Object.fromEntries(Object.entries(res).map(([w, r]) => [w, r.out])) }));
}
