/**
 * R-C1 W1 commit 4 (brief rc1-w1-runner-question.md rev 1, "Plus the known reports"): for each of #59, #64, #66a, #71,
 * #72 and #79's boards, the walk's best line (src/ai/runner/runLine.ts) beside today's runScore, for the log
 * r-c1/w1/log.md: what the line is and whether it is the fix. Read only: nothing is played or changed.
 *
 * The boards are the pins' own (tests/runnerDecidedTwice.test.ts, runnerIssues64to66.test.ts, runnerIssues69to72.test.ts):
 * the saved game replayed to the move the pin names. The question is asked on the replayed board (the Runner's reading
 * reads only what the Runner sees of the ice: hiddenFromRunner; the worth's owners read the board as runScore does).
 *
 *   npx vite-node scripts/archive/runner-rework/w1-issues.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { runScore } from '../../../src/ai/runs';
import { runLine } from '../../../src/ai/runner/runLine';

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const load = (file: string): Saved => JSON.parse(readFileSync(file, 'utf8'));
const start = (r: Saved) => {
  const s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  return r.startStops ? { ...s, stops: r.startStops } : s;
};
/** The board before move `at`. */
function before(file: string, at: number): GameState {
  const r = load(file);
  let s = start(r);
  for (let i = 0; i < at; i++) s = executeAction(s, r.moves[i]);
  return s;
}
/** The board at the Runner's first run of `turn` (the pins' boardAt / boardAtRun). */
function atRun(file: string, turn: number): GameState {
  const r = load(file);
  let s = start(r);
  for (const m of r.moves) {
    if (s.turnNumber === turn && s.activePlayer === 'runner' && m.type === 'INITIATE_RUN') return s;
    s = executeAction(s, m);
  }
  throw new Error(`${file}: no Runner run in turn ${turn}`);
}

const BOARDS: { issue: string; board: () => GameState; server: string; note: string }[] = [
  ...[7, 8, 10].map(t => ({ issue: '#59', board: () => atRun('tests/fixtures/runner-facts/issues/issue-59.json', t), server: 'remote-1', note: `T${t}, Brân 1.0 and Bumi 1.0 (bioroid clicks)` })),
  { issue: '#64', board: () => atRun('tests/fixtures/runner-issues/issue-64.json', 4), server: 'remote-2', note: 'T4, rezzed Semak-samun, no fracter' },
  ...[15, 16].map(t => ({ issue: '#66a', board: () => atRun('tests/fixtures/runner-issues/issue-66.json', t), server: 'remote-3', note: `T${t}, two rezzed Brân 1.0` })),
  ...[148, 163, 201, 221].map(at => ({ issue: '#71', board: () => before('tests/fixtures/runner-issues/issue-71.json', at), server: 'remote-2', note: `move ${at}, rezzed Lamplighter, under 3 credits` })),
  { issue: '#72', board: () => before('tests/fixtures/runner-issues/issue-72.json', 113), server: 'remote-3', note: 'move 113, rezzed Karunā, no killer' },
  { issue: '#79', board: () => before('tests/fixtures/runner-issues/issue-79.json', 141), server: 'hq', note: 'move 141 (Echelon installed), rezzed Lamplighter, untagged' },
];

const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : String(x));
for (const b of BOARDS) {
  const s = b.board();
  const sv = s.corp.servers[b.server];
  const ice = (sv?.ice ?? []).map(c => `${cardDef(c).title}${c.isRezzed ? '' : '?'}`).join(', ');
  const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => cardDef(c).title).join(', ');
  const rs = runScore(s, b.server);
  const r = runLine(s, b.server);
  const line = r.line.map(x => {
    if (x.kind === 'break') return `break [${x.broken.join(',')}]${x.clicks ? ` clicks ${x.clicks}` : ''}${x.botulus ? ` botulus ${x.botulus}` : ''}`;
    if (x.kind === 'unless' || x.kind === 'toll') return `${x.kind} ${x.answer}`;
    return x.kind;
  });
  console.log(`${b.issue} ${b.note}: ${b.server} [${ice}] rig [${rig}] credits ${s.runner.credits} clicks ${s.runner.clicks} grip ${s.runner.grip.length} tags ${s.runner.tags}`);
  console.log(`  runScore ${f3(rs)}; walk worth ${f3(r.worth)}, ${r.refused ? `refused ${r.refused}` : `end ${r.end?.kind ?? 'none'} (pool ${r.end?.pool}, clicks ${r.end?.clicks}, tags ${r.end?.tags}, damage ${r.end?.damage})`}; line: ${line.join(' > ') || '(none)'}`);
}
