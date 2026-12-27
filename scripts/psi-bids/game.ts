/** The Psi Games of a recorded human game (tests/fixtures/human-games/report-N.json): the bids made and the AI's mix now. `npx vite-node scripts/psi-bids/game.ts -- <file>` */
import { readFileSync } from 'node:fs';
import '../../src/ai';
import { activePrompt, cardDef, createInitialGameState, executeAction, GameAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { isPsiStep } from '../../src/core/scripts/effects';
import { modelling } from '../../src/ai/pricing';
import { psiMix } from '../../src/ai/psiBid';

const report = JSON.parse(readFileSync(process.argv.slice(2).filter(a => a !== '--')[0], 'utf8'));
let s = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
s = { ...s, stops: report.startStops };
for (const move of report.moves as GameAction[]) {
  const p = activePrompt(s);
  if (p?.kind === 'effect_choice' && isPsiStep(p.source.step) && move.type === 'RESOLVE_PROMPT') {
    const run = s.activeRun;
    const at = run && s.corp.servers[run.server];
    const mix = modelling(p.side, () => psiMix(s, p.side, p))?.map(x => x.toFixed(2)).join(' / ');
    console.log(`T${s.turnNumber} ${p.side} on ${run?.server} [${at?.root.map(c => `${cardDef(c).title}${c.advancementCounters || ''}`)}] HQ ${s.corp.hq.map(c => cardDef(c).title)} | corp ${s.corp.credits}c runner ${s.runner.credits}c clicks ${s.runner.clicks} | bid ${JSON.stringify((move.choice as { optionId?: string }).optionId)} | mix now ${mix}`);
  }
  s = executeAction(s, move);
}
console.log('end', s.winner, s.corp.score, s.runner.score);
