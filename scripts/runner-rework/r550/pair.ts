/**
 * R-550's whole games (ruling 4, step 6), a check for harm: every open Runner list v every open Corp list, each deal played
 * twice on this tree, by the game's own Runner (rule) and by the same Runner with the record taken off every board it is
 * asked on (base: beta's play, as no guess is made without a record; `hash` of an arm's moves, to compare with beta's own tree). Measurement only.
 *   held=1: the held-back Runner lists instead, totals only: their rows name no list. max=<n>: n deals a shard.
 *   ARGS="from=80000000 per=15" SHARD=0/256 bun scripts/runner-rework/r550/pair.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r550' });
const R = '../../../src';
const [C, AI, PL, D, SP, IG, { aiCacheClears }]: any[] = await Promise.all([
  import(`${R}/core/index.ts`), import(`${R}/ai/index.ts`), import(`${R}/ai/playout.ts`), import(`${R}/data/decks.ts`),
  import(`${R}/data/testDecks/standardPool.ts`), import(`${R}/ai/iceGuess.ts`), import('../../cache-clears'),
]);
const args = Object.fromEntries((process.env.ARGS ?? '').split(' ').filter(a => a.includes('=')).map(a => a.split('=')));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(args.from ?? 80000000), per = Number(args.per ?? 1), max = Number(args.max ?? 1e9), held = args.held === '1';
const back = (d: any) => SP.STANDARD_HELD_BACK.includes(d.id);
const pool: any[] = SP.STANDARD_POOL_DECKS;
const corps = pool.filter(d => d.side === 'corp' && !back(d)), runners = pool.filter(d => d.side === 'runner' && back(d) === held);
const pairings = runners.flatMap(runner => corps.map(corp => ({ runner, corp })));

const bare = (s: any) => (s.corp.iceFromHq ? { ...s, corp: { ...s.corp, iceFromHq: undefined } } : s);
function play(rule: boolean, seed: number, { runner, corp }: { runner: any; corp: any }) {
  for (const clear of Object.values(aiCacheClears) as (() => void)[]) clear();
  Object.assign(IG.iceGuessCounts, { asked: 0, refused: 0 });
  const agent = AI.createAgent('runner', 'normal');
  // Every question the game asks the Runner, its board first
  const seat = rule ? agent : new Proxy(agent, {
    get: (t, k) => (typeof t[k] === 'function' ? (s: any, ...rest: any[]) => t[k](s?.corp ? bare(s) : s, ...rest) : t[k]),
  });
  const start = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g = new PL.GameRunner(start, { corp: AI.createAgent('corp', 'normal'), runner: seat });
  const moves: string[] = [], ms: Record<string, number> = { corp: 0, runner: 0 };
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const t = performance.now();
    if (!g.step()) break;
    ms[g.last.player] += performance.now() - t;
    moves.push(JSON.stringify(g.last));
  }
  const s = g.state;
  const hash = moves.reduce((h, m) => { for (let i = 0; i < m.length; i++) h = Math.imul(h ^ m.charCodeAt(i), 16777619) >>> 0; return h; }, 2166136261);
  return { moves, out: { hash, win: +(s.winner === 'runner'), dead: +/flatline/i.test(s.winReason ?? ''), done: +!!s.winner, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, guessed: IG.iceGuessCounts.asked, refused: IG.iceGuessCounts.refused, cms: Math.round(ms.corp), rms: Math.round(ms.runner) } };
}

for (let i = shard, n = 0; i < pairings.length * per && n < max; i += shards, n++) {
  const p = pairings[i % pairings.length], seed = from + i;
  const row = { seed, ...(held ? {} : { list: p.runner.id, vs: p.corp.id }) };
  try {
    const first = Math.floor(i / shards) % 2 === 1;
    const a = play(first, seed, p), z = play(!first, seed, p);
    const [rule, base] = first ? [a, z] : [z, a];
    const at = rule.moves.findIndex((m, k) => m !== base.moves[k]);
    console.log(JSON.stringify({ ...row, same: +(at < 0 && rule.moves.length === base.moves.length), base: base.out, rule: rule.out }));
  } catch (e) {
    console.log(JSON.stringify({ ...row, err: String(e).slice(0, 200) }));
  }
}
