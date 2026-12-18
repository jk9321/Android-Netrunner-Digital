/**
 * Leak count of the goal-driven Corp gameplan (Jeff 12-18 17:07Z "how does it decide which case it's in? ... more
 * intelligently handle that selection"; 17:12Z "out of reach, mostly no ice in hand ... sounds like a problem").
 * Whole games from a deal list (Normal v Normal). For each Corp turn, at its first main-phase decision with an agenda in
 * HQ: the goal's case (placement.ts gameplanGoal: met / reach / out) asked in the Corp's own frame on its decision view,
 * and for out of reach why: no ice in HQ, no scoring remote, flooded (3+ agendas in HQ), HQ ice that does not hold, an R&D
 * ice that would hold but is not expected (under one half), none in R&D that would. And whether the check is the cause:
 * the same walk (holdsBy) against today's Runner budget with no growth (grow 0), with HQ's ice, then with one R&D ice
 * that would hold added. Through the turn: ice installed by server (a central with the cover it had before, the scoring
 * remote, another remote, a new remote), draws, agenda installs into remotes, and who decided each click. At each Runner
 * turn: steals and where from. One JSON line a Corp turn ("turn"), a Runner turn with steals ("steal"), a game ("game").
 * Measurement only: play is unchanged (the probes run on copies, after the step).
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/leak.ts
 *   on CI: args deals=scripts/gameplan/g3-deals.json
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { coverOf, gameplanGoal, goalHorizon, holdsBy, scoringShort } from '../../src/ai/corp/placement';
import { scoringRemote, uniqueByCode } from '../../src/ai/corp/lines';
import { runnerTurnIncome } from '../../src/ai/nextTurnMoney';
import { noneFound, onePool } from '../../src/ai/hiddenPool';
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
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const isIce = (c: CardInstance) => typeOf(c) === 'ice';
const CENTRAL = ['hq', 'rd', 'archives'];
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0 && getLegalActions(s, 'corp').some(a => a.type === 'GAIN_CREDIT');
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', f));

/** The goal's case on the Corp's own decision view, and for out of reach its reasons and the no-growth checks. */
function probe(s: GameState) {
  const v = corpDecisionView(structuredClone(s));
  return inCorp(v, () => {
    const goal = gameplanGoal(v);
    if (!goal) return null;
    const agendas = v.corp.hq.filter(isAgenda);
    const hqIce = uniqueByCode(v.corp.hq.filter(isIce));
    const scoring = scoringRemote(v, true);
    const row: Record<string, unknown> = { kind: goal.kind, draws: goal.draws, gapIce: !!goal.ice, scoring: scoring?.id ?? null, scoringIce: scoring?.ice.length ?? 0, hqAgendas: agendas.length, hqIce: v.corp.hq.filter(isIce).length, rdIce: v.corp.rd.filter(isIce).length, rd: v.corp.rd.length };
    if (goal.kind !== 'out') return row;
    const horizon = goalHorizon(v, agendas);
    const grow = runnerTurnIncome(v);
    const rdCodes = onePool(v, 'corp').codes;
    const carriers = uniqueByCode(v.corp.rd.filter(isIce));
    const holding = carriers.filter(c => holdsBy(v, scoring, [c], horizon, grow));
    const marked = rdCodes.filter(code => holding.some(c => c.cardCode === code)).length;
    row.short = scoring ? !!scoringShort(v) : null;
    row.flooded = agendas.length >= 3;
    row.rdHolding = holding.length;
    row.rdChance = Math.round((1 - noneFound(rdCodes.length, marked, Math.min(rdCodes.length, 1))) * 1000) / 1000;
    row.horizon = horizon;
    row.grow = grow;
    // The check as the cause: the same walk with no growth, HQ's ice; then with one R&D ice that would hold (no growth)
    row.noGrow = !!holdsBy(v, scoring, hqIce, horizon, 0);
    row.noGrowPlusDraw = !!row.noGrow || carriers.some(c => holdsBy(v, scoring, [c], horizon, 0));
    return row;
  });
}

function serverClass(s: GameState, a: GameAction): string {
  const x = a as GameAction & { targetServerId?: string; asNewRemote?: boolean };
  if (x.asNewRemote || !x.targetServerId) return 'new';
  if (CENTRAL.includes(x.targetServerId)) return x.targetServerId;
  return inCorp(s, () => scoringRemote(s, true)?.id) === x.targetServerId ? 'scoring' : 'remote';
}

for (const [seed, corpName, runnerName] of deals) {
  const t0 = Date.now();
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let turn = -1;
  let cur: Record<string, unknown> & { ice: Record<string, number>; centralCover: number[]; decided: Record<string, number>; draws: number; agendaRemote: number; agendaIds: string[]; credits: number } | null = null;
  let met: number | null = null;
  const turns: Record<string, unknown>[] = [];
  withDiagnostics(d => {
    const decidedNow: string[] = [];
    d.onDecided = step => void decidedNow.push(step);
    const out = (row: Record<string, unknown> | null) => {
      if (!row) return;
      console.log(JSON.stringify(row));
      turns.push(row);
    };
    for (let n = 0; n < 20000; n++) {
      const s = gr.state;
      if (s.winner) break;
      if (s.activePlayer === 'corp' && s.phase === 'corp_turn' && s.turnNumber !== turn) {
        out(cur);
        turn = s.turnNumber;
        cur = { kind: 'turn', seed, turn, case: null, ice: {}, centralCover: [], decided: {}, draws: 0, agendaRemote: 0, agendaIds: [], credits: s.corp.credits, runnerCredits: s.runner.credits, hqIceStart: s.corp.hq.filter(isIce).length };
      }
      if (cur && cur.case === null && isMain(s) && s.corp.hq.some(isAgenda)) cur.case = probe(s);
      decidedNow.length = 0;
      const corpActs = s.activePlayer === 'corp' && s.phase === 'corp_turn' && !s.activeRun;
      if (!gr.step()) break;
      const a = gr.state;
      const act = gr.last;
      if (cur && corpActs && act) {
        for (const k of decidedNow) cur.decided[k] = (cur.decided[k] ?? 0) + 1;
        if (act.type === 'DRAW_CARD') cur.draws++;
        if (act.type === 'INSTALL_CARD') {
          const id = (act as { cardInstanceId?: string }).cardInstanceId;
          const card = s.corp.hq.find(c => c.instanceId === id);
          if (card && isIce(card)) {
            const k = serverClass(s, act);
            cur.ice[k] = (cur.ice[k] ?? 0) + 1;
            if (CENTRAL.includes(k)) cur.centralCover.push(inCorp(s, () => coverOf(s, k)));
          }
          if (card && isAgenda(card)) {
            cur.agendaRemote++;
            cur.agendaIds.push(card.instanceId);
          }
        }
      }
      // The turn's end: the goal met at the Corp's turn end (scoringShort null with a scoring remote)
      if (cur && s.activePlayer === 'corp' && a.activePlayer === 'runner') {
        const sr = inCorp(a, () => scoringRemote(a, true));
        cur.metAtEnd = !!sr && !inCorp(a, () => scoringShort(a));
        if (cur.metAtEnd && met === null) met = cur.turn as number;
        cur.hqIceEnd = a.corp.hq.filter(isIce).length;
        cur.hqAgendasEnd = a.corp.hq.filter(isAgenda).length;
      }
      const took = a.runner.scoreArea.filter(x => !s.runner.scoreArea.some(y => y.instanceId === x.instanceId));
      if (took.length) {
        const run = s.activeRun?.server;
        const from = run ? (CENTRAL.includes(run) ? run : 'remote') : 'other';
        for (const x of took) console.log(JSON.stringify({ kind: 'steal', seed, turn: a.turnNumber, corpTurn: turn, from, id: x.instanceId, contested: !!cur?.agendaIds.includes(x.instanceId), points: cardDef(x).agenda_points ?? 0 }));
      }
    }
    out(cur);
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, corpPts: s.corp.scoreArea.reduce((t, c) => t + (cardDef(c).agenda_points ?? 0), 0), runnerPts: s.runner.scoreArea.reduce((t, c) => t + (cardDef(c).agenda_points ?? 0), 0), firstMet: met, secs: Math.round((Date.now() - t0) / 1000) }));
}
