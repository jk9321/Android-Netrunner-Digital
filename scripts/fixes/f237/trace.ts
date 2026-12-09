/**
 * F237 step 0: replay a human-game report and, at each Corp turn-start draw prompt (Cohort Guidance's mode, AU Co.'s
 * use), print the answer the game took (and the card its next pick named) and the AI's answer on the branch.
 * Run: npx vite-node scripts/fixes/f237/trace.ts -- 93
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '../../../src/ai';
import { answerPrompt, chainStats } from '../../../src/ai/prompts';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';

const n = process.argv.at(-1);
const report = JSON.parse(readFileSync(resolve(`tests/fixtures/human-games/report-${n}.json`), 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
const title = (c: { cardCode: string }) => cardDef(c as never).title.slice(0, 18);
const moves = report.moves as GameAction[];
for (let i = 0; i < moves.length; i++) {
  const m = moves[i];
  const p = s.pendingPrompts[0];
  if (p?.side === 'corp' && 'source' in p && ((p.source.cardCode === '34108' && p.source.step === 'mode') || (p.source.cardCode === '35046' && p.source.step === 'use'))) {
    chainStats.on = true;
    chainStats.capped.clear();
    const a = answerPrompt(structuredClone(s), 'corp', undefined);
    const opt = (x: GameAction) => (x.type === 'RESOLVE_PROMPT' && x.choice.kind === 'effect_choice' ? x.choice.optionId : '?');
    const next = moves[i + 1];
    const pick = next?.type === 'RESOLVE_PROMPT' && next.choice.kind === 'effect_cards' ? next.choice.cardInstanceIds.map(id => [...s.corp.hq, ...s.corp.rd].find(c => c.instanceId === id)).filter(Boolean).map(c => title(c!) + ':' + cardDef(c!).type_code).join('+') : '';
    const capped = [...chainStats.capped.values()].reduce((x, y) => x + y, 0);
    const scores = (capped ? `CAPPED[${[...chainStats.capped.keys()].join(",")}] ` : '');
    console.log(
      `T${s.turnNumber} ${p.source.cardCode === '34108' ? 'Cohort' : 'AU Co.'} rd=${s.corp.rd.length} cr=${s.corp.credits} hq=[${s.corp.hq.map(title).join(', ')}] game=${opt(m)}${pick ? `(${pick})` : ''} priced=${opt(a)} ${scores}`
    );
  }
  s = executeAction(s, m);
}
console.log('end', s.winner, 'turn', s.turnNumber);
