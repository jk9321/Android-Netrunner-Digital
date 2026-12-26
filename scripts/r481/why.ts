import { CardInstance, GameState, createCardInstance } from '../../src/core';
import * as N from '../../src/ai/accessPrices'; import * as B from '../../srcbase/ai/accessPrices';
import { rankRunRows as rn } from '../../src/ai/runner/read'; import { rankRunRows as rb } from '../../srcbase/ai/runner/read';
import '../../src/ai'; import '../../srcbase/ai';
import { inDecision as dn } from '../../src/ai/handValues'; import { inDecision as db } from '../../srcbase/ai/handValues';
import { asSide as an } from '../../src/ai/pricing'; import { asSide as ab } from '../../srcbase/ai/pricing';
import { flatlineOdds, scoreOdds, scoreHitAfterClock, damageWorth, survivesClock } from '../../src/ai/damageClock';
import { installCorpForTest, newGame, startRunnerTurn } from '../../tests/helpers';
function board(grip: number, credits: number, clicks: number): GameState {
  const s = newGame(5); startRunnerTurn(s); s.corp.credits = 9;
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  const id = installCorpForTest(s, '35051', 'remote-1'); Object.assign(s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power: 2 } });
  s.corp.servers['remote-1'].ice.push({ ...createCardInstance(s, '30073'), isRezzed: true, faceUp: true } as never);
  s.runner.grip.length = grip; s.runner.clicks = clicks; s.runner.credits = credits; return s;
}
for (const [g, c, k] of [[2, 8, 4], [2, 4, 2], [3, 4, 2], [2, 8, 1]]) {
  const s = board(g, c, k); const p = s.corp.servers['remote-1'].root[0] as CardInstance;
  const n = an('runner', () => dn(s, 'runner', () => ({ net: N.trashNet(s, p, 'remote-1', undefined, g), step: N.trashClockStep(s, p, g), run: rn(s, [{ server: 'remote-1', options: {} }])[0]?.worth, odds: [0, 1, 2, 3, 4, 5].map(x => scoreOdds(s, x).toFixed(3)), clock: [0, 1, 2, 3].map(x => flatlineOdds(s, x, true).toFixed(3)), hit: scoreHitAfterClock(s, 1), dw: damageWorth(s, 1), surv: survivesClock(s) })));
  const b = ab('runner', () => db(s, 'runner', () => ({ net: B.trashNet(s, p, 'remote-1', undefined, g), run: rb(s, [{ server: 'remote-1', options: {} }])[0]?.worth })));
  console.log(g, c, k, '\n new', JSON.stringify(n), '\n base', JSON.stringify(b));
}
