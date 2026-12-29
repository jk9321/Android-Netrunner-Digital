/** R-530: a turn played on by beta from its start, on its own or with a run forced as the first click; and the price beta puts on that run. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { copy, C, hidden, L, T } from '../r524/lib';
const { isLegalAction } = C;
/** Beta's price of a click run at server `v` now (runner/walkWorth.ts endWorth, the best line's). */
export function priceOf(s: any, v: any) {
  const r = T.now.PR.agentDecision('runner', () => { const z = structuredClone(s); return T.now.HV.inDecision(z, 'runner', () => T.now.RL.runLine(z, v.id)); });
  return { v: v.id, w: Number.isFinite(r.worth) ? r.worth : -999, in: +!!r.reaches, un: v.ice.filter(hidden).length, n: v.ice.length, root: v.isRemote ? v.root.length : -1, legal: +isLegalAction(structuredClone(s), { type: 'INITIATE_RUN', player: 'runner', targetServerId: v.id }) };
}
/** Played from `at` to the end of the Corp's next turn and of two more turns of each side; `server`: a run there first. What stood at each of the two ends. */
export function force(at: any, from: any, server: string | null) {
  const g: any = new L.GameRunner(structuredClone(at), { corp: copy(T.now, 'corp', from.corp), runner: copy(T.now, 'runner', from.runner) });
  const t0 = at.turnNumber, runs: any[] = [], ends: any[] = [];
  let was = 'runner', corpTurns = 0, steps = 0, first = server;
  while (!g.state.winner && steps++ < 4000) {
    const b = g.state;
    if (first) { g.apply({ type: 'INITIATE_RUN', player: 'runner', targetServerId: first }); first = null; } else if (!g.step()) break;
    const x = g.state;
    if (b.activePlayer === 'runner' && b.turnNumber === t0) {
      if (x.activeRun && !b.activeRun) runs.push({ at: x.activeRun.server, un: b.corp.servers[x.activeRun.server]?.ice.filter(hidden).length ?? 0, ok: 0, jack: 0, pts: 0, was: b.runner.score });
      const r = runs[runs.length - 1];
      if (r && (b.activeRun || x.activeRun)) { if (x.log.slice(b.log.length).some((l: any) => /^Run successful on/.test(l.message))) r.ok = 1; if (g.last?.type === 'JACK_OUT') r.jack = 1; r.pts = x.runner.score - r.was; }
    }
    if (x.activePlayer !== was) { if (was === 'corp') { corpTurns++; if (corpTurns === 1 || corpTurns === 3) ends.push(x); if (corpTurns === 3) break; } was = x.activePlayer; }
  }
  while (ends.length < 2) ends.push(g.state);
  return { runs, ends };
}
/** The two ends as numbers, from the board it began on. */
export const sum = (at: any, p: ReturnType<typeof force>) => ({ runs: p.runs.map(r => ({ at: r.at, un: r.un, ok: r.ok, jack: r.jack, pts: r.pts })), ends: p.ends.map(x => ({ r: x.runner.score - at.runner.score, c: x.corp.score - at.corp.score, cr: [x.runner.credits, x.corp.credits], grip: x.runner.grip.length, rig: x.runner.rig.programs.length + x.runner.rig.hardware.length + x.runner.rig.resources.length, tags: x.runner.tags, dead: +(x.winner === 'corp' && x.corp.score < 7), win: x.winner ?? '' })) });
