/**
 * R-530: does the rule (rule.ts) act on the boards part 2 forced a run on? Part 2's games replayed; at every Runner turn start whose best
 * run at a facedown ice is at HQ or R&D and priced 0 to -2 (on the real board, as part 2 asked, or on the Runner's view, as the rule asks):
 * what the turn then did, what the kept plan of the first pick says, and what the turn played out on the view says.
 * ARGS "from=53200000 per=1 skip=<n>"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { C, deal, deals, hidden, L, say, T } from '../r524/lib';
import { inBand, legal, playedOut, priced, viewOf } from './rule';
for (const d of deals) {
  const agents: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(deal(d), agents);
  let last = -1, row: any = null, steps = 0, msRule = 0;
  const t0 = performance.now(), out = () => { if (row) say(row); row = null; };
  while (!g.state.winner && steps++ < 4000) {
    const s = g.state;
    let first = false;
    if (s.activePlayer === 'runner' && s.turnNumber !== last && !s.activeRun && !s.pendingPrompts.length && !s.priority?.holder && s.runner.clicks > 0) {
      out(); last = s.turnNumber;
      const at = performance.now(), view = viewOf(s, agents.runner), real = priced(structuredClone(s))[0], seen = priced(view, agents.runner.runnerContext().memory)[0];
      if (inBand(real) || inBand(seen)) { row = { start: 1, seed: d.seed, t: s.turnNumber, real, seen, legal: legal(s, seen.v), out: +playedOut(view, agents.runner), plan: 0, turn: 0 }; first = true; }
      msRule += performance.now() - at;
    }
    const b = g.state;
    if (!g.step()) break;
    const x = g.state;
    if (first) {
      // The first pick and the line the planner kept behind it: a run click at a server with a facedown ice, or a run event
      const m = agents.runner.planMemory, all = [g.last, ...m.line.map((l: any) => l.action)];
      row.plan = +(!!m.steal?.line || all.some((a: any) => (a.type === 'INITIATE_RUN' ? b.corp.servers[a.targetServerId]?.ice.some(hidden) : a.type === 'PLAY_OPERATION_OR_EVENT' && C.hasKeyword(C.findCardAnywhere(b, a.cardInstanceId), 'run'))));
    }
    if (row && b.activePlayer === 'runner' && b.turnNumber === row.t && x.activeRun && !b.activeRun && b.corp.servers[x.activeRun.server]?.ice.some(hidden)) row.turn = 1;
  }
  out();
  say({ game: 1, seed: d.seed, winner: g.state.winner, t: g.state.turnNumber, ms: Math.round(performance.now() - t0), msRule: Math.round(msRule) });
}
