/**
 * Ice-follows-stake pair (fixes/corp-gameplan-1217/ice-follows-stake-plan.md; Corp coord 12-18 22:39Z): whole games from
 * the deal list, Normal Corp v Normal Runner, play unchanged (measurement only). One JSON line a game (winner, points,
 * agendas scored and stolen, and the stolen ones by where the run was: hq, rd, archives, remote, other) and one a Corp turn: credit clicks, credits from goalStep, draws, ice installed from HQ,
 * ice installed on a central, the goal at its first main decision (gameplanGoal: met/reach/out; null with no agenda in
 * HQ) and HQ's agendas then, credits at its start and end, and rezGap (the scoring remote's unrezzed ice cost less the Corp's credits at the end of
 * the turn: above 0 = rez-short).
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/stake-pair.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { scoringRemote } from '../../src/ai/corp/lines';
import { gameplanGoal } from '../../src/ai/corp/placement';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const pts = (area: CardInstance[]) => area.reduce((k, c) => k + (cardDef(c).agenda_points ?? 0), 0);

for (const [seed, corpName, runnerName] of deals) {
  const t0 = Date.now();
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let turn: { turn: number; credit: number; creditByGoal: number; draw: number; ice: number; iceCentral: number; startCredits: number; goal: string | null; hqAgendasStart: number } | null = null;
  const closeTurn = (b: GameState) => {
    if (!turn) return;
    const sr = scoringRemote(b, true);
    const rezDue = (sr?.ice ?? []).filter(c => !c.isRezzed).reduce((n, c) => n + (cardDef(c).cost ?? 0), 0);
    console.log(JSON.stringify({ kind: 'turn', seed, ...turn, endCredits: b.corp.credits, rezGap: rezDue - b.corp.credits, hqAgendas: b.corp.hq.filter(c => typeOf(c) === 'agenda').length }));
    turn = null;
  };
  const stolenAt: Record<string, number> = { hq: 0, rd: 0, archives: 0, remote: 0, other: 0 };
  withDiagnostics(d => {
    let last = '';
    d.onDecided = step => void (last = step);
    for (let k = 0; k < 20000; k++) {
      if (gr.state.winner) break;
      const before = gr.state;
      last = '';
      if (!gr.step()) break;
      const act = gr.last as { type: string; player?: string; cardInstanceId?: string } | undefined;
      if (before.activePlayer === 'corp' && before.phase === 'corp_turn' && !turn) turn = { turn: before.turnNumber, credit: 0, creditByGoal: 0, draw: 0, ice: 0, iceCentral: 0, startCredits: before.corp.credits, goal: null, hqAgendasStart: 0 };
      // The goal at the turn's first main-phase decision (gameplanGoal on the Corp's view; null: no agenda in HQ)
      if (turn && turn.goal === null && turn.hqAgendasStart === 0 && before.activePlayer === 'corp' && before.phase === 'corp_turn' && !activePrompt(before) && !before.activeRun && before.corp.clicks > 0) {
        turn.hqAgendasStart = before.corp.hq.filter(c => typeOf(c) === 'agenda').length;
        if (turn.hqAgendasStart) turn.goal = asSide('corp', () => inDecision(before, 'corp', () => gameplanGoal(corpDecisionView(structuredClone(before)))?.kind ?? null));
      }
      if (turn && act && act.player === 'corp') {
        if (act.type === 'GAIN_CREDIT') { turn.credit++; if (last === 'goalStep') turn.creditByGoal++; }
        if (act.type === 'DRAW_CARD') turn.draw++;
        if (act.type === 'INSTALL_CARD' && before.corp.hq.some(c => c.instanceId === act.cardInstanceId && typeOf(c) === 'ice')) { turn.ice++; if (['hq', 'rd', 'archives'].includes(String((act as { targetServerId?: string }).targetServerId))) turn.iceCentral++; }
      }
      const took = gr.state.runner.scoreArea.filter(c => typeOf(c) === 'agenda' && !before.runner.scoreArea.some(o => o.instanceId === c.instanceId)).length;
      if (took) {
        const at = before.activeRun?.server ?? 'other';
        stolenAt[['hq', 'rd', 'archives'].includes(at) ? at : before.corp.servers[at] ? 'remote' : 'other'] += took;
      }
      if (turn && gr.state.activePlayer === 'runner') closeTurn(gr.state);
    }
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, corpPts: pts(s.corp.scoreArea), runnerPts: pts(s.runner.scoreArea), scored: s.corp.scoreArea.filter(c => typeOf(c) === 'agenda').length, stolen: s.runner.scoreArea.filter(c => typeOf(c) === 'agenda').length, stolenAt, secs: Math.round((Date.now() - t0) / 1000) }));
}
