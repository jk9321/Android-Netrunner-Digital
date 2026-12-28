/** Board 460589-t2 under both trees, 8 seeds, to the end of the Corp's next turn: the first plays, points, deaths, credits. Then the clock: both trees asked on the same decisions of a few games. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import boards from '../../tests/fixtures/steal-lines.json';
const load = async (at: string): Promise<any> => ({ C: await import(`../../${at}/core/index`), A: await import(`../../${at}/ai/index`), L: await import(`../../${at}/ai/playout`), D: await import(`../../${at}/data/decks`), P: await import(`../../${at}/data/testDecks/standardPool`) });
const T: any = { base: await load('src'), new: await load('srcnew') }, { C } = T.base;
if (!process.env.TIME) for (const n of ['base', 'new']) for (let q = 0; q < 8; q++) {
  const s: any = structuredClone((boards as any)['460589-t2'].state); s.stops = { corp: 'ai', runner: 'ai' }; s.id += '-v' + q; const t = s.turnNumber;
  const g = new T.base.L.GameRunner(s, { corp: T.base.A.createAgent('corp', 'normal'), runner: T[n].A.createAgent('runner', 'normal') }), N = (st: any, i: any) => { const c = i && C.findCardAnywhere(st, i); return c ? C.cardDef(c).title : ''; }, m: string[] = []; let left = false;
  while (!g.state.winner) { const b: any = g.state; if (b.activePlayer === 'corp') left = true; else if (left) break; if (!g.step()) break; if (g.last.player === 'runner' && b.activePlayer === 'runner' && b.turnNumber === t && !['CONTINUE_RUN', 'RESOLVE_PROMPT', 'END_TURN'].includes(g.last.type)) m.push(g.last.type.replace(/_.*/, '') + ' ' + (N(b, g.last.cardInstanceId) || g.last.targetServerId || '')); }
  const x: any = g.state; console.log(n, q, 'pts', x.runner.score - s.runner.score, 'corp', x.corp.score - s.corp.score, 'dead', x.winner ?? '-', 'cr', x.runner.credits, 'grip', x.runner.grip.length, m.join(' | '));
} else {
  const [from, count] = process.env.TIME.split(':').map(Number), pool = T.base.P.STANDARD_POOL_DECKS.filter((d: any) => !T.base.P.STANDARD_HELD_BACK.includes(d.id)), corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
  const ms: any = { runner: { base: 0, new: 0 }, corp: { base: 0, new: 0 } }; let n = 0;
  for (let i = 0; i < count; i++) { const seed = from + i, g = new T.base.L.GameRunner({ ...C.createInitialGameState(T.base.D.deckGameSetup(seed, corps[(i * 5 + from) % corps.length], runners[(i * 7 + from) % runners.length])), stops: { corp: 'ai', runner: 'ai' } }, { corp: T.base.A.createAgent('corp', 'normal'), runner: T.base.A.createAgent('runner', 'normal') });
    const side: any = { base: { corp: T.base.A.createAgent('corp', 'normal'), runner: T.base.A.createAgent('runner', 'normal') }, new: { corp: T.new.A.createAgent('corp', 'normal'), runner: T.new.A.createAgent('runner', 'normal') } };
    while (!g.state.winner) { const s: any = g.state, w = C.actingSide(s); if (w && !(s.priority && s.priority.holder && s.priority.holder !== s.activePlayer) && n++ >= 0) for (const a of n % 2 ? ['base', 'new'] : ['new', 'base']) { const c = structuredClone(s), t0 = performance.now(); try { side[a][w].chooseAction(c); } catch { /* counted as asked */ } ms[w][a] += performance.now() - t0; } if (!g.step()) break; } }
  console.log(JSON.stringify({ from, n, ms }));
}
