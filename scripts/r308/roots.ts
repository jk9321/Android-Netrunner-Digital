/** R-308 step 0: each facedown remote root card at the Runner's turn starts of Jeff's games: priced agenda odds (today's
 * remoteAgendaOdds, with and without the ice bump) against what it is. One JSON line per card ("R "). */
import { readFileSync, readdirSync } from 'node:fs';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { hiddenFromRunner, runnerRootKinds } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { remoteAgendaOdds } from '../../src/ai/serverOdds';
import { onePool, rootAgendaOdds } from '../../src/ai/hiddenPool';
const dir = 'tests/fixtures/human-games';
const isTurnStart = (s: GameState) => s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.runner.clicks >= 4;
for (const f of readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f))) {
  const r = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  let last = -1;
  for (const m of r.moves as GameAction[]) {
    if (m.player === 'runner' && isTurnStart(s) && s.turnNumber !== last) {
      last = s.turnNumber;
      for (const sv of Object.values(s.corp.servers)) for (const c of sv.root) {
        if (!hiddenFromRunner(c) || runnerRootKinds(s, c)?.upgradeOnly) continue;
        console.log('R ' + JSON.stringify({ game: f, ai: r.config.ai, turn: s.turnNumber, ice: sv.ice.length, adv: c.advancementCounters, priced: +remoteAgendaOdds(s, sv, c).toFixed(3), base: +rootAgendaOdds(s, onePool(s, 'runner'), c).toFixed(3), type: getCardDefinition(c.cardCode).type_code }));
      }
    }
    try { s = executeAction(s, m); } catch { break; }
  }
}
