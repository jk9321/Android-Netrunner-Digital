/**
 * R-23: the time of a choice with a breaker installed, each tree in its own process (two trees in one process favour the first).
 * srcor plays a game; its boards with a breaker, at most `boards` spread over the game, are asked of the tree three times, the first time
 * not counted. The parent process runs one child a tree, one after another, the order turned by the deal: srcsame (a copy of srcor, the
 * control), srcr, srcc, src. ARGS "per=<deals a Runner list> boards=30 from=<seed>"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const Bun: any;
const TREES = ['srcsame', 'srcr', 'srcc', 'src'];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
if (!process.env.TREE) {
  for (let i = 0; i < TREES.length; i++) {
    const tree = TREES[(i + k) % TREES.length];
    const r = Bun.spawnSync([process.execPath, '--define', '__ALL_DECKS__=true', '--define', '__BETA_TOOLS__=true', '--define', '__APP_VERSION__="t"', process.argv[1]], { env: { ...process.env, TREE: tree } });
    process.stdout.write(r.stdout.toString());
    if (r.exitCode) console.log(JSON.stringify({ err: r.stderr.toString().slice(-300), tree }));
  }
  process.exit(0);
}
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('srcor'), ask: await load(process.env.TREE) };
const { isIcebreaker } = (await import(`${process.cwd()}/srcor/core/engine/ice.ts`)) as any;
const { C, D, P, L } = T.now;
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const per = Number(arg('per') ?? 2), most = Number(arg('boards') ?? 30), from = Number(arg('from') ?? 51420000);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter((d: any) => d.side === 'corp');
const runners = pool.filter((d: any) => d.side === 'runner');
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => runners.map((r: any, ri: number) => ({ runner: r, corp: corps[(ri * 5 + i * 7) % corps.length], seed: from + i * 100 + ri }))).filter((_: any, i: number) => i % of === k);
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
for (const { runner, corp, seed } of jobs) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const now: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(s0, now), all: any[] = [];
  let n = 0;
  while (!g.state.winner && n++ < 1500) {
    const s = g.state, side = C.actingSide(s) as 'runner' | 'corp';
    if (!s.priority?.holder && s.runner.rig.programs.some((c: any) => isIcebreaker(c))) all.push([side, structuredClone(s), copy(T.now, side, now[side])]);
    if (!g.step()) break;
  }
  const boards = ['runner', 'corp'].flatMap(w => { const own = all.filter(b => b[0] === w); return own.filter((_, i) => i % Math.ceil((2 * own.length) / most) === 0); }), ms: any = { runner: 0, corp: 0 }, count: any = { runner: 0, corp: 0 };
  for (let rep = 0; rep < 3; rep++) for (const [side, b, mem] of boards) {
    const a = copy(T.ask, side, mem), c = structuredClone(b), t0 = performance.now();
    try { a.chooseAction(c); } catch { /* the count script reports errors */ }
    if (rep) { ms[side] += performance.now() - t0; count[side]++; }
  }
  console.log(JSON.stringify({ time: 1, tree: process.env.TREE, runner: runner.id, corp: corp.id, seed, choices: n, withBreaker: all.length, count, ms }));
}
