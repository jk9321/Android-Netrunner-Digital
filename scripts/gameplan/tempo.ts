/**
 * The Corp's tempo, turn by turn: Jeff's own Corp games (replayed from tests/fixtures/human-games, config.ai 'runner')
 * against the AI Corp on the same deck pairs (Normal v Normal, fresh seeds). For each Corp turn: credits at its start and
 * end, clicks spent by kind (credit, draw, install by card type and server, advance, operation, ability, purge, trash),
 * credits gained by operations, rezzes and their cost, ice installed by server, the scoring remote (board.ts
 * scoringRemote) at the turn's end with its ice, rezzed ice, break-in (iceCreditNeed, run-ending subroutines) and whole
 * toll (iceCost: damage and tags in credits too), all ice read as rezzed, against the Runner's credits; agenda installs
 * in remotes and scores, each with the Runner's credits at that moment; the goal gap at the turn's end (break-in and
 * whole toll v the Runner's credits + next-turn money, the rez money short for the remote's unrezzed ice, and the same
 * with every ice in HQ added). Each Runner turn: its credits gained and spent by
 * kind (clicks, events, abilities, installs, breaking, the rest of a run, tags) and its runs by server. One JSON line a
 * Corp turn ("turn"), a Runner turn ("rturn"), a game. Also (Corp coord 18:43Z) each Corp turn's credits spent and gained by
 * what for (install ice / other, rez ice / other, advance, operation, click, ability), its goal case at the first main
 * phase decision (gameplanGoal) and each main-phase ice install's order section (corpCandidates); each Runner turn's Corp
 * spend (rezzes in runs).
 * Measurement only: play is unchanged.
 *   [REPORTS=115,116] MODE=jeff npx vite-node scripts/gameplan/tempo.ts                      (every Jeff-as-Corp fixture, replayed)
 *   MODE=ai SEEDS=10 RUNNER=normal|hard SHARD=0/64 npx vite-node scripts/gameplan/tempo.ts    (the AI Corp on those deck pairs)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../../src/core';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { gameplanGoal } from '../../src/ai/corp/placement';
import { sameAction } from '../../src/ai/corp/lines';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { createAgent } from '../../src/ai';
import { scoringRemote } from '../../src/ai/board';
import { asRezzed, iceCost, iceCreditNeed } from '../../src/ai/runs';
import { runnerMoney } from '../../src/ai/nextTurnMoney';
import { rezCost } from '../../src/core/engine/cardEffects';

const DIR = 'tests/fixtures/human-games';
type Report = { config: { seed: number; ai?: string; corpDeck: never; runnerDeck: never; difficulty?: string }; moves: GameAction[]; startStops?: GameState['stops'] };
// REPORTS=115,116 (or args reports=115,116): only those fixtures and their deck pairs
const onlyList = process.env.REPORTS ?? process.env.ARGS?.match(/reports=([\d,]+)/)?.[1];
const onlyReports = onlyList ? new Set(onlyList.split(',').map(Number)) : null;
const reports = readdirSync(DIR).filter(f => /^report-\d+\.json$/.test(f)).map(f => ({ id: Number(f.match(/\d+/)![0]), r: JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as Report })).filter(x => x.r.config.ai === 'runner' && (!onlyReports || onlyReports.has(x.id))).sort((a, b) => a.id - b.id);
const mode = process.env.MODE ?? process.env.ARGS?.match(/mode=(\w+)/)?.[1] ?? 'jeff';
const seeds = Number(process.env.SEEDS ?? process.env.ARGS?.match(/seeds=(\d+)/)?.[1] ?? 10);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const runnerLevel = (process.env.RUNNER ?? process.env.ARGS?.match(/runner=(\w+)/)?.[1] ?? 'normal') as 'normal' | 'hard';

const BLOCKED = 99;
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const sum = (s: GameState, ice: CardInstance[], f: (s: GameState, c: CardInstance) => number) => Math.min(BLOCKED, ice.reduce((t, c) => t + Math.min(BLOCKED, f(s, asRezzed(s, c))), 0));
const serverClass = (s: GameState, id: string | undefined, asNew?: boolean) => (asNew || !id ? 'new' : id.startsWith('remote') ? (scoringRemote(s)?.id === id ? 'scoring' : 'remote') : id);
const remoteAgendaIds = (s: GameState) => new Set(Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(c => typeOf(c) === 'agenda').map(c => c.instanceId));

// The Corp's decision view, in the Corp's context (as the AI sees it; for Jeff's moves, what the AI would have seen)
const inCorp = <T>(s: GameState, f: (v: GameState) => T): T => {
  const v = corpDecisionView(structuredClone(s));
  return asSide('corp', () => inDecision(v, 'corp', () => f(v)));
};
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0;
/** The goal's case on the board (placement.ts gameplanGoal: met / reach / out; 'none' with no agenda in HQ). */
const goalCase = (s: GameState) => inCorp(s, v => gameplanGoal(v)?.kind ?? 'none');
/** The order section an ice install sits in (candidates.ts corpCandidates, no held line; 'notInOrder' when not offered). */
const iceSection = (s: GameState, act: GameAction) => inCorp(s, v => corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false }).find(c => sameAction(c.action, act as unknown as Record<string, unknown>))?.section ?? 'notInOrder');
/** What a Corp credit change was for. */
function corpMoneyKind(a: GameState, act: GameAction): string {
  if (act.type === 'INSTALL_CARD') {
    const card = findCardAnywhere(a, (act as GameAction & { cardInstanceId: string }).cardInstanceId);
    return card && typeOf(card) === 'ice' ? 'install ice' : 'install other';
  }
  if (act.type === 'REZ_CARD') {
    const card = findCardAnywhere(a, (act as GameAction & { cardInstanceId: string }).cardInstanceId);
    return card && typeOf(card) === 'ice' ? 'rez ice' : 'rez other';
  }
  if (act.type === 'ADVANCE_CARD') return 'advance';
  if (act.type === 'PLAY_OPERATION_OR_EVENT') return 'operation';
  if (act.type === 'GAIN_CREDIT') return 'click';
  if (act.type === 'USE_ABILITY') return 'ability';
  if (act.player !== 'corp') return 'runner action';
  return 'other';
}

type Turn = Record<string, unknown> & { clicks: Record<string, number>; ice: Record<string, number>; agendaInstalls: number[]; scores: number[]; rez: { n: number; cost: number }; opGain: number; spend: Record<string, number>; gain: Record<string, number>; iceSec: Record<string, number>; case?: string };

/** Feeds each (before, action, after) of a game; writes one line a Corp turn. */
function tracker(game: Record<string, unknown>) {
  let t: Turn | null = null;
  const out: Record<string, unknown>[] = [];
  // The Runner's money each Runner turn: credits gained and spent by kind, runs made and where (the Corp's money drain or not)
  let r: { kind: 'rturn'; turn: number; credits: number; gain: Record<string, number>; spend: Record<string, number>; runs: Record<string, number>; got: number; corpSpend: Record<string, number> } | null = null;
  let corpSide = 0;
  const flow = (a: GameState, act: GameAction, b: GameState) => {
    const d = b.runner.credits - a.runner.credits;
    if (!d || !r) return;
    const k = act.type === 'BREAK_SUBROUTINE' || act.type === 'BOOST_BREAKER' ? 'break' : a.activeRun || b.activeRun ? 'run other' : act.type === 'INSTALL_CARD' ? 'install' : act.type === 'PLAY_OPERATION_OR_EVENT' ? 'event' : act.type === 'GAIN_CREDIT' ? 'click' : act.type === 'USE_ABILITY' ? 'ability' : act.type === 'REMOVE_TAG' ? 'tag' : act.player === 'corp' ? 'corp' : 'other';
    if (d > 0) r.gain[k] = (r.gain[k] ?? 0) + d;
    else r.spend[k] = (r.spend[k] ?? 0) - d;
  };
  const close = (s: GameState) => {
    if (!t) return;
    const sr = scoringRemote(s);
    // The goal a remote the Runner can't afford (break-in v its credits + next-turn money, nextTurnMoney.ts runnerMoney)
    // with the rez money banked for its unrezzed ice; and whether the ice in HQ could reach the break-in at all
    const budget = s.runner.credits + runnerMoney(s);
    const hqIce = s.corp.hq.filter(c => typeOf(c) === 'ice');
    const srIce = sr?.ice ?? [];
    const breakIn = sum(s, srIce, iceCreditNeed);
    const rezDue = srIce.filter(c => !c.isRezzed).reduce((n, c) => n + rezCost(s, c), 0);
    t.goal = {
      budget, breakGap: budget - breakIn, tollGap: budget - sum(s, srIce, iceCost), rezGap: rezDue - s.corp.credits,
      hqIce: hqIce.length, withHq: budget - sum(s, [...srIce, ...hqIce], iceCreditNeed), withHqRez: rezDue + hqIce.reduce((n, c) => n + rezCost(s, c), 0) - s.corp.credits,
    };
    t.end = {
      credits: s.corp.credits,
      scoring: sr ? { ice: sr.ice.length, rez: sr.ice.filter(c => c.isRezzed).length, breakIn: sum(s, sr.ice, iceCreditNeed), toll: sum(s, sr.ice, iceCost), root: sr.root.length } : null,
      remoteMax: Math.max(0, ...Object.values(s.corp.servers).filter(v => v.isRemote).map(v => v.ice.length)),
      iceTotal: Object.values(s.corp.servers).reduce((n, v) => n + v.ice.length, 0),
      iceRezzed: Object.values(s.corp.servers).reduce((n, v) => n + v.ice.filter(c => c.isRezzed).length, 0),
      runnerCredits: s.runner.credits,
      runnerDelta: corpSide,
      corpPts: s.corp.scoreArea.length, runnerPts: s.runner.scoreArea.length,
    };
    out.push(t);
    t = null;
  };
  return {
    step(a: GameState, act: GameAction, b: GameState) {
      if (a.activePlayer === 'runner' && !r) r = { kind: 'rturn', ...game, turn: a.turnNumber, credits: a.runner.credits, gain: {}, spend: {}, runs: {}, got: 0, corpSpend: {} } as never;
      if (a.activePlayer === 'runner' && r) {
        flow(a, act, b);
        const dc = b.corp.credits - a.corp.credits;
        if (dc < 0) { const k = corpMoneyKind(a, act); r.corpSpend[k] = (r.corpSpend[k] ?? 0) - dc; }
        if (act.type === 'INITIATE_RUN') {
          const sv = (act as GameAction & { targetServerId?: string }).targetServerId ?? b.activeRun?.server ?? '?';
          const k = sv.startsWith('remote') ? 'remote' : sv;
          r.runs[k] = (r.runs[k] ?? 0) + 1;
        }
        if (b.runner.scoreArea.length > a.runner.scoreArea.length) r.got += b.runner.scoreArea.length - a.runner.scoreArea.length;
        if (b.activePlayer === 'corp') { out.push({ ...r, end: b.runner.credits }); r = null; }
      } else if (a.activePlayer === 'corp' && b.runner.credits !== a.runner.credits) corpSide += b.runner.credits - a.runner.credits;
      if (a.activePlayer === 'corp' && !t && a.phase === 'corp_turn') {
        corpSide = 0;
        t = { kind: 'turn', ...game, turn: a.turnNumber, credits: a.corp.credits, runnerCredits: a.runner.credits, hqAgendas: a.corp.hq.filter(c => typeOf(c) === 'agenda').length, clicks: {}, ice: {}, agendaInstalls: [], scores: [], rez: { n: 0, cost: 0 }, opGain: 0, spend: {}, gain: {}, iceSec: {} };
      }
      if (t && t.case === undefined && isMain(a)) t.case = goalCase(a);
      if (t && a.activePlayer === 'corp') {
        // Corp money this turn by what it was for (turn-start drips land on the first action's change as 'other' or 'runner action')
        const dc = b.corp.credits - a.corp.credits;
        const k = corpMoneyKind(a, act);
        if (dc < 0) t.spend[k] = (t.spend[k] ?? 0) - dc;
        else if (dc > 0) t.gain[k] = (t.gain[k] ?? 0) + dc;
        if (act.type === 'INSTALL_CARD' && isMain(a)) {
          const card = findCardAnywhere(a, (act as GameAction & { cardInstanceId: string }).cardInstanceId);
          if (card && typeOf(card) === 'ice') {
            const sec = iceSection(a, act);
            t.iceSec[sec] = (t.iceSec[sec] ?? 0) + 1;
          }
        }
      }
      if (t && a.activePlayer === 'corp' && act.player === 'corp') {
        const spent = a.activePlayer === b.activePlayer ? Math.max(0, a.corp.clicks - b.corp.clicks) : a.corp.clicks;
        let k: string = act.type;
        if (act.type === 'INSTALL_CARD') {
          const i = act as GameAction & { cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean };
          const card = findCardAnywhere(a, i.cardInstanceId);
          const type = card ? typeOf(card) : '?';
          const where = serverClass(a, i.targetServerId, i.asNewRemote);
          k = `install ${type} ${type === 'ice' ? where : where === 'hq' || where === 'rd' || where === 'archives' ? 'central' : 'remote'}`;
          if (type === 'ice') t.ice[where] = (t.ice[where] ?? 0) + 1;
        }
        if (act.type === 'PLAY_OPERATION_OR_EVENT') t.opGain += Math.max(0, b.corp.credits - a.corp.credits);
        if (act.type === 'REZ_CARD') { t.rez.n++; t.rez.cost += Math.max(0, a.corp.credits - b.corp.credits); }
        if (spent > 0) t.clicks[k] = (t.clicks[k] ?? 0) + spent;
      }
      if (t) {
        const before = remoteAgendaIds(a);
        for (const id of remoteAgendaIds(b)) if (!before.has(id) && b.activePlayer === 'corp') t.agendaInstalls.push(b.runner.credits);
        if (b.corp.scoreArea.length > a.corp.scoreArea.length) t.scores.push(b.runner.credits);
      }
      if (t && b.activePlayer === 'runner') close(b);
    },
    finish(s: GameState) {
      close(s);
      for (const x of out) console.log(JSON.stringify(x));
      console.log(JSON.stringify({ kind: 'game', ...game, winner: s.winner, turns: s.turnNumber, corpPts: s.corp.scoreArea.length, runnerPts: s.runner.scoreArea.length }));
    },
  };
}

if (mode === 'jeff') {
  for (const { id, r } of reports) {
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    const tr = tracker({ src: 'jeff', report: id, corp: (r.config.corpDeck as { name: string }).name, difficulty: r.config.difficulty });
    let err = '';
    for (const m of r.moves) {
      let b: GameState;
      try { b = executeAction(s, m); } catch (e) { err = (e as Error).message.slice(0, 120); break; }
      tr.step(s, m, b);
      s = b;
    }
    tr.finish(s);
    if (err) console.log(JSON.stringify({ kind: 'error', report: id, turn: s.turnNumber, err }));
  }
} else {
  const jobs = reports.flatMap(({ id, r }) => Array.from({ length: seeds }, (_, k) => ({ id, r, seed: 9000 + 97 * k + id }))).filter((_, i) => i % shards === shard);
  for (const { id, r, seed } of jobs) {
    const s0 = createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck));
    const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', runnerLevel) });
    const tr = tracker({ src: 'ai', runner: runnerLevel, report: id, seed, corp: (r.config.corpDeck as { name: string }).name });
    for (let n = 0; n < 20000; n++) {
      const a = gr.state;
      if (a.winner || !gr.step()) break;
      tr.step(a, gr.last!, gr.state);
    }
    tr.finish(gr.state);
  }
}
