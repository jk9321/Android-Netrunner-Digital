/**
 * R-533 ruling 1: the search shortlist (runner/searchLine.ts). srcshort = the fix with the runAhead field, plus a measurement
 * at every search the Runner answers: all answers played out, and the best found by each way of choosing which four to play:
 * fix (board alone), F (runAhead; beta's order), A (board plus this turn's best run), B (each program's best first).
 * ARGS "per=<rounds a pairing> emerald=<rounds for Emerald> from=<seed>"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const at = `${process.cwd()}/srcshort`;
const [C, A, D, P, L, S] = (await Promise.all(['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/runner/searchLine'].map(m => import(`${at}/${m}.ts`)))) as any[];
const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const per = Number(arg('per') ?? 2), em = Number(arg('emerald') ?? 8), from = Number(arg('from') ?? 54000000);
const open = (side: string) => P.STANDARD_POOL_DECKS.filter((d: any) => d.side === side && !P.STANDARD_HELD_BACK.includes(d.id));
const SEARCH = ['Muse', 'Self-modifying Code', 'Simulchip'];
const jobs = open('runner').flatMap((runner: any, ri: number) => (SEARCH.some(c => runner.cards[c]) ? Array.from({ length: runner.id === 'std-the-emerald-tablet' ? em : per }, (_, i) => i).flatMap(i => open('corp').map((corp: any, ci: number) => ({ runner, corp, seed: from + i * 10000 + ri * 100 + ci }))) : [])).filter((_: any, i: number) => i % of === k);
for (const { runner, corp, seed } of jobs) {
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') });
  let n = 0;
  while (!g.state.winner && n++ < 3000) if (!g.step()) break;
  for (const row of S.shortRows.splice(0)) console.log(JSON.stringify({ search: 1, runner: runner.id, corp: corp.id, seed, ...row }));
  console.log(JSON.stringify({ game: 1, runner: runner.id, corp: corp.id, seed, winner: g.state.winner, euler: !!runner.cards.Euler }));
}
