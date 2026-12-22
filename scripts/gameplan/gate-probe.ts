/**
 * The Corp's run gate in the Runner's view (effectValues.ts passOdds `view`) on report-107 move 12 after Send a Message
 * goes on remote-1 behind Attini: each part the gate weighs, in the Corp's frame, with Attini unrezzed and rezzed (REZ=1).
 *   [REZ=1] npx vite-node scripts/gameplan/gate-probe.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { runPrices } from '../../src/ai/runs';
import { unseenStealWorth } from '../../src/ai/accessPrices';
import { remoteAgendaOdds } from '../../src/ai/serverOdds';
import { icePrice } from '../../src/ai/iceCosts';
import { spendCost } from '../../src/ai/subroutineCosts';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { agendaOdds, stealOdds } from '../../src/ai/effectValues';
import { laterTurns } from '../../src/ai/iceValues';

const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-107.json', 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
for (let i = 0; i < 12; i++) s = executeAction(s, report.moves[i]);
s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-21', targetServerId: 'remote-1' } as GameAction);
if (process.env.REZ) {
  s = structuredClone(s);
  for (const ice of s.corp.servers['remote-1'].ice) Object.assign(ice, { isRezzed: true, runnerKnows: true });
}
const v = corpDecisionView(s);
inDecision(v, 'corp', () => {
  const b = laterTurns(v);
  const sv = b.corp.servers['remote-1'];
  const ice = sv.ice[0];
  const price = ice.isRezzed ? runPrices(b, [ice])?.get(ice.instanceId) : icePrice(b, ice);
  const odds = remoteAgendaOdds(b, sv, sv.root[0]);
  const points = agendaOdds(b).points;
  const sure = unseenStealWorth(b, P(K.denyCentral), points); // an unadvanced card: the central share, as serverWorth
  const worth = odds * sure;
  console.log(JSON.stringify({ rezzed: ice.isRezzed, grip: b.runner.grip.length, credits: b.runner.credits, corpCredits: b.corp.credits, price, cost: price ? spendCost(b, price.credits) + price.value : null, agendaOdds: odds, points, stealWorthSure: sure, worth, steal: stealOdds(v, 'remote-1') }));
});
