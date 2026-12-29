/**
 * R-524's fresh turns: beta (srcnow) plays each open Runner list v each open Corp list; from every Runner turn start with a facedown
 * ice on the board, the turn and the Corp's next one are played on three times from the same board, the Runner beta's, the loop's
 * (srcloop) and the flat .65 (srcflat), the Corp beta's in all three. The source game goes on as beta plays it, so its own turn is the
 * control: beta's arm must make the same moves. One line a board, every board printed. ARGS "from=<seed> per=<rounds>"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { copy, deal, deals, hidden, L, say, T, words } from './lib';
const ARMS = ['now', 'loop', 'flat'];
const facedown = (s: any) => (Object.values(s.corp.servers) as any[]).some(v => v.ice.some(hidden));
/** `s0` to the end of the Corp's next turn, the Runner tree n's, both agents with what they remember. */
function play(s0: any, n: string, from: any) {
  const g: any = new L.GameRunner(structuredClone(s0), { corp: copy(T.now, 'corp', from.corp), runner: copy(T[n], 'runner', from.runner) });
  const t0 = s0.turnNumber, moves: string[] = [], runs: any[] = [];
  let was = 'runner', steps = 0, own: any;
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state, live = b.activePlayer === 'runner' && b.turnNumber === t0;
    if (!g.step()) break;
    const x = g.state;
    if (live) {
      if (!b.priority?.holder) moves.push(words(b, g.last));
      const lines = x.log.slice(b.log.length).map((l: any) => l.message as string);
      if (x.activeRun && !b.activeRun) { const ice = b.corp.servers[x.activeRun.server]?.ice ?? []; runs.push({ at: x.activeRun.server, un: ice.filter(hidden).length, n: ice.length, cc: b.corp.credits, cr: b.runner.credits, ok: 0, jack: 0, pts: x.runner.score }); }
      const r = runs[runs.length - 1];
      if (r && b.activeRun || r && x.activeRun) { if (lines.some((l: string) => /^Run successful on/.test(l))) r.ok = 1; if (g.last?.type === 'JACK_OUT') r.jack = 1; }
    }
    if (x.activePlayer !== was) { if (was === 'runner') own = { r: x.runner.score, c: x.corp.score, cr: [x.runner.credits, x.corp.credits], grip: x.runner.grip.length }; else break; was = x.activePlayer; }
  }
  const x = g.state, [r0, c0] = [s0.runner.score, s0.corp.score];
  for (const r of runs) delete r.pts;
  return { r: x.runner.score - r0, c: x.corp.score - c0, own: own ? own.r - r0 : x.runner.score - r0, dead: +(x.winner === 'corp' && x.corp.score < 7), win: x.winner ?? '', cr: [x.runner.credits, x.corp.credits], grip: x.runner.grip.length, runs, moves, steps };
}
for (const d of deals) {
  const agents: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(deal(d), agents), who = { runner: d.runner.id, corp: d.corp.id, seed: d.seed };
  let steps = 0, last = -1, boards = 0, off = 0, open: any = null, real: string[] = [];
  const close = () => { if (open) { const same = JSON.stringify(open.now.moves) === JSON.stringify(real); if (!same) off++; for (const n of ['loop', 'flat']) open[n].same = +(JSON.stringify(open[n].moves) === JSON.stringify(open.now.moves)); for (const n of ARMS) if (n !== 'now' && open[n].same) delete open[n].moves; say({ ...open, control: +!same }); open = null; } };
  while (!g.state.winner && steps++ < 3000) {
    const s = g.state;
    if (s.activePlayer === 'runner' && s.turnNumber !== last && !s.activeRun && !s.pendingPrompts.length && !s.priority?.holder && s.runner.clicks > 0) {
      close(); last = s.turnNumber; real = [];
      if (facedown(s)) { boards++; const at = structuredClone(s), from = { corp: copy(T.now, 'corp', agents.corp), runner: copy(T.now, 'runner', agents.runner) }; open = { board: 1, ...who, t: s.turnNumber, clicks: s.runner.clicks, cr: [s.runner.credits, s.corp.credits], score: [s.runner.score, s.corp.score] }; for (const n of ARMS) open[n] = play(at, n, from); }
    }
    const b = g.state;
    if (!g.step()) break;
    if (open && b.activePlayer === 'runner' && b.turnNumber === open.t && !b.priority?.holder) real.push(words(b, g.last));
  }
  close();
  say({ game: 1, ...who, boards, off, winner: g.state.winner, t: g.state.turnNumber, steps });
}

