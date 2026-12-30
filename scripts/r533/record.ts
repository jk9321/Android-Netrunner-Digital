/**
 * The free install read (Jeff 12-30): beta f5c2dbd1 (srcbase), one Runner list (runner=<id>) v the 12 open Corp lists, every move recorded, `per` deals a pairing. One JSON line a game.
 *   ARGS="runner=std-the-emerald-tablet from=<seed> per=22" SHARD=0/256
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const at = (m: string) => import(`${process.cwd()}/srcbase/${m}.ts`) as Promise<any>;
const [C, A, D, P, L] = await Promise.all(['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(at));
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), from = Number(arg('from')), per = Number(arg('per') ?? 2);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const runners = pool.filter(d => d.side === 'runner' && d.id === arg('runner')), corps = pool.filter(d => d.side === 'corp');
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => runners.flatMap((r, ri) => corps.map((c, ci) => ({ r, c, seed: from + i * 10000 + ri * 100 + ci }))));
for (const { r, c, seed } of jobs.filter((_, i) => i % of === k)) {
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, c, r)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') });
  const moves: any[] = [];
  while (!g.state.winner && moves.length < 6000 && g.step()) moves.push(g.last);
  console.log(JSON.stringify({ rec: 1, seed, corp: c.id, runner: r.id, winner: g.state.winner ?? '', why: g.state.winReason ?? '', score: [g.state.runner.score, g.state.corp.score], T: g.state.turnNumber, moves }));
}
