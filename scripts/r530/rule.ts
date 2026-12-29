/**
 * R-530's throwaway rule, for whole games only (never merges): at the start of its turn, where beta's planned turn makes no run at a
 * facedown ice and the best such run is at HQ or R&D and priced 0 to -2, that run is the first click; beta plays the rest. Once a turn.
 * Everything it asks is asked on the Runner's own view (turnPlanner.ts runnerDecisionView): the price, and the planned turn, which is
 * beta's own turn played out on that view by a copy of the agent, the Corp's answers by a fresh Corp agent on the same guessed board.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { copy, C, hidden, L, T } from '../r524/lib';
const { isLegalAction } = C;
const TP: any = await import(`${process.cwd()}/srcnow/ai/turnPlanner.ts`);
export const viewOf = (s: any, agent: any): any => T.now.PR.agentDecision('runner', () => TP.runnerDecisionView(s, agent.runnerContext().memory));
/** The runs at a facedown ice, best first, priced on `s` (a view, or part 2's real board). */
export function priced(s: any, memory?: any) {
  return (Object.values(s.corp.servers) as any[]).filter(v => v.ice.some(hidden)).map(v => {
    const r = T.now.PR.agentDecision('runner', () => T.now.HV.inDecision(s, 'runner', () => T.now.RL.runLine(s, v.id, memory ? { memory } : {})));
    return { v: v.id as string, w: Number.isFinite(r.worth) ? (r.worth as number) : -999 };
  }).sort((a, b) => b.w - a.w);
}
/** Whether beta's own turn, played out on the view, runs at a facedown ice. */
export function playedOut(view: any, agent: any): boolean {
  const g: any = new L.GameRunner(structuredClone(view), { corp: T.now.A.createAgent('corp', 'normal'), runner: copy(T.now, 'runner', agent) });
  for (let i = 0; i < 400 && !g.state.winner && g.state.activePlayer === 'runner'; i++) {
    const b = g.state;
    if (!g.step()) break;
    const x = g.state;
    if (x.activeRun && !b.activeRun && b.corp.servers[x.activeRun.server]?.ice.some(hidden)) return true;
  }
  return false;
}
export const inBand = (p: { v: string; w: number } | undefined): boolean => !!p && (p.v === 'hq' || p.v === 'rd') && p.w < 0 && p.w > -2;
export const legal = (s: any, v: string): boolean => isLegalAction(structuredClone(s), { type: 'INITIATE_RUN', player: 'runner', targetServerId: v });
