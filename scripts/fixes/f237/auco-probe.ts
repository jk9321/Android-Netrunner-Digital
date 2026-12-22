/** F237 step 0: AU Co.'s 'use' vs 'no' on #93's boards, decomposed (counter worth, card rates, hand values). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '../../../src/ai';
import { answerPrompt } from '../../../src/ai/prompts';
import { simulate } from '../../../src/ai/promptOutcome';
import { corpBoardValue, evaluate, handAndClicks, handCount, sideStrength } from '../../../src/ai/evaluate';
import { countersWorth } from '../../../src/ai/counterValues';
import { counterWorth } from '../../../src/ai/counterValues';
import { cardRate, handFilter } from '../../../src/ai/valueModel';
import { ownHandValue } from '../../../src/ai/handValues';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';

const n = process.argv.at(-1);
const report = JSON.parse(readFileSync(resolve(`tests/fixtures/human-games/report-${n}.json`), 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
const f = (x: number) => x.toFixed(2);
for (const m of report.moves as GameAction[]) {
  const p = s.pendingPrompts[0];
  if (p?.side === 'corp' && 'source' in p && p.source.cardCode === '35046' && p.source.step === 'use') {
    const b = structuredClone(s);
    const pid = p.id;
    const no = simulate(b, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: pid, choice: { kind: 'effect_choice', optionId: 'no' } })!;
    const used = simulate(b, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: pid, choice: { kind: 'effect_choice', optionId: 'use' } })!;
    const pick = answerPrompt(structuredClone(used), 'corp', undefined);
    const use = simulate(used, pick)!;
    const cw = counterWorth(b, b.corp.identity, 'power');
    console.log(
      `T${b.turnNumber} rd=${b.corp.rd.length} hq=${b.corp.hq.length} lim=${b.corp.handSizeLimit} counters=${b.corp.identity.counters?.power ?? '?'} ` +
        `counterWorth(1)=${f(cw)} rateNow=${f(cardRate(b, 'corp', 'now'))} rateLater=${f(cardRate(b, 'corp', 'later'))} filter=${f(handFilter())} | ` +
        `hac=${f(handAndClicks(use, 'corp', 'corp') - handAndClicks(no, 'corp', 'corp'))} board=${f(corpBoardValue(use, 'corp') - corpBoardValue(no, 'corp'))} pow=${f(countersWorth(use, use.corp.identity, 'power') - countersWorth(no, no.corp.identity, 'power'))} corpSide=${f(sideStrength(use, 'corp') - sideStrength(no, 'corp'))} runnerSide=${f(sideStrength(use, 'runner', 'corp') - sideStrength(no, 'runner', 'corp'))} ` +
        `eval use-no=${f(evaluate(use, 'corp') - evaluate(no, 'corp'))} handCount use-no=${f(handCount(use, 'corp', 'corp') - handCount(no, 'corp', 'corp'))} ownHand use-no=${f(ownHandValue(use, 'corp') - ownHandValue(no, 'corp'))}`
    );
  }
  s = executeAction(s, m);
}
