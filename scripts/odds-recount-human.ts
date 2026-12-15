/**
 * Odds re-count over Jeff's saved games (tests/fixtures/human-games): the same counts as scripts/odds-recount.ts, split
 * by who played the Corp (Jeff, or the AI against Jeff's Runner), since a facedown card's odds are the Corp player's habit.
 *   npx vite-node scripts/odds-recount-human.ts > human.json
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { Observer, newCounts } from './odds-recount/observe';

const dir = 'tests/fixtures/human-games';
const out = { jeffCorp: newCounts(), aiCorp: newCounts(), files: { jeffCorp: [] as string[], aiCorp: [] as string[], failed: [] as string[] } };
for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  if (!report.moves?.length || !report.config) continue;
  const who = report.config.ai === 'runner' ? 'jeffCorp' : 'aiCorp';
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const counts = newCounts();
  const obs = new Observer(counts);
  try {
    for (const move of report.moves as GameAction[]) {
      const before = s;
      s = executeAction(s, move);
      obs.step(before, move, s);
    }
    obs.finish(s);
  } catch (err) {
    out.files.failed.push(`${file}: ${String(err).slice(0, 120)}`);
    continue;
  }
  // a finished game only: merge its counts
  const { merge } = await import('./odds-recount/observe');
  merge(out[who], counts);
  out.files[who].push(file);
}
console.log(JSON.stringify(out));
