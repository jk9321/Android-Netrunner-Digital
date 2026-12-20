/**
 * R-308 pin finder: at Runner turn starts of Jeff's games where HQ holds 2+ agendas, the ranking's score of RUN hq and of
 * each run on a remote whose root is one unadvanced facedown card behind ice ("K " lines). Run on two trees and join.
 *   npx vite-node scripts/r308/rankpin.ts
 */
import '../../src/ai'; // the AI entry: loads the Corp side and the oracle's play-out
import { readFileSync, readdirSync } from 'node:fs';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { zoneAgendaOdds } from '../../src/ai/hiddenPool';

const isTurnStart = (s: GameState) => s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.runner.clicks >= 4;
const dir = 'tests/fixtures/human-games';
for (const f of readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f))) {
  const r = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  let last = -1;
  for (const [i, m] of (r.moves as GameAction[]).entries()) {
    if (m.player === 'runner' && isTurnStart(s) && s.turnNumber !== last) {
      last = s.turnNumber;
      const hqAg = s.corp.hq.filter(c => getCardDefinition(c.cardCode).type_code === 'agenda').length;
      if (hqAg >= 2) {
        const ranked = new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s));
        const score = (id: string) => ranked.find(x => x.action.type === 'INITIATE_RUN' && x.action.targetServerId === id)?.score;
        const remotes = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length >= 1 && v.root.length === 1 && hiddenFromRunner(v.root[0]) && v.root[0].advancementCounters === 0);
        const z = zoneAgendaOdds(s);
        console.log('K ' + JSON.stringify({ game: f, move: i, turn: s.turnNumber, hq: s.corp.hq.length, hqAg, zoneHq: +z.hq.toFixed(3), runHq: score('hq'), top: ranked[0] ? `${ranked[0].action.type}:${'targetServerId' in ranked[0].action ? ranked[0].action.targetServerId : ''}` : '-', remotes: remotes.map(v => ({ id: v.id, ice: v.ice.length, score: score(v.id) })) }));
      }
    }
    try { s = executeAction(s, m); } catch { break; }
  }
}
