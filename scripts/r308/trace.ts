/**
 * R-308 step 0 trace (scratch, no src change): at every Runner turn start, the Runner's priced agenda odds for an unseen
 * HQ card and an unseen R&D card (today: one pooled density, effectValues.ts agendaOdds / runs.ts hqAgendaOdds) beside
 * the true densities, and a count-model estimate (draws as a random sample of the deck, truncated by the hidden slots)
 * for comparison. On boards where HQ truly holds 2+ agendas, also the Runner's pick and its planner's values.
 *
 *   npx vite-node scripts/r308/trace.ts -- human [pick]          replays tests/fixtures/human-games
 *   npx vite-node scripts/r308/trace.ts -- self <fixture> <off>  plays AI v AI on a fixture's decks (seed + off*7919)
 * Out: one JSON line per board to stdout (prefix "B ").
 */
import { readFileSync, readdirSync } from 'node:fs';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { certainInArchives, hiddenFromRunner, runnerRootKinds, sureInHand } from '../../src/core/engine/helpers';
import { certainRdMarks } from '../../src/core/engine/rdKnowledge';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { agendaOdds } from '../../src/ai/effectValues';
import { hqAgendaOdds, remoteAgendaOdds } from '../../src/ai/runs';
import { onePool, poolAgendas, rootAgendaOdds, zoneAgendas } from '../../src/ai/hiddenPool';
import { sideCards } from '../../src/ai/valueModel';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';

const isAg = (code: string) => getCardDefinition(code).type_code === 'agenda';
const lnC = (n: number, k: number) => { let s = 0; for (let i = 0; i < k; i++) s += Math.log(n - i) - Math.log(i + 1); return s; };

/** Truncated hypergeometric mean: agendas among K of N cards (A agendas), a in [lo, hi]. */
function truncMean(N: number, A: number, Kd: number, lo: number, hi: number): number {
  let w = 0, m = 0;
  const base = lnC(N, Kd);
  for (let a = Math.max(lo, 0, Kd - (N - A)); a <= Math.min(hi, A, Kd); a++) {
    const p = Math.exp(lnC(A, a) + lnC(N - A, Kd - a) - base);
    w += p; m += p * a;
  }
  return w > 0 ? m / w : Math.min(hi, Math.max(lo, (A * Kd) / N));
}

export function board(state: GameState) {
  const corp = state.corp;
  const deck = sideCards(state, 'corp');
  const N = deck.length;
  const A = deck.filter(c => isAg(c.cardCode)).length;
  const Kd = N - corp.rd.length;
  const pool = onePool(state, 'runner');
  const poolAg = poolAgendas(pool).length;
  const marks = certainRdMarks(state);
  const markAg = marks.filter(e => isAg(e.code)).length;
  const sureAg = sureInHand(state, 'corp', isAg);
  const sureAll = Math.min(corp.hq.length, sureAg + sureInHand(state, 'corp', c => !isAg(c)));
  const hqUnseen = corp.hq.length - sureAll;
  const roots = Object.values(corp.servers).flatMap(s => s.root.filter(c => hiddenFromRunner(c) && !runnerRootKinds(state, c)?.upgradeOnly).map(c => ({ c, s })));
  const archUnseen = corp.archives.faceDown.length - certainInArchives(state).reduce((n, [, k]) => n + k, 0);
  // today
  const { odds } = agendaOdds(state);
  const hqToday = hqAgendaOdds(state, odds);
  const rdUnseen = Math.max(0, corp.rd.length - marks.length);
  const rdToday = corp.rd.length ? (markAg + rdUnseen * odds) / corp.rd.length : odds;
  // count model
  const aMin = A - poolAg - markAg;
  const aMax = aMin + hqUnseen + roots.length + archUnseen;
  const eOut = truncMean(N, A, Kd, aMin, aMax);
  const eHidden = Math.max(0, eOut - aMin);
  const eRoots = roots.reduce((n, r) => n + remoteAgendaOdds(state, r.s, r.c, 0), 0);
  const eRootsBase = roots.reduce((n, r) => n + (r.c.advancementCounters > 0 ? 1 : rootAgendaOdds(state, pool, r.c)), 0);
  const chosen = state.corp.servers.archives.ice.length === 0 ? P(K.archivesChosenOdds) : P(K.archivesChosenOddsIced);
  const eArch = archUnseen * odds * chosen;
  const eHq = hqUnseen > 0 ? Math.min(hqUnseen, Math.max(0, eHidden - eRoots - eArch)) : 0;
  const eHqBase = hqUnseen > 0 ? Math.min(hqUnseen, Math.max(0, eHidden - eRootsBase - eArch)) : 0;
  const hqUnseenCount = hqUnseen > 0 ? eHq / hqUnseen : odds;
  const hqCount = corp.hq.length ? (Math.min(sureAg, sureAll) + eHq) / corp.hq.length : odds;
  const rdAgLeft = Math.max(0, poolAg - eHq - eRoots - eArch);
  const rdUnseenCount = rdUnseen > 0 ? Math.min(1, rdAgLeft / rdUnseen) : 0;
  const rdCount = corp.rd.length ? (markAg + rdUnseen * rdUnseenCount) / corp.rd.length : 0;
  // truth
  const hqTrueAg = corp.hq.filter(c => isAg(c.cardCode)).length;
  const rdTrueAg = corp.rd.filter(c => isAg(c.cardCode)).length;
  const rootTrueAg = roots.filter(r => isAg(r.c.cardCode)).length;
  return {
    turn: state.turnNumber, N, A, Kd, hq: corp.hq.length, hqUnseen, sureAg, rd: corp.rd.length, roots: roots.length, archUnseen,
    poolAg, aMin, eOut: +eOut.toFixed(2), eRoots: +eRoots.toFixed(2), eArch: +eArch.toFixed(2),
    pooled: +odds.toFixed(3), hqToday: +hqToday.toFixed(3), rdToday: +rdToday.toFixed(3),
    hqCount: +hqCount.toFixed(3), hqUnseenCount: +hqUnseenCount.toFixed(3), rdCount: +rdCount.toFixed(3),
    hqTrueAg, hqTrue: corp.hq.length ? +(hqTrueAg / corp.hq.length).toFixed(3) : 0, rdTrueAg, rdTrue: corp.rd.length ? +(rdTrueAg / corp.rd.length).toFixed(3) : 0,
    rootTrueAg, eHq: +eHq.toFixed(2), eHqBase: +eHqBase.toFixed(2), owner: +zoneAgendas(state).hq.toFixed(2), eRootsBase: +eRootsBase.toFixed(2), scored: corp.scoreArea.length, runnerScore: state.runner.score ?? 0, corpScore: state.corp.score ?? 0,
  };
}

const diag = installDiagnostics();
let cands: { values: number[]; actions: GameAction[] } | null = null;
diag.onCandidates = (side, values, actions) => { if (side === 'runner') cands = { values, actions }; };
type Row = Record<string, unknown>;
const label = (a: GameAction | null | undefined) => (!a ? '-' : a.type === 'INITIATE_RUN' ? `RUN ${a.targetServerId}` : a.type.replace('_CARD', ''));

function pickInfo(chosen: GameAction) {
  const c = cands;
  cands = null;
  const row: Row = { pick: label(chosen) };
  if (!c) return row;
  const runs = c.actions.map((a, i) => ({ l: label(a), v: c.values[i] })).filter(x => x.l.startsWith('RUN'));
  const best = Math.max(...c.values);
  row.best = +best.toFixed(2);
  row.runs = Object.fromEntries(runs.map(r => [r.l.slice(4), +(r.v - best).toFixed(2)]));
  row.nCands = c.actions.length;
  return row;
}

const isTurnStart = (s: GameState) => s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.phase !== 'runner_discard' && s.runner.clicks >= 4;

const [mode, a1, a2] = process.argv.slice(2).filter(a => a !== '--');
if (mode === 'human') {
  const dir = 'tests/fixtures/human-games';
  for (const f of readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f))) {
    const r = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    let lastTurn = -1;
    for (const m of r.moves as GameAction[]) {
      if (m.player === 'runner' && isTurnStart(s) && s.turnNumber !== lastTurn) {
        lastTurn = s.turnNumber;
        const b: Row = { src: 'human', game: f, ai: r.config.ai, ...board(s), actual: label(m) };
        if (a1 === 'pick' && (b.hqTrueAg as number) >= 2) {
          try { const ch = createAgent('runner').chooseAction(structuredClone(s)); Object.assign(b, pickInfo(ch!)); } catch (e) { b.err = String(e).slice(0, 80); }
        }
        console.log('B ' + JSON.stringify(b));
      }
      try { s = executeAction(s, m); } catch { break; }
    }
  }
} else {
  const f = a1;
  const off = Number(a2 ?? 0);
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${f}`, 'utf8'));
  const seed = (r.config.seed + off * 7919) >>> 0;
  const runner = createAgent('runner');
  let lastTurn = -1;
  const wrapped: Agent = Object.create(runner);
  wrapped.chooseAction = (s: GameState) => {
    const start = isTurnStart(s) && s.turnNumber !== lastTurn;
    let b: Row = {};
    if (start) { lastTurn = s.turnNumber; b = { src: 'self', game: `${f}#${off}`, ...board(s) }; cands = null; }
    const ch = runner.chooseAction(s);
    if (start) { Object.assign(b, pickInfo(ch!)); console.log('B ' + JSON.stringify(b)); }
    return ch;
  };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp: createAgent('corp'), runner: wrapped });
  for (let i = 0; i < 6000 && !gr.state.winner && gr.state.turnNumber <= 60; i++) if (!gr.step()) break;
  console.log('END ' + JSON.stringify({ game: `${f}#${off}`, winner: gr.state.winner, turn: gr.state.turnNumber, cs: gr.state.corp.score, rs: gr.state.runner.score }));
}
