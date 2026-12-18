/**
 * Step 0 of the goal-driven Corp gameplan (Corp coordinator ruling 12-18 13:33Z, read-only). The goal: the scoring
 * remote holds on the Runner's next turn with the Corp's rez money then (placement.ts runnerTurnHold / scoringShort).
 * The rule under test files an agenda install as safe (line 3) only where its server holds after it
 * (agendaMove's hold test), and keeps today's steal-odds test (stealOdds < hqAgendaRisk) only while the goal is out
 * of reach: the scoring remote does not hold by next turn with no ice from HQ (reservedForAgenda's walk, `reserved` its own answer as a check; a new remote
 * with one HQ ice when there is no scoring remote). Today's play is unchanged: each counted Corp decision with an
 * agenda in HQ is read on its own board, then played as today.
 * One JSON line a decision ("dec"), a Corp turn ("turn"), an agenda that left HQ into a remote ("agenda", with its fate)
 * and a game ("game"). Measurement only.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/goal-step0.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { hqRunBreach } from '../../src/ai/evaluate';
import { scoringRemote, withIceInstalled } from '../../src/ai/board';
import { corpAssetRoots, reservedForAgenda, runnerTurnHold, scoringShort } from '../../src/ai/corp/placement';
import { serverHold } from '../../src/ai/corp/hold';
import { corpCreditsOnRunnerTurn, lineKeep } from '../../src/ai/corp/rezMoney';
import { nextTurnCredits, runnerTurnIncome } from '../../src/ai/nextTurnMoney';
import { rigCoverage } from '../../src/ai/evaluate';
import { uniqueByCode } from '../../src/ai/corp/lines';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1];
const deals = JSON.parse(readFileSync(dealsPath ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const jobs = deals.filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const num = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const serverOfCard = (s: GameState, id: string) => Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id))?.id;

/** candidates.ts hqAgendaRisk, copied (not exported): HQ's breach share plus Archives when the discard must take an agenda. */
function hqRisk(state: GameState): number {
  const hq = state.corp.hq;
  if (!hq.length) return 0;
  const { success, accesses } = hqRunBreach(state);
  const discarded = hq.length - state.corp.handSizeLimit - hq.filter(c => !isAgenda(c)).length;
  return success * accesses / hq.length + (discarded > 0 ? runSuccess(state, 'archives') : 0);
}

/**
 * The goal's state on this board: met now, reachable by next turn (and how), or out of reach. `reachProj`: the same,
 * with the Runner's budget grown by one more turn of earning (runnerTurnIncome) for the turn the Corp waits (an agenda
 * installed next turn sits through the Runner turn after next): the walk's hold margin must exceed that income.
 * Approximate: the margin is the one-run need less the budget, and a Runner that spends meanwhile grows less.
 */
function goal(state: GameState) {
  const agendas = state.corp.hq.filter(isAgenda);
  const scoring = scoringRemote(state, corpAssetRoots());
  const metNow = !!scoring && !scoringShort(state);
  const hqIce = state.corp.hq.filter(c => typeOf(c) === 'ice');
  const income = runnerTurnIncome(state);
  const floor = lineKeep(state, agendas);
  const horizon = nextTurnCredits(state, corpCreditsOnRunnerTurn(state), 0, 0) - floor;
  let by: string | null = null;
  let byProj: string | null = null;
  let margin: number | null = null;
  const tryHold = (board: GameState, server: string, credits: number, name: string) => {
    const h = serverHold(board, server, { when: 'runnerTurn', corpCredits: credits });
    if (!h.holds) return;
    if (!by) { by = name; margin = h.margin; }
    if (!byProj && h.margin > income) byProj = name;
  };
  if (scoring) {
    // reservedForAgenda's walk (it decides `by`; the projected walk reads the same boards): next turn's money alone, then each HQ ice
    tryHold(state, scoring.id, horizon, 'money');
    for (const ice of uniqueByCode(hqIce)) {
      if (by && byProj) break;
      tryHold(withIceInstalled(state, ice, scoring), scoring.id, horizon - scoring.ice.length, 'ice:' + cardDef(ice).title);
    }
  } else {
    // No scoring remote: a new remote with one ice from HQ (the same walk on an empty remote)
    for (const ice of uniqueByCode(hqIce)) {
      if (by && byProj) break;
      tryHold(withIceInstalled(state, ice, null), 'remote-placed', horizon, 'new:' + cardDef(ice).title);
    }
  }
  const reserved = !!reservedForAgenda(state);
  // The rig's ice coverage (public: installed breakers) and each HQ ice's subtypes against it
  const cov = rigCoverage(state, state.runner.rig.programs);
  const iceTypes = (c: CardInstance) => ['barrier', 'code gate', 'sentry'].filter(t => (cardDef(c).keywords ?? '').toLowerCase().includes(t));
  const hqIceCov = uniqueByCode(hqIce).map(c => ({ title: cardDef(c).title, types: iceTypes(c), covered: iceTypes(c).some(t => cov.covered.has(t)) }));
  return {
    scoring: scoring?.id ?? null, scoringIce: scoring?.ice.length ?? 0, scoringRezzed: scoring?.ice.filter(c => c.isRezzed).length ?? 0,
    metNow, reach: metNow || !!by, by, reserved, reachProj: metNow || !!byProj, byProj, margin: margin === null ? null : Number.isFinite(margin) ? num(margin) : 'inf', income: num(income),
    hqIce: hqIce.length, rigCovered: [...cov.covered], anyBreakers: cov.anyBreakers, hqIceCov,
  };
}

const actionKey = (a: GameAction) => JSON.stringify(a);
const describe = (s: GameState, a: GameAction | undefined) => {
  if (!a) return null;
  const x = a as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  const card = x.cardInstanceId ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(c => c.instanceId === x.cardInstanceId) : undefined;
  const where = x.asNewRemote ? 'new' : x.targetServerId ? (s.corp.servers[x.targetServerId]?.isRemote ? 'remote' : x.targetServerId) : undefined;
  return { type: a.type, card: card ? typeOf(card) : undefined, title: card ? cardDef(card).title : undefined, where, server: x.targetServerId };
};

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const placed = new Map<string, Record<string, unknown>>();
  let turnRow: Record<string, unknown> | null = null;
  withDiagnostics(d => {
    let order: { action: GameAction; line?: number; section?: string; behind?: boolean }[] | null = null;
    let decided: string | null = null;
    d.onOrder = (_view, ranked) => {
      if (!order) order = ranked.map(r => ({ action: r.action, line: r.line, section: (r as { section?: string }).section, behind: r.behind }));
    };
    d.onDecided = step => { decided = step; };
    for (let n = 0; n < 20000; n++) {
      const s = gr.state;
      if (s.winner) break;
      // A Corp turn starts: open its row
      if (s.activePlayer === 'corp' && (!turnRow || turnRow.t !== s.turnNumber)) {
        if (turnRow) console.log(JSON.stringify(turnRow));
        const g = s.corp.hq.some(isAgenda) ? inDecision(s, 'corp', () => goal(s)) : null;
        turnRow = { kind: 'turn', seed, corp: corpName, t: s.turnNumber, hqAgendas: s.corp.hq.filter(isAgenda).length, goal: g, iceTo: { central: 0, scoring: 0, otherRemote: 0, newRemote: 0 }, agendaInstalls: 0 };
      }
      const main = s.activePlayer === 'corp' && !activePrompt(s) && s.corp.clicks > 0 && s.corp.hq.some(isAgenda);
      order = null;
      decided = null;
      if (!gr.step()) break;
      const a = gr.last;
      const after = gr.state;
      if (s.activePlayer === 'corp' && a?.type === 'INSTALL_CARD' && turnRow) {
        const x = a as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
        const card = s.corp.hq.find(c => c.instanceId === x.cardInstanceId);
        if (card && typeOf(card) === 'ice') {
          const sc = scoringRemote(s, false)?.id;
          const k = x.asNewRemote ? 'newRemote' : !s.corp.servers[x.targetServerId!]?.isRemote ? 'central' : x.targetServerId === sc ? 'scoring' : 'otherRemote';
          (turnRow.iceTo as Record<string, number>)[k]++;
        }
        if (card && isAgenda(card)) turnRow.agendaInstalls = (turnRow.agendaInstalls as number) + 1;
      }
      if (!main || !order || !a) continue;
      // Read the decision's board in the Corp's frame
      const row = inDecision(s, 'corp', () => {
        const g = goal(s);
        const risk = hqRisk(s);
        const outOfReach = !g.reach;
        const agendaCands = (order as { action: GameAction; line?: number; section?: string }[]).map((r, i) => ({ r, i })).filter(({ r }) => {
          if (r.action.type !== 'INSTALL_CARD') return false;
          const c = s.corp.hq.find(h => h.instanceId === (r.action as { cardInstanceId?: string }).cardInstanceId);
          return !!c && isAgenda(c);
        }).map(({ r, i }) => {
          const aft = executeAction(s, r.action);
          const id = (r.action as { cardInstanceId: string }).cardInstanceId;
          const server = serverOfCard(aft, id);
          const holds = server ? runnerTurnHold(s, server, s.corp.credits - aft.corp.credits, aft).holds : false;
          const steal = server ? stealOdds(aft, server) : 1;
          const today = holds || steal < risk;
          const goalRule = holds || (outOfReach && steal < risk);
          return { rank: i, line: r.line, section: r.section, where: describe(s, r.action)?.where, scoringTarget: server === g.scoring, holds, steal: num(steal), today, goalRule, key: actionKey(r.action) };
        });
        const pickKey = actionKey(a);
        const pickAgenda = agendaCands.find(c => c.key === pickKey) ?? null;
        // What the order would put first once the demoted installs leave the safe section: the first candidate that is not a demoted agenda install
        const demoted = new Set(agendaCands.filter(c => c.today && !c.goalRule).map(c => c.key));
        const altIdx = demoted.size ? (order as { action: GameAction }[]).findIndex(r => !demoted.has(actionKey(r.action))) : -1;
        const alt = altIdx >= 0 ? { rank: altIdx, section: (order as { section?: string }[])[altIdx].section, ...describe(s, (order as { action: GameAction }[])[altIdx].action) } : null;
        // The gap-closing ice install on the scoring remote (or a new remote), if the order has one: its rank
        const iceStep = (order as { action: GameAction; section?: string }[]).findIndex(r => {
          const dd = describe(s, r.action);
          return dd?.type === 'INSTALL_CARD' && dd.card === 'ice' && (g.scoring ? dd.server === g.scoring : dd.where === 'new');
        });
        const orderIce = iceStep >= 0 ? describe(s, (order as { action: GameAction }[])[iceStep].action)?.title : null;
        return {
          kind: 'dec', seed, corp: corpName, t: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, runnerCredits: s.runner.credits, hqAgendas: s.corp.hq.filter(isAgenda).length, hqRisk: num(risk), goal: g,
          by: decided, pick: describe(s, a), pickAgenda: pickAgenda ? { ...pickAgenda, key: undefined } : null,
          cands: agendaCands.map(c => ({ ...c, key: undefined })), changed: !!pickAgenda && pickAgenda.today && !pickAgenda.goalRule, anyDemoted: demoted.size, alt, iceStepRank: iceStep, orderIce, orderLen: (order as unknown[]).length,
        };
      });
      console.log(JSON.stringify(row));
      // Track the agenda the pick installed
      if (row.pickAgenda) {
        const id = (a as { cardInstanceId: string }).cardInstanceId;
        placed.set(id, { kind: 'agenda', seed, corp: corpName, t: s.turnNumber, id, title: cardDef(s.corp.hq.find(c => c.instanceId === id)!).title, cls: row.pickAgenda.holds ? 'hold' : row.pickAgenda.today ? (row.goal.reach ? 'stealOnlyReach' : 'stealOnlyOut') : 'unsafe', steal: row.pickAgenda.steal, hqRisk: row.hqRisk, by: row.by, server: serverOfCard(after, id), scoringTarget: row.pickAgenda.scoringTarget });
      }
    }
    if (turnRow) console.log(JSON.stringify(turnRow));
  });
  const end = gr.state;
  const runnerGot = new Map(end.runner.scoreArea.map(c => [c.instanceId, c]));
  const corpGot = new Set(end.corp.scoreArea.map(c => c.instanceId));
  for (const [id, row] of placed) console.log(JSON.stringify({ ...row, fate: corpGot.has(id) ? 'scored' : runnerGot.has(id) ? 'stolen' : end.corp.archives.some(c => c.instanceId === id) ? 'archives' : 'board' }));
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: end.winner, turns: end.turnNumber, corpPts: end.corp.scoreArea.reduce((x, c) => x + (cardDef(c).agenda_points ?? 0), 0), runnerPts: end.runner.scoreArea.reduce((x, c) => x + (cardDef(c).agenda_points ?? 0), 0) }));
}
