/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * R-561, measurement only (never merges): one look a turn at an open R&D. Whole games in pairs, today's AIs on both sides,
 * every open Standard Corp list against every open Runner list. Arm `look`: where R&D has no ice, its top card is one the Runner
 * hasn't seen and its own turn would end without a run there, the turn's last plain 1-credit or draw click is a run at R&D
 * instead, unless its own run price (the breach and the steal's own damage, not the look-ahead) stops short of the breach. Its own
 * turn is played out by a copy of the agent on the Runner's own view (runnerDecisionView), as in r530/rule.ts. A game where the rule never acts must be the base's, move for move. No src change.
 *   ARGS="from=<seed> per=19" SHARD=0/256
 */
import { activePrompt, createInitialGameState, executeAction, isLegalAction } from '../../src/core';
import { rdOddsMarks } from '../../src/core/engine/rdKnowledge';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { GameRunner } from '../../src/ai/playout';
import { agentDecision } from '../../src/ai/pricing';
import { runLine } from '../../src/ai/runner/runLine';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { clearBuildTargets } from '../../src/ai/valueModel';

const src = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string) => src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = +arg('from', '88900000'), per = +arg('per', '1'), max = +arg('max', '1e9');
const open = (side: string) => (STANDARD_POOL_DECKS as any[]).filter(d => d.side === side && !STANDARD_HELD_BACK.includes(d.id));
const kind = (id: string) => (id.startsWith('remote') ? 'remote' : id);

/** The Runner surely knows what the top card of R&D is (a mark on place 0 alone). */
const topSeen = (s: any) => rdOddsMarks(s).some(m => !m.n0 && m.lo === 0 && m.hi === 0);
const look = (s: any) => {
  const z = structuredClone(s);
  return agentDecision('runner', () => inDecision(z, 'runner', () => runLine(z, 'rd')));
};

/** The agent with what it remembers (r524/lib.ts copy). */
const copy = (a: any) => {
  const c: any = createAgent('runner', 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const plain = (a: any) => a?.type === 'GAIN_CREDIT' || a?.type === 'DRAW_CARD';
/** After its pick `a` the Runner's own turn still runs R&D, or has another plain click to swap. */
function later(s: any, a: any, agent: any): boolean {
  const view: any = structuredClone(agentDecision('runner', () => runnerDecisionView(s, agent.runnerContext().memory)));
  const g: any = new GameRunner(view, { corp: createAgent('corp', 'normal'), runner: copy(agent) });
  g.state = executeAction(view, a);
  for (let i = 0; i < 400 && !g.state.winner && g.state.activePlayer === 'runner'; i++) {
    const b = g.state;
    if (!g.step()) break;
    if (g.state.activeRun?.server === 'rd' && !b.activeRun) return true;
    if (g.last.player === 'runner' && !b.activeRun && plain(g.last) && !b.corp.servers.rd.ice.length && !topSeen(b)) return true;
  }
  return false;
}

function play(arm: 'base' | 'look', seed: number, corp: any, runner: any) {
  clearBuildTargets();
  const r: any = createAgent('runner', 'normal'), own = r.chooseAction.bind(r);
  const st = { chance: 0, later: 0, harm: 0, cred: 0, draw: 0, low: 0, last: 0 };
  let acted = -1;
  r.chooseAction = (s: any) => {
    const a = own(s);
    if (!plain(a) || s.activePlayer !== 'runner' || s.activeRun || activePrompt(s) || s.turnNumber === acted) return a;
    if (s.corp.servers.rd.ice.length || !s.corp.rd.length || topSeen(s)) return a;
    const run = { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' } as any;
    if (!isLegalAction(structuredClone(s), run)) return a;
    st.chance++;
    if (arm === 'base') return a;
    const p = look(s);
    if (!p.reaches || !((p.parts?.breach ?? 0) > 0)) { st.harm++; return a; }
    if (later(s, a, r)) { st.later++; return a; }
    acted = s.turnNumber;
    st[a.type === 'GAIN_CREDIT' ? 'cred' : 'draw']++;
    if (s.runner.grip.length <= 2) st.low++;
    if (s.runner.clicks === 1) st.last++;
    return run;
  };
  const g: any = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as any, { corp: createAgent('corp', 'normal'), runner: r });
  const moves: string[] = [], runs: Record<string, number> = {}, pts: Record<string, number> = {}, ms = { corp: 0, runner: 0 };
  let skip = 0, rdRun = false;
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state, t0 = performance.now();
    if (!g.step()) break;
    const n = g.state;
    ms[g.last.player as 'corp' | 'runner'] += performance.now() - t0;
    moves.push(JSON.stringify(g.last));
    if (n.activeRun && !b.activeRun) { const at = kind(n.activeRun.server); runs[at] = (runs[at] ?? 0) + 1; if (at === 'rd') rdRun = true; }
    if (n.runner.score > b.runner.score) { const at = b.activeRun ? kind(b.activeRun.server) : 'no run'; pts[at] = (pts[at] ?? 0) + n.runner.score - b.runner.score; }
    if (b.activePlayer === 'runner' && n.activePlayer === 'corp') { if (!b.corp.servers.rd.ice.length && !rdRun && !topSeen(b)) skip++; rdRun = false; }
  }
  const s = g.state;
  return { moves, out: { win: +(s.winner === 'runner'), dead: +/flatline/i.test(s.winReason ?? ''), done: +!!s.winner, why: s.winReason, rp: s.runner.score, cp: s.corp.score, T: s.turnNumber, runs, pts, skip, st, cms: Math.round(ms.corp), rms: Math.round(ms.runner) } };
}

const deals: any[] = [];
for (let k = 0; k < per; k++) for (const corp of open('corp')) for (const runner of open('runner')) deals.push({ corp, runner });
let done = 0;
for (let i = 0; i < deals.length; i++) {
  // i * 101 spreads a pairing's deals over the pieces (101 shares no factor with 256)
  if ((i * 101) % shards !== shard) continue;
  if (done++ >= max) break;
  const { corp, runner } = deals[i], seed = from + i, res: any = {};
  try {
    for (const arm of i % 2 ? (['look', 'base'] as const) : (['base', 'look'] as const)) res[arm] = play(arm, seed, corp, runner);
  } catch (e) { console.log(JSON.stringify({ seed, corp: corp.id, runner: runner.id, err: String(e).slice(0, 200) })); continue; }
  console.log(JSON.stringify({ seed, corp: corp.id, runner: runner.id, same: +(res.base.moves.join('|') === res.look.moves.join('|')), base: res.base.out, look: res.look.out }));
}
