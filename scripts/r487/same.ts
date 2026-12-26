/**
 * R-487 replay check: the Corp lists without on-score damage play move for move as on beta + R-489 (srcmid/). One JSON
 * line a deal, no moves; a held-back Runner list's line carries no name. ARGS="from=48310000 n=105" SHARD=0/256
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const [from, n] = [Number(arg('from', '48310000')), Number(arg('n', '105'))];
const load = async (at: string): Promise<any> => {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool: pool.STANDARD_POOL_DECKS };
};
const trees = [await load('srcmid'), await load('src')];
const CORPS = ['std-a-kingly-gift', 'std-butts-in-seats', 'std-high-speed-rail-3', 'std-myoshued-leogards', 'std-no-docs-allowed', 'std-still-no-targets', 'std-the-man-who-seeks'];
const runners = trees[0].pool.filter((d: any) => d.side === 'runner');
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami']);
for (let i = shard; i < n; i += shards) {
  const [corp, runner] = [CORPS[i % 7], runners[Math.floor(i / 7) % runners.length].id];
  const played = trees.map(T => {
    const deck = (id: string) => T.pool.find((d: any) => d.id === id);
    const s0 = { ...T.core.createInitialGameState(T.decks.deckGameSetup(from + i, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } };
    const g = new T.playout.GameRunner(s0, { corp: T.ai.createAgent('corp', 'normal'), runner: T.ai.createAgent('runner', 'normal') });
    const moves: string[] = [];
    const t0 = performance.now();
    for (let k = 0; k < 20000 && !g.state.winner && g.step(); k++) moves.push(JSON.stringify(g.last));
    return { moves, ms: Math.round(performance.now() - t0) };
  });
  const [a, b] = played.map(p => p.moves);
  const at = a.findIndex((m, k) => m !== b[k]);
  console.log(JSON.stringify({ seed: from + i, corp, ...(HELD.has(runner) ? { held: true } : { runner }), same: at < 0 && a.length === b.length, at, n: a.length, ms: played.map(p => p.ms) }));
}
