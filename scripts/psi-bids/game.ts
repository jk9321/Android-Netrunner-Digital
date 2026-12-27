/**
 * The Psi Games of a recorded human game (tests/fixtures/human-games/report-N.json): the bids made, the AI's mix now, and
 * what it keeps against the best reply beside the fixed 45/35/20 it replaced (in the side's own board score). With
 * money=1 each board also at other credits, both sides.
 *   npx vite-node scripts/psi-bids/game.ts -- <file> [money=1]
 */
import { readFileSync } from 'node:fs';
import '../../src/ai';
import { GameAction, GameState, SideCode, activePrompt, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { isPsiStep, psiBidOptions } from '../../src/core/scripts/effects';
import { modelling } from '../../src/ai/pricing';
import { bestMix, psiTable } from '../../src/ai/psiBid';

const args = process.argv.slice(2).filter(a => a !== '--');
const money = args.includes('money=1');
const report = JSON.parse(readFileSync(args[0], 'utf8'));
let s = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
s = { ...s, stops: report.startStops };

const worst = (table: number[][], mix: number[]) => Math.min(...table[0].map((_, j) => mix.reduce((sum, w, i) => sum + w * table[i][j], 0)));
const FIXED = [0.45, 0.35, 0.2];
/** `side`'s mix at its bid in `state`, with the credits given: the prompt's options follow the credits. */
function line(state: GameState, side: SideCode, corp: number, runner: number): string {
  const at = structuredClone(state);
  at.corp.credits = corp;
  at.runner.credits = runner;
  const p = activePrompt(at);
  if (p?.kind !== 'effect_choice') return '';
  p.options = psiBidOptions(at, side);
  const table = modelling(side, () => psiTable(at, side, p));
  if (!table) return 'refused';
  const mix = bestMix(table);
  const sum = FIXED.slice(0, table.length).reduce((n, x) => n + x, 0);
  const fixed = FIXED.slice(0, table.length).map(x => x / sum);
  const low = Math.min(...table.flat());
  return `corp ${corp}c runner ${runner}c | table ${table.map(row => row.map(x => (x - low).toFixed(2)).join(' ')).join(' ; ')} | mix ${mix.map(x => x.toFixed(2)).join('/')} | v best reply ${(worst(table, mix) - low).toFixed(2)}, fixed odds ${(worst(table, fixed) - low).toFixed(2)}`;
}

for (const move of report.moves as GameAction[]) {
  const p = activePrompt(s);
  if (p?.kind === 'effect_choice' && isPsiStep(p.source.step) && move.type === 'RESOLVE_PROMPT') {
    const run = s.activeRun;
    const at = run && s.corp.servers[run.server];
    console.log(`T${s.turnNumber} ${p.side} on ${run?.server} [${at?.root.map(c => `${cardDef(c).title}${c.advancementCounters || ''}`)}] HQ ${s.corp.hq.map(c => cardDef(c).title)} clicks ${s.runner.clicks}, bid then ${(move.choice as { optionId?: string }).optionId}`);
    console.log(`  ${line(s, p.side, s.corp.credits, s.runner.credits)}`);
    if (money) for (const c of [0, 1, 2, 5, 10]) for (const r of [0, 1, 2, 5, 10]) console.log(`  ${line(s, p.side, c, r)}`);
  }
  s = executeAction(s, move);
}
console.log('end', s.winner, s.corp.score, s.runner.score);
