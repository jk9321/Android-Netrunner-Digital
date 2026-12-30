/**
 * R-538's test (R-D's r538/ruling-1.md, step0.md): Burner first when HQ and R&D can be got into. Every deal played by srcor (beta
 * 1260259f) on both sides, then with the Runner of srcr (the rule) against srcor's Corp. r521/pair.ts with Burner's count. Measurement only.
 *   ARGS="from=<seed> per=80 only=std-the-emerald-tablet arms=runner" SHARD=0/256 bun scripts/r538/pair.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50300000')), per = Number(arg('per', '16')), max = Number(arg('max', '1000000')), heldOnly = arg('held', '') === '1';
const only = arg('only', '');
const arms = arg('arms', 'runner,corp').split(',') as ('runner' | 'corp')[];
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool, value] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/valueModel'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool, value };
}
const beta = await load('srcor'), next: Record<string, any> = Object.fromEntries(await Promise.all(arms.map(async w => [w, await load(w === 'runner' ? 'srcr' : 'srcc')])));
const { core } = beta;
const back = (d: any) => beta.pool.STANDARD_HELD_BACK.includes(d.id);
const side = (s: string) => (beta.pool.STANDARD_POOL_DECKS as any[]).filter(d => d.side === s);
const deals = side('corp').flatMap(corp => side('runner').map(runner => ({ corp, runner }))).filter(d => (back(d.corp) || back(d.runner)) === heldOnly && (!only || only.split(',').includes(d.runner.id))).flatMap(d => Array.from({ length: per }, () => d));
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}
const kind = (id: string) => (id.startsWith('remote') ? 'remote' : id);
const STOWAWAY = 'Stowaway';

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
  // Burner's runs: played, got in (its cards revealed), the credits and breaker counters they took, those that left a breaker its last counter spent
  const burner = { n: 0, in: 0, credits: 0, counters: 0, last: 0 };
  let burning: { credits: number; rig: Map<string, number>; in: boolean } | null = null;
  const counted = (q: any) => new Map<string, number>(q.runner.rig.programs.map((c: any) => [c.instanceId, Object.values(c.tokens ?? {}).reduce((n: number, v: any) => n + (Number(v) || 0), 0)]));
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
    if (a.activeRun && !b.activeRun) add(runs, kind(a.activeRun.server));
    if (a.runsThisTurn.length >= b.runsThisTurn.length) for (let r = 0; r < a.runsThisTurn.length; r++) if (a.runsThisTurn[r].successful && !b.runsThisTurn[r]?.successful) add(into, kind(a.runsThisTurn[r].server));
    const won = a.runner.scoreArea.length - b.runner.scoreArea.length;
    if (won > 0) add(points, b.activeRun ? kind(b.activeRun.server) : 'no run', a.runner.score - b.runner.score);
    if (a.activeRun?.eventCode === '34085' && !b.activeRun) {
      burning = { credits: b.runner.credits, rig: counted(b), in: false };
      burner.n++;
    }
    if (burning && a.log.slice(b.log.length).some((l: any) => /from HQ \(Burner\)/.test(l.message))) burning.in = true;
    if (burning && !a.activeRun) {
      const now = counted(a);
      if (burning.in) burner.in++;
      burner.credits += burning.credits - a.runner.credits;
      for (const [id, n] of burning.rig) burner.counters += Math.max(0, n - (now.get(id) ?? n));
      if ([...burning.rig].some(([id, n]) => n > 0 && now.get(id) === 0)) burner.last++;
      burning = null;
    }
    if (won > 0) add(steals, b.activeRun ? kind(b.activeRun.server) : 'no run', won);
    if (!b.activeRun) { const had = stowed(b); for (const [id, ice] of stowed(a)) if (!had.has(id)) { const v = serverOf(a, ice); if (v) add(stow, kind(v)); } }
  }
  const s = g.state;
  return { moves, out: { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, done: s.winner ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, runs, into, steals, points, burner, credits: s.runner.credits, stow, cms: Math.round(ms.corp), rms: Math.round(ms.runner), slow } };
}

for (const i of order.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i], seed = from + i;
  // The arms take turns going first, so a warm-up falls on each
  const list = ['base', ...arms] as ('base' | 'runner' | 'corp')[];
  const at = i % list.length, res: Record<string, ReturnType<typeof play>> = {};
  try {
    for (const w of [...list.slice(at), ...list.slice(0, at)]) res[w] = play(w, seed, corp, runner);
  } catch (e) {
    console.log(JSON.stringify({ seed, err: String(e).slice(0, 200), ...(heldOnly ? { held: 1 } : { corp: corp.id, runner: runner.id }) }));
    continue;
  }
  const same = Object.fromEntries(arms.map(w => [w, res.base.moves.join('|') === res[w].moves.join('|') ? 1 : 0]));
  console.log(JSON.stringify({ seed, ...(heldOnly ? { held: 1 } : { corp: corp.id, runner: runner.id }), same, ...Object.fromEntries(Object.entries(res).map(([w, r]) => [w, r.out])) }));
}
