/**
 * R-C1 CP2 V6, the click's value (brief r-c1/cp2/counts-brief.md item 6; deal 1481, R-104, R-107, R-147): a trace by the
 * tuning ladder (RULE-TUNING-LADDER), not a count. At a Runner main decision, the ranking's two scales side by side:
 *   run rows     reader 1's worth (runner/read.ts runWorth: the walk's best line, its click at runClick = clickPrice)
 *                plus the nudge; the row's score as rankMainActions gives it
 *   other rows   scoreMain's evaluate delta (evaluate(after) - evaluate(before), on the Runner's view)
 *   the click    its price in each scale: runClick (the walk's) and, in evaluate's, the delta of the same board with one
 *                click fewer and nothing else (what a click spent costs an action scored by evaluate)
 * Boards (BOARD=):
 *   1481t4, 1481t5  tests/fixtures/runner-rc1/deal-1481-b4b.json replayed to the start of the Runner's T4 / T5 (R-119's
 *                   pin boards), then the turn played by today's agents, every main decision printed
 *   tow             the CP1 hunt's states/f-tow-pre.json (NRDB 205 T4: Transfer of Wealth at 0 credits into a rezzed Logjam)
 *   file:<path>     a saved { state, memory } or a bare GameState
 * Only the eval of this checkout's src is used; nothing is played on a tree that is also asked (the turn is played by
 * one pair of agents, and each decision's ranking is asked of a separate Runner copy with the same memory).
 *
 *   npx vite-node scripts/runner-rework/cp2/v6-trace.ts -- BOARD=1481t4
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { createInitialGameState, executeAction, activePrompt, actingSide } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { asSide } from '../../../src/ai/synergy';
import { inDecision, clickWorth, clickPrice, ownHandValue } from '../../../src/ai/handValues';
import { evaluate, sideStrength, corpBoardValue, handAndClicks } from '../../../src/ai/evaluate';
import { iceWorth as iceWorthOf } from '../../../src/ai/iceValues';
import { cardDef } from '../../../src/core';
import { isBioroid } from '../../../src/core/engine/ice';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { runClick } from '../../../src/ai/runs';
import { playout, runnerDecisionView as dealt } from '../../../src/ai/turnPlanner';
import { runWorth, runOutcome, fencedRunCredits } from '../../../src/ai/runner/read';
import { withPricing, pricing, plan } from '../../../src/ai/pricing';
import { decisionSeedFor } from '../../../src/ai/turnPlanner';
import { runLine } from '../../../src/ai/runner/runLine';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BOARD = process.env.BOARD ?? '1481t4';
const FIX = 'tests/fixtures/runner-rc1/deal-1481-b4b.json';
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : String(x));

function replay(key: 't4' | 't5'): { state: any; runner: any } {
  const r = JSON.parse(readFileSync(FIX, 'utf8'));
  let s: any = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  const runner: any = createAgent('runner', 'normal');
  for (let i = 0; i < r.moves.length; i++) {
    runner.observe?.(s);
    if (i === r.starts[key]) return { state: structuredClone(s), runner };
    s = executeAction(s, r.moves[i]);
  }
  throw new Error('stop not reached');
}

const isMain = (s: any) => !s.winner && actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && (!s.priority || s.priority.holder === s.activePlayer);
const label = (a: any) => (a.type === 'INITIATE_RUN' ? `RUN ${a.targetServerId}` : a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'INSTALL_CARD' || a.type === 'USE_ABILITY' ? `${a.type} ${a.cardInstanceId}` : a.type);

/** BOARD=deal:<batch|nrdb>:<seed>: only the decisions where a run or run event ranks first and the two click prices differ by GAP. */
const GAP = Number(process.env.GAP ?? 0.25);
function meets(state: any, memory: Map<string, string>): boolean {
  const ranker: any = createAgent('runner', 'normal');
  ranker.memory = new Map(memory);
  const rows: { action: any; score: number }[] = asSide('runner', () => ranker.rankMainActions(state));
  const top = rows[0]?.action;
  if (!top || !(top.type === 'INITIATE_RUN' || top.type === 'PLAY_OPERATION_OR_EVENT')) return false;
  const view = runnerDecisionView(state, memory);
  return asSide('runner', () =>
    inDecision(view, 'runner', () => {
      const oneLess = { ...view, runner: { ...view.runner, clicks: view.runner.clicks - 1 } };
      return Math.abs(evaluate(view, 'runner') - evaluate(oneLess, 'runner') - runClick(view)) >= GAP;
    }),
  );
}

function trace(state: any, memory: Map<string, string>, took?: any) {
  const ranker: any = createAgent('runner', 'normal');
  ranker.memory = new Map(memory);
  const rows: { action: any; score: number }[] = asSide('runner', () => ranker.rankMainActions(state));
  const view = runnerDecisionView(state, memory);
  asSide('runner', () =>
    inDecision(view, 'runner', () => {
      const before = evaluate(view, 'runner');
      const oneLess = { ...view, runner: { ...view.runner, clicks: view.runner.clicks - 1 } };
      const evalClick = before - evaluate(oneLess, 'runner');
      console.log(`\nT${state.turnNumber} clicks ${state.runner.clicks} credits ${state.runner.credits} grip ${state.runner.grip.length}${took ? `  took: ${label(took)}` : ''}`);
      const byClicks = [0, 1, 2, 3, 4].map(k => ({ ...view, runner: { ...view.runner, clicks: k } }));
      console.log(`  evaluate by clicks left 0..4: ${byClicks.map(b => f2(evaluate(b, 'runner'))).join(' ')}; of it the hand (ownHandValue): ${byClicks.map(b => f2(ownHandValue(b, 'runner'))).join(' ')}`);
      const sides = byClicks.slice(1, 3).map(b => [f2(sideStrength(b, 'runner', 'runner')), f2(sideStrength(b, 'corp', 'runner'))]);
      console.log(`  at 1 and 2 clicks: Runner's strength ${sides[0][0]} / ${sides[1][0]}, Corp's (as the Runner reads it) ${sides[0][1]} / ${sides[1][1]}; rezzed ice ${Object.entries(view.corp.servers).map(([k, v]: any) => `${k}:[${v.ice.filter((c: any) => c.isRezzed).map((c: any) => cardDef(c).title + (isBioroid(c) ? '(bioroid)' : '')).join(',')}]`).join(' ')}`);
      const parts = byClicks.slice(1, 3).map(b => [corpBoardValue(b, 'runner'), handAndClicks(b, 'corp', 'runner'), handAndClicks(b, 'runner', 'runner')].map(f2).join(' / '));
      console.log(`  at 1 | 2 clicks: corpBoardValue / Corp handAndClicks / Runner handAndClicks: ${parts[0]} | ${parts[1]}`);
      const iceSum = (b: any) => Object.values(b.corp.servers).reduce((n: number, sv: any) => n + sv.ice.reduce((m: number, c: any) => m + iceWorthOf(b, c, 'runner'), 0), 0);
      const perIce = (b: any) => Object.values(b.corp.servers).flatMap((sv: any) => sv.ice.map((c: any) => `${sv.id ?? ''}${cardDef(c).title}:${f2(iceWorthOf(b, c, 'runner'))}`)).join(' ');
      console.log(`  ice worth (viewer runner) at 1 | 2 clicks: ${f2(iceSum(byClicks[1]))} | ${f2(iceSum(byClicks[2]))}; per ice ${perIce(byClicks[1])} || ${perIce(byClicks[2])}`);
      console.log(`  click price: walk runClick ${f2(runClick(view))} (clickPrice ${f2(clickPrice(view, 'runner', 'runner'))}, clickWorth ${f2(clickWorth(view, 'runner'))}); evaluate's click (same board, one click fewer) ${f2(evalClick)}`);
      for (const r of rows.slice(0, 10)) {
        let extra = '';
        if (r.action.type === 'INITIATE_RUN') {
          const a = runLine(view, r.action.targetServerId, { memory, wary: false }, {});
          extra = `walk worth ${f2(a.worth)} reaches ${a.reaches} end ${a.end?.kind ?? '-'} (worth + click ${f2(a.worth + runClick(view))}; first ${a.first ?? '-'})`;
          if (a.parts) extra += ` parts ${JSON.stringify(Object.fromEntries(Object.entries(a.parts).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1000) / 1000 : v])))}`;
        }
        console.log(`  ${f2(r.score).padStart(9)}  ${label(r.action).padEnd(34)} ${extra}`);
      }
    }),
  );
}

/**
 * The planner's candidates (turnPlanner.ts planTurn, on the Runner's dealt root, one seed for the decision): each first
 * action's playout value, its run bonus (a run's worth plus its click back, runStarted / step) and its leaf (value - bonus),
 * the line it played. The PlannerAI is runnerAI.ts plan()'s, rebuilt from the same exports, on plain runs (no run events).
 */
function planner(state: any, memory: Map<string, string>) {
  const rollout: any = createAgent('runner', 'normal');
  rollout.planner = false;
  rollout.caller = 'rollout';
  rollout.memory = new Map(memory);
  const ranker: any = createAgent('runner', 'normal');
  ranker.memory = new Map(memory);
  const ranked: { action: any; score: number }[] = asSide('runner', () => ranker.rankMainActions(state));
  const options = { memory, wary: false };
  const ai: any = {
    rank: (s: any) => rollout.rankMainActions(s),
    answer: (s: any) => rollout.chooseAction(s),
    runWorth: (s: any, id: string) => runWorth(s, id, options),
    runCredits: (s: any, id: string) => fencedRunCredits(s, id, {}),
    runOutcome: (s: any, id: string, _code: any, onto: any) => runOutcome(s, id, options, onto),
    memory: { line: [] },
    known: memory,
  };
  asSide('runner', () =>
    withPricing({ frozen: true, decisionSeed: decisionSeedFor(state, 'runner') }, () => {
      const root = dealt(state, memory);
      console.log('  planner candidates (value = leaf + bonus; line):');
      for (const c of ranked.filter(r => Number.isFinite(r.score) && r.action.type !== 'END_TURN').slice(0, 5)) {
        const line: any[] = [];
        const ends: any = {};
        const v = playout(root, 'runner', c.action, ai, line, ends);
        const bonus = ends.bonus ?? 0;
        const E0 = ends.state;
        if (E0 && E0.runsThisTurn?.length) {
          const noRec = { ...E0, runsThisTurn: [] };
          const leafOf = (x: any) => withPricing({ leaves: [...pricing().leaves, { side: 'runner', plan: plan() }] }, () => evaluate(x, 'runner'));
          console.log(`      leaf probe: leaf ${f2(leafOf(E0))}, runs this turn ${JSON.stringify(E0.runsThisTurn.map((r: any) => [r.server, r.successful]))}; leaf with no run record ${f2(leafOf(noRec))}; evaluate ${f2(evaluate(E0, 'runner'))} / ${f2(evaluate(noRec, 'runner'))}`);
        }
        if (E0) {
          const rr = E0.runner;
          console.log(`      end board: credits ${rr.credits} tags ${rr.tags} grip ${rr.grip.map((x: any) => x.cardCode).join(',')} rig ${[...rr.rig.programs, ...rr.rig.hardware, ...rr.rig.resources].map((x: any) => x.cardCode + (x.tokens?.credit ? `(${x.tokens.credit}c)` : '')).join(',')} hsl ${rr.handSizeLimit} score ${rr.score} corp credits ${E0.corp.credits} badpub ${E0.corp.badPublicity}`);
        }
        console.log(`    ${label(c.action).padEnd(30)} value ${f2(v)} = leaf ${f2(v - bonus)} + bonus ${f2(bonus)}; end clicks ${ends.state?.runner.clicks ?? '-'} credits ${ends.state?.runner.credits ?? '-'} grip ${ends.state?.runner.grip.length ?? '-'}; line ${line.map(x => label(x.action)).join(' > ')}`);
      }
    }),
  );
}

function main() {
  if (BOARD === '1481t4' || BOARD === '1481t5') {
    const { state, runner } = replay(BOARD === '1481t4' ? 't4' : 't5');
    const g = new GameRunner(structuredClone(state), { runner, corp: createAgent('corp', 'normal') });
    const turn = state.turnNumber;
    for (let k = 0; k < 2000 && g.state.turnNumber === turn && !g.state.winner; k++) {
      runner.observe?.(g.state);
      const s = g.state;
      const main = isMain(s);
      if (!g.step()) break;
      if (main) {
        trace(s, new Map(runner.memory), g.last);
        if (process.env.PLAN !== '0') planner(s, new Map(runner.memory));
      }
    }
    console.log(`\nruns this turn: ${JSON.stringify(g.state.runsThisTurn?.map((r: any) => [r.server, r.successful]))}`);
    return;
  }
  if (BOARD.startsWith('deal:')) {
    const [, pool, seed] = BOARD.split(':');
    const recs = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${pool === 'batch' ? '45794820047' : '45800011213'}.json`, 'utf8'));
    const d = recs.find((x: any) => String(x.seed) === seed);
    const pool2 = [...ALL_DECKS, ...NRDB_TEST_DECKS];
    const c = pool2.find((x: any) => x.side === 'corp' && x.name === d.corpDeck);
    const r = pool2.find((x: any) => x.side === 'runner' && x.name === d.runnerDeck);
    const runner: any = createAgent('runner', 'normal');
    const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { runner, corp: createAgent('corp', 'normal') });
    let shown = 0;
    for (let k = 0; k < 6000 && !g.state.winner && shown < Number(process.env.SHOW ?? 3); k++) {
      const s = g.state;
      const main = isMain(s);
      if (!g.step()) break;
      if (main && meets(s, new Map(runner.memory))) {
        shown++;
        trace(s, new Map(runner.memory), g.last);
        if (process.env.PLAN !== '0') planner(s, new Map(runner.memory));
      }
    }
    return;
  }
  const path = BOARD === 'tow' ? '/mnt/project-files/adversarial/2026-11-30-rc1-cp1-hunt/states/f-tow-pre.json' : BOARD.replace(/^file:/, '');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const state = raw.state ?? raw;
  const memory = new Map<string, string>(raw.memory ? (Array.isArray(raw.memory) ? raw.memory : Object.entries(raw.memory)) : []);
  trace(state, memory);
}
main();
