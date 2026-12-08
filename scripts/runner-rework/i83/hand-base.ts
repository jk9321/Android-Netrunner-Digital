/**
 * I83 (Corp coordinator ask 21:23Z, pin 1): certainHandCards for both owners at every turn start of every human-game file
 * (the step-1 boards), written from the tree this runs in. Run on beta's tip (the base) to write the fixture the pin in
 * tests/i83HqKnowledge.test.ts compares with:
 *   OUT=tests/fixtures/i83/certain-hand-base.json npx vite-node scripts/runner-rework/i83/hand-base.ts
 * NEW=1 adds only the human games the base has no boards for, keeping every pinned board as it is (the playtest-game
 * workflow runs it when it saves a game, so a new game joins the pin instead of being skipped).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { GameAction, GameState, actingSide, createInitialGameState, executeAction } from '../../../src/core';
import { certainHandCards } from '../../../src/core/engine/helpers';
import { deckGameSetup } from '../../../src/data/decks';

const onlyNew = process.env.NEW === '1';
const out: Record<string, string> = onlyNew ? JSON.parse(readFileSync(process.env.OUT!, 'utf8')) : {};
const pinned = new Set(Object.keys(out).map(k => k.split('@')[0]));
const dir = 'tests/fixtures/human-games';
for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && !pinned.has(f)).sort()) {
  const report = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const seen = new Set<string>();
  for (const [i, move] of (report.moves as GameAction[]).entries()) {
    const key = `${s.activePlayer}${s.turnNumber}`;
    if (!seen.has(key) && !s.activeRun && s.pendingPrompts.length === 0 && actingSide(s) === s.activePlayer) {
      seen.add(key);
      for (const owner of ['corp', 'runner'] as const) out[`${f}@${i}:${owner}`] = certainHandCards(s, owner).map(c => c.instanceId).join(',');
    }
    try {
      s = executeAction(s, move);
    } catch {
      break;
    }
  }
}
writeFileSync(process.env.OUT ?? '/dev/stdout', `${JSON.stringify(out, null, 0)}\n`);
