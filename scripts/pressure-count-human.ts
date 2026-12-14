/**
 * Runner pressure count over Jeff's saved games where he plays the Runner (tests/fixtures/human-games, config.ai ===
 * 'corp'): per-turn and per-game rows (scripts/pressure-count/observe.ts). Also prints each game's deal config, so
 * scripts/pressure-count.ts replays the same deals with AI Runners.
 *   npx vite-node scripts/pressure-count-human.ts > jeff.json
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { PressureObserver } from './pressure-count/observe';

const dir = 'tests/fixtures/human-games';
const games: unknown[] = [];
const failed: string[] = [];
for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const obs = new PressureObserver();
  try {
    for (const move of report.moves as GameAction[]) {
      const before = s;
      s = executeAction(s, move);
      obs.step(before, move, s);
    }
    obs.finish(s);
  } catch (err) {
    failed.push(`${file}: ${String(err).slice(0, 120)}`);
    continue;
  }
  games.push({ file, deal: report.config, finished: s.winner != null, turns: obs.turns, game: obs.game });
}
console.log(JSON.stringify({ who: 'jeff', games, failed }));
