/**
 * R-538's test: the Corp's picks on beta's Emerald games, beta's tree v the rule's (expected the same: the rule is the deciding
 * Runner's only). One of `every` Corp decisions. Measurement only.
 *   ARGS="from=59000000 per=2 every=3" SHARD=0/64
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = (t: string): Promise<any[]> => Promise.all(['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`${process.cwd()}/${t}/${m}.ts`)));
const [C, A, D, P, L] = await load('srcor'), [, N] = await load('srcr');
const arg = (k: string) => Number((process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1]);
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const pool = (P.STANDARD_POOL_DECKS as any[]).filter(d => !P.STANDARD_HELD_BACK.includes(d.id)), runner = pool.find(d => d.id === 'std-the-emerald-tablet');
const jobs = pool.filter(d => d.side === 'corp').flatMap((c, i) => Array.from({ length: arg('per') }, (_, j) => ({ c, seed: arg('from') + i * 100 + j })));
for (const { c, seed } of jobs.filter((_, i) => i % of === k)) {
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, c, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') });
  let picks = 0, differs = 0, at = 0;
  for (let n = 0; n < 6000 && !g.state.winner; n++) {
    const s = g.state;
    if (!g.step()) break;
    if (g.last.player !== 'corp' || at++ % arg('every')) continue;
    const [a, b] = [A, N].map(T => JSON.stringify(T.createAgent('corp', 'normal').chooseAction(structuredClone(s))));
    picks++;
    if (a !== b) differs++;
  }
  console.log(JSON.stringify({ game: 1, seed, corp: c.id, picks, differs }));
}
