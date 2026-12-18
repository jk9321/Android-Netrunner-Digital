/**
 * Who puts central ice down while an agenda waits (Corp coord 18:02Z; Jeff 17:52Z "is the central-first rule the
 * culprit?", 17:54Z "ice should follow what's at stake"). Whole games from a deal list (Normal v Normal). For every ice
 * the Corp installs on HQ, R&D or Archives in its main phase with an agenda in HQ: the goal's case on its decision view
 * (placement.ts gameplanGoal), who took the click (core.ts onDecided: goalStep, the look-ahead, the order's first, a
 * line step), the order section the install sat in (candidates.ts corpCandidates, asked with no held line; 'notInOrder'
 * when the order did not offer it: a look-ahead intake move; for bareCentral whether by cover 0 or the lethal guard), the central's stake (pools.ts stake: loss and points, with the ice's card leaving HQ), the agendas in
 * HQ and HQ's agenda risk (candidates.ts hqAgendaRisk), and the scoring remote's gap: its ice, short or not, and what the
 * agendas waiting in HQ would carry there (the largest steal loss among them, pointGain on the Runner's progress, the same
 * unit as stake's loss). One JSON line an install ("ice"), one a game ("game"). Measurement only: play is unchanged.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/who-ices.ts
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
import { coverOf, gameplanGoal, scoringShort } from '../../src/ai/corp/placement';
import { sameAction, scoringRemote } from '../../src/ai/corp/lines';
import { corpCandidates, hqAgendaRisk } from '../../src/ai/corp/candidates';
import { stake } from '../../src/ai/corp/pools';
import { pointGain, progress } from '../../src/ai/valueModel';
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
const CENTRAL = ['hq', 'rd', 'archives'];
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0;
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', f));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

function row(s: GameState, act: GameAction & { cardInstanceId: string; targetServerId: string }, by: string[]) {
  const v = corpDecisionView(structuredClone(s));
  return inCorp(v, () => {
    const to = act.targetServerId;
    const goal = gameplanGoal(v);
    const cands = corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false });
    const c = cands.find(x => sameAction(x.action, act as unknown as Record<string, unknown>));
    const cover = coverOf(v, to);
    const st = stake(v, to, { leaving: act.cardInstanceId });
    const sr = scoringRemote(v, true);
    const prog = progress(v, 'runner');
    const carry = Math.max(0, ...v.corp.hq.filter(isAgenda).map(a => pointGain(prog, cardDef(a).agenda_points ?? 0)));
    return {
      kind: 'ice', to, turn: v.turnNumber, case: goal?.kind ?? null, by, section: c?.section ?? 'notInOrder', place: c ? cands.indexOf(c) : null,
      bare: c?.section === 'bareCentral' ? (cover === 0 ? 'cover0' : 'lethal') : null, coverBefore: cover, iceBefore: v.corp.servers[to]?.ice.length ?? 0,
      stakeLoss: r3(st.loss), stakePoints: st.points, hqAgendas: v.corp.hq.filter(isAgenda).length, hqRisk: r3(hqAgendaRisk(v)),
      scoring: sr?.id ?? null, scoringIce: sr?.ice.length ?? 0, short: sr ? !!scoringShort(v) : null, carry: r3(carry),
      corpCredits: v.corp.credits, runnerCredits: v.runner.credits,
    };
  });
}

for (const [seed, corpName, runnerName] of deals) {
  const t0 = Date.now();
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let n = 0;
  withDiagnostics(d => {
    const decidedNow: string[] = [];
    d.onDecided = step => void decidedNow.push(step);
    for (let k = 0; k < 20000; k++) {
      const s = gr.state;
      if (s.winner) break;
      const main = isMain(s) && s.corp.hq.some(isAgenda);
      decidedNow.length = 0;
      if (!gr.step()) break;
      const act = gr.last as (GameAction & { cardInstanceId?: string; targetServerId?: string }) | undefined;
      if (!main || !act || act.type !== 'INSTALL_CARD' || !act.targetServerId || !CENTRAL.includes(act.targetServerId)) continue;
      const card = s.corp.hq.find(c => c.instanceId === act.cardInstanceId);
      if (!card || typeOf(card) !== 'ice') continue;
      n++;
      console.log(JSON.stringify({ seed, ...row(s, act as GameAction & { cardInstanceId: string; targetServerId: string }, [...decidedNow]) }));
    }
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, installs: n, secs: Math.round((Date.now() - t0) / 1000) }));
}
