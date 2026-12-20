/**
 * R-402 step 0, part 1: fixed boards for the click-timing cards. Each board is a Runner turn start (newGame + the Corp's
 * turn passed), the group's card in the grip with a few other plays, then the turn is played out by the agent (GameRunner,
 * so the agent asks on its own decision view) from clicks 4, 3, 2 and 1. Prints the Runner's actions in order, each with
 * the clicks it started from. Beta Runner (createAgent) and planner-off Runner (planner: false).
 *
 *   bun --define __ALL_DECKS__=false --define __BETA_TOOLS__=false --define __APP_VERSION__='"x"' scripts/r402/boards.ts [seed]
 */
import { GameState, createCardInstance, getCardDefinition } from '../../src/core';
import { createAgent } from '../../src/ai';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { GameRunner } from '../../src/ai/playout';
import { installIceForTest, newGame, passTurn } from '../../tests/helpers';

const SURE_GAMBLE = '30030';
const DOCKLANDS = '30013'; // hardware, 2
const MAYFLY = '30032'; // program, 1
const TELEWORK = '30027'; // resource, 1
const VERBAL = '30034'; // resource, 3
const PALISADE = '30072'; // barrier: End the run
const ICED = process.env.ICED !== '0';

const BOARDS: { group: string; card: string; grip: string[]; credits: number; hannah?: true }[] = [
  { group: 'first click: In the Groove', card: '26020', grip: [DOCKLANDS, MAYFLY, TELEWORK, SURE_GAMBLE], credits: 5 },
  { group: 'more clicks left: Ritual', card: '35026', grip: [SURE_GAMBLE, TELEWORK, MAYFLY], credits: 5 },
  { group: 'play last: Creative Commission', card: '30020', grip: [DOCKLANDS, MAYFLY, TELEWORK], credits: 1 },
  { group: 'play last: VRcation', card: '30021', grip: [SURE_GAMBLE, TELEWORK, MAYFLY], credits: 5 },
  { group: 'extra click: Lie Low', card: '35015', grip: [SURE_GAMBLE, TELEWORK, MAYFLY], credits: 5 },
  { group: 'extra click: Scrounge', card: '35004', grip: [SURE_GAMBLE, TELEWORK, DOCKLANDS], credits: 5 },
  { group: 'extra click: Maintenance Access', card: '35016', grip: [SURE_GAMBLE, TELEWORK, MAYFLY], credits: 5 },
  { group: 'click gain: Running Hot', card: '33003', grip: [SURE_GAMBLE, TELEWORK, MAYFLY, VERBAL], credits: 5 },
];

const title = (code: string) => getCardDefinition(code)?.title ?? code;

function board(seed: number, b: (typeof BOARDS)[number], clicks: number): GameState {
  let s = newGame(seed);
  // ICED: every central behind a rezzed Palisade (a run is a real choice, not a free access on turn 1)
  if (ICED) for (const server of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, server, true);
  s.corp.clicks = 0;
  s = passTurn(s);
  s = structuredClone(s);
  // Grip: the card and the other plays; the rest back to the stack
  s.runner.stack.unshift(...s.runner.grip);
  s.runner.grip = [b.card, ...b.grip].map(code => createCardInstance(s, code));
  if (b.card === '35004') s.runner.heap.push(createCardInstance(s, MAYFLY)); // Scrounge installs from the heap
  s.runner.credits = b.credits;
  s.runner.clicks = clicks;
  return s;
}

function describeAction(s: GameState, a: import('../../src/core').GameAction): string {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  const card = id ? all.find(c => c.instanceId === id) : undefined;
  if (a.type === 'INITIATE_RUN') return `run ${a.targetServerId}`;
  if (a.type === 'RESOLVE_PROMPT') return `answer ${JSON.stringify(a.choice).slice(0, 60)}`;
  return card ? `${a.type} ${title(card.cardCode)}` : a.type;
}

function playTurn(start: GameState, planner: boolean): string[] {
  const runner = planner ? createAgent('runner', 'normal') : new HeuristicRunnerAI({ planner: false });
  const gr = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner });
  const turn = start.turnNumber;
  const out: string[] = [];
  for (let i = 0; i < 80; i++) {
    const s = gr.state;
    if (s.winner || s.turnNumber !== turn || s.activePlayer !== 'runner') break;
    const clicks = s.runner.clicks;
    if (!gr.step()) break;
    const a = gr.last!;
    if (a.player !== 'runner' || a.type === 'PASS' || a.type === 'CONTINUE_RUN') continue;
    out.push(`${clicks}: ${describeAction(s, a)}`);
  }
  return out;
}

const seed = Number(process.argv[2] ?? 3);
// RANK=<card title substring>: the planner-off ranking (leaf scores) of each decision on that board from 4 clicks, as played
if (process.env.RANK) {
  const b = BOARDS.find(x => title(x.card).includes(process.env.RANK!))!;
  const gr = new GameRunner(board(seed, b, Number(process.env.CLICKS ?? 4)), { corp: createAgent('corp', 'normal'), runner: process.env.PLANNER === '1' ? createAgent('runner', 'normal') : new HeuristicRunnerAI({ planner: false }) });
  const turn = gr.state.turnNumber;
  for (let i = 0; i < 80; i++) {
    const s = gr.state;
    if (s.winner || s.turnNumber !== turn || s.activePlayer !== 'runner') break;
    if (!s.pendingPrompts.length && !s.activeRun && s.runner.clicks > 0) {
      const ranked = new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s));
      console.log(`clicks ${s.runner.clicks}, grip ${s.runner.grip.map(c => title(c.cardCode)).join(', ')}`);
      for (const r of ranked.slice(0, 7)) console.log(`   ${r.score.toFixed(2).padStart(7)}  ${describeAction(s, r.action)}`);
    }
    gr.step();
    const a = gr.last!;
    if (a.player === 'runner' && a.type !== 'PASS' && a.type !== 'CONTINUE_RUN' && a.type !== 'RESOLVE_PROMPT') console.log(` -> ${describeAction(s, a)}`);
  }
  process.exit(0);
}
for (const b of BOARDS) {
  for (const planner of [true, false]) {
    for (const clicks of [4, 3, 2, 1]) {
      const line = playTurn(board(seed, b, clicks), planner);
      console.log(JSON.stringify({ group: b.group, card: title(b.card), planner, clicks, seed, iced: ICED, actions: line }));
    }
  }
}
