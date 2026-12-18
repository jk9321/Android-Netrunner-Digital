/**
 * Why the Corp holds (Jeff 19:22Z: "What would be valued over using the remote?"): the fork check's games (fork.ts: a
 * saved game's board at ATS, re-dealt by SEED, Normal v Normal), and for each Corp turn that starts its main phase with an
 * agenda in HQ and an iced remote with no agenda in its root, and in which no agenda is installed into a remote, the first
 * such decision of the turn: the pick, the best agenda install into an iced remote among the look-ahead's candidates
 * (its value against the pick's, the planner's own numbers), and the same two lines played out with no Runner turn after
 * them (the end board's leaf alone), so the gap splits into the end board's part and the imagined Runner's part. When
 * no such install was a candidate: whether the order had it (section, place) or not. One JSON line a turn ("hold") and
 * one a game ("game"). Measurement only: play is unchanged (the extra playouts run after the decision on a copy).
 * Each held turn also lists the assets in the iced remotes' roots (the ones an agenda install would trash, 8.5.6a): the
 * card, rezzed, its counters, profiled and unique, its price on that board (corpCardValue) and its listed keep, the copies
 * in HQ and left in R&D, and the turn it went in against the turn the first agenda now in HQ arrived. Held turns carry
 * `big` (the big-rig cell, cells.ts) and each game line the cell's per-turn tally (`cells`, `bigFrom`).
 *   SHARD=0/2 npx vite-node scripts/gameplan/why-hold.ts   (GAME, ATS, SEEDS as fork.ts)
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 ...    (whole games from the deal list: [seed, corp deck, runner deck];
 *   on CI: args deals=scripts/gameplan/g3-deals.json; the list is beta f377b99b's g3 base, run 50063763509)
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { shuffleInPlace, createRng } from '../../src/core/rng';
import { deckGameSetup } from '../../src/data/decks';
import { HeuristicCorpAI, createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { withPricing } from '../../src/ai/pricing';
import { PlannerAI, corpDecisionView, playout } from '../../src/ai/turnPlanner';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { serverHold } from '../../src/ai/corp/hold';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { corpBoardValue, corpCardValue, hqAgendasExposure, sideStrength } from '../../src/ai/evaluate';
import { corpKeepValue } from '../../src/ai/cardValues';
import { profileOf } from '../../src/ai/cardProfiles';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import type { CardInstance } from '../../src/core';
import { CellTrack, bigRig } from './cells';
import { applyPlanOff } from '../../src/ai/synergy';

// Leave-one-out arms: PLAN_OFF as ai-script's plan_off input gives it (synergy.ts applyPlanOff; empty = no change)
applyPlanOff(process.env.PLAN_OFF ?? '');

const saved = JSON.parse(readFileSync(process.env.GAME ?? 'tests/fixtures/human-games/report-114.json', 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
const ats = (process.env.ATS ?? '104,162,248').split(',').map(Number);
const seeds = process.env.SEEDS ? process.env.SEEDS.split(',').map(Number) : Array.from({ length: 20 }, (_, i) => i + 1);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1];
const deals = dealsPath ? (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]) : null;
const jobs: { at: number; seed: number; deal?: [number, string, string] }[] = (deals ? deals.map(d => ({ at: -1, seed: d[0], deal: d })) : ats.flatMap(at => seeds.map(seed => ({ at, seed })))).filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const num = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

function boardAt(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}
/** Remotes with ice and no agenda in the root: open (nothing in it) or holding an asset (an agenda there trashes it, 8.5.6a). */
const icedRemotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length > 0 && !v.root.some(isAgenda));
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0 && getLegalActions(s, 'corp').some(a => a.type === 'GAIN_CREDIT');
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string };
const agendaInto = (s: GameState, a: GameAction, servers: Set<string>): a is Install =>
  a.type === 'INSTALL_CARD' && !!a.targetServerId && servers.has(a.targetServerId) && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && isAgenda(c));
const title = (s: GameState, a: GameAction) => {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(k => k.instanceId === id) : undefined;
  const to = (a as { targetServerId?: string; asNewRemote?: boolean }).targetServerId ?? ((a as { asNewRemote?: boolean }).asNewRemote ? 'new' : '');
  return a.type + (c ? ' ' + cardDef(c).title : '') + (to ? ' ->' + to : '');
};

/** The two lines with no Runner turn after them: the end board's leaf and the end board. */
function noReply(s: GameState, a: GameAction) {
  const view = corpDecisionView(structuredClone(s));
  const rollout = new HeuristicCorpAI({ planner: false });
  const ai: PlannerAI = { rank: x => rollout.rankMainActions(x), answer: x => rollout.chooseAction(x) };
  const ends: { state?: GameState } = {};
  const value = inDecision(view, 'corp', () => withPricing({ frozen: true }, () => playout(view, 'corp', a, ai, [], ends)));
  const end = ends.state;
  // The leaf's parts on the end board (the Corp's frame): its board (servers and what sits in them), HQ's agenda exposure, the whole
  const parts = end && !end.winner ? inDecision(end, 'corp', () => withPricing({ frozen: true }, () => ({ board: num(corpBoardValue(end, 'corp')), hqExposure: num(hqAgendasExposure(end, 'corp')), corp: num(sideStrength(end, 'corp', 'corp')), runner: num(sideStrength(end, 'runner', 'corp')) }))) : null;
  return { value, credits: end?.corp.credits ?? null, hqAgendas: end ? end.corp.hq.filter(isAgenda).length : null, parts };
}

/** One asset in an iced remote's root that an agenda install there would trash (8.5.6a), with what prices it. */
function assetRow(s: GameState, server: string, c: CardInstance, since: number, firstAgenda: number) {
  const def = cardDef(c);
  const copies = (cards: readonly CardInstance[]) => cards.filter(x => x.cardCode === c.cardCode).length;
  const price = inDecision(s, 'corp', () => withPricing({ frozen: true }, () => corpCardValue(c, s, 'corp')));
  return {
    server, title: def.title, rezzed: c.isRezzed, counters: c.tokens ?? {}, advanced: c.advancementCounters ?? 0,
    profiled: !!profileOf(c.cardCode), unique: !!def.uniqueness, price: num(price), listed: num(corpKeepValue(c.cardCode)),
    hqCopies: copies(s.corp.hq), rdCopies: copies(s.corp.rd), installedTurn: since, firstAgendaTurn: firstAgenda, before: since < firstAgenda,
  };
}

for (const { at, seed, deal } of jobs) {
  let s0: GameState;
  if (deal) s0 = createInitialGameState(deckGameSetup(seed, deckNamed(deal[1]) as never, deckNamed(deal[2]) as never));
  else {
    s0 = structuredClone(boardAt(at));
    const rng = createRng(seed * 7919 + at);
    shuffleInPlace(rng, s0.corp.rd);
    shuffleInPlace(rng, s0.runner.stack);
    s0.rng = rng;
  }
  // When each root card went into a remote and each agenda reached HQ (Corp turn numbers), for the blocking-asset columns
  const rootSince = new Map<string, number>();
  const hqSince = new Map<string, number>();
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let pending: Record<string, unknown> | null = null;
  const track = new CellTrack();
  let turn = -1, recorded = false, used = false, qualified = 0, holds = 0;
  const t0 = Date.now();
  // The goal pair's extra counts (goal-plan.md checks): who took each counted Corp click, the goal's tallies (arm only),
  // and at each Corp turn end the turns with no ice in HQ, the ice by server class and the remotes' rezzed share
  const decided: Record<string, number> = {};
  const ends = { n: 0, noHqIce: 0, centralIce: 0, remoteIce: 0, remoteRezzed: 0 };
  let goalTally: unknown = null;
  withDiagnostics(d => {
    d.onDecided = step => { decided[step] = (decided[step] ?? 0) + 1; };
    goalTally = (d as unknown as Record<string, unknown>).goal ?? null;
    let seen: { values: number[]; actions: GameAction[] } | null = null;
    d.onCandidates = (side, values, actions) => {
      if (side === 'corp' && !seen) seen = { values: [...values], actions: [...actions] };
    };
    // A held turn is written once the turn is over, and only if no agenda went into a remote in it
    const flush = () => {
      if (pending && !used) console.log(JSON.stringify(pending));
      pending = null;
    };
    for (let n = 0; n < 20000; n++) {
      const s = gr.state;
      if (s.winner) break;
      if (s.activePlayer === 'corp' && s.turnNumber !== turn) {
        flush();
        turn = s.turnNumber;
        recorded = false;
        used = false;
      }
      for (const v of Object.values(s.corp.servers)) for (const c of v.root) if (!rootSince.has(c.instanceId)) rootSince.set(c.instanceId, s.turnNumber);
      for (const c of s.corp.hq) if (isAgenda(c) && !hqSince.has(c.instanceId)) hqSince.set(c.instanceId, s.turnNumber);
      const remotes = new Set(icedRemotes(s).map(v => v.id));
      const ask = !recorded && isMain(s) && remotes.size > 0 && s.corp.hq.some(isAgenda);
      seen = null;
      const remoteAgendas = (x: GameState) => Object.values(x.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(isAgenda).map(c => c.instanceId);
      const before = new Set(remoteAgendas(s));
      if (!gr.step()) break;
      const a = gr.state;
      track.step(s, a, gr.last);
      if (s.activePlayer === 'corp' && a.activePlayer === 'runner') {
        ends.n++;
        if (!a.corp.hq.some(c => cardDef(c).type_code === 'ice')) ends.noHqIce++;
        for (const v of Object.values(a.corp.servers)) {
          if (v.isRemote) { ends.remoteIce += v.ice.length; ends.remoteRezzed += v.ice.filter(c => c.isRezzed).length; } else ends.centralIce += v.ice.length;
        }
      }
      if (s.activePlayer === 'corp' && remoteAgendas(a).some(id => !before.has(id))) used = true;
      if (!ask) continue;
      recorded = true;
      qualified++;
      const pick = gr.last!;
      if (used) continue;
      holds++;
      const got = seen as { values: number[]; actions: GameAction[] } | null;
      const iced = [...remotes].map(id => ({ id, ice: s.corp.servers[id].ice.length, asset: s.corp.servers[id].root.some(c => cardDef(c).type_code === 'asset'), upgrade: s.corp.servers[id].root.some(c => cardDef(c).type_code === 'upgrade'), holds: inDecision(s, 'corp', () => serverHold(s, id, { when: 'runnerTurn' }).holds) }));
      const row: Record<string, unknown> = {
        kind: 'hold', at, seed, corp: deal?.[1], runner: deal?.[2], turn: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, runnerCredits: s.runner.credits,
        hqAgendas: s.corp.hq.filter(isAgenda).length, hqCards: s.corp.hq.length, iced, pick: title(s, pick),
        hqRisk: num(inDecision(s, 'corp', () => runSuccess(s, 'hq'))), big: bigRig(s),
      };
      const firstAgenda = Math.min(...s.corp.hq.filter(isAgenda).map(c => hqSince.get(c.instanceId) ?? s.turnNumber));
      row.assets = [...remotes].flatMap(id => s.corp.servers[id].root.filter(c => cardDef(c).type_code === 'asset').map(c => assetRow(s, id, c, rootSince.get(c.instanceId) ?? s.turnNumber, firstAgenda)));
      const pickAt = got ? got.actions.findIndex(x => JSON.stringify(x) === JSON.stringify(pick)) : -1;
      const inst = got ? got.actions.map((x, i) => ({ x, v: got.values[i] })).filter(c => agendaInto(s, c.x, remotes)).sort((p, q) => q.v - p.v)[0] : undefined;
      row.searched = !!got;
      row.pickValue = got && pickAt >= 0 ? num(got.values[pickAt]) : null;
      if (inst) {
        const after = executeAction(structuredClone(s), inst.x);
        row.install = title(s, inst.x);
        row.installValue = num(inst.v);
        row.installSteal = num(inDecision(after, 'corp', () => stealOdds(after, inst.x.targetServerId!)));
        const p = noReply(s, pick), i = noReply(s, inst.x);
        row.pickNoReply = num(p.value);
        row.installNoReply = num(i.value);
        row.pickEnd = { credits: p.credits, hqAgendas: p.hqAgendas, ...p.parts };
        row.installEnd = { credits: i.credits, hqAgendas: i.hqAgendas, ...i.parts };
      } else {
        // Not a look-ahead candidate: was it in the order at all, and where
        const view = corpDecisionView(structuredClone(s));
        const order = inDecision(view, 'corp', () => corpCandidates(view, getLegalActions(view, 'corp'), { held: null, freeExhausted: false }));
        const at2 = order.findIndex(c => agendaInto(view, c.action, remotes));
        row.orderPlace = at2 >= 0 ? at2 : null;
        row.orderSection = at2 >= 0 ? order[at2].section : null;
        row.orderBehind = at2 >= 0 ? order[at2].behind : null;
        row.orderLength = order.length;
      }
      pending = row;
    }
    flush();
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', at, seed, corp: deal?.[1], runner: deal?.[2], winner: s.winner, turns: s.turnNumber, qualified, holds, decided, goal: goalTally, ends, ...track.summary(), secs: Math.round((Date.now() - t0) / 1000) }));
}
