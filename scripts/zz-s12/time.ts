// R-390 S12 cost (scratch, never committed): chooseAction time on the same boards of Jeff's recorded games, both sides.
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
const out = process.env.OUT!;
const every = Number(process.env.EVERY ?? 12);
const dir = 'tests/fixtures/human-games/';
const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort();
const shard = Number(process.env.SHARD ?? 0), of = Number(process.env.OF ?? 1);
for (const [fi, file] of files.entries()) {
  if (fi % of !== shard) continue;
  const report = JSON.parse(readFileSync(dir + file, 'utf8'));
  if (!report.moves?.length) continue;
  let s: GameState = report.startsAt === 'state' ? report.state : createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  let k = 0;
  for (const move of report.moves as GameAction[]) {
    if (!s.activeRun && (k++ % every === 0)) {
      const side = s.activePlayer;
      const a = createAgent(side);
      const t0 = performance.now();
      let err = '';
      try { a.chooseAction(structuredClone(s)); } catch (e) { err = String(e).slice(0, 80); }
      appendFileSync(out, JSON.stringify({ key: `${file}#${k}`, side, ms: performance.now() - t0, err }) + '\n');
    }
    try { s = executeAction(s, move); } catch { break; }
  }
}
