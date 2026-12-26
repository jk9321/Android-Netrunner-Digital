import '../../src/ai';
import type { GameState } from '../../src/core';
import { getCardDefinition } from '../../src/core';
import { revealInHand } from '../../src/core/engine/helpers';
import '../../src/ai';
import { evaluate, damageClock } from '../../src/ai/evaluate';
import { flatlineOdds, scoreOdds, agendaScorable, scoreHitAfterClock } from '../../src/ai/damageClock';
import { stealHit, trashClockStep } from '../../src/ai/accessPrices';
import { installCorpForTest, newGame, startRunnerTurn } from '../../tests/helpers';
import { inDecision } from '../../tests/helpers/pricing';
const PHAT='35051', FUJII='34040', BITW='33039', HEDGE='30075', D='33102';
export function board(hq: string[], up: [string, number][], down: [string, number, boolean][], grip: number): GameState {
  const s = newGame(5); startRunnerTurn(s); s.corp.credits = 9;
  s.corp.hq = s.corp.hq.map((c, i) => ({ ...c, cardCode: hq[i] ?? HEDGE })); revealInHand(s, 'corp', s.corp.hq.slice(0, hq.length));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: HEDGE }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  up.forEach(([code, n], i) => { const id = installCorpForTest(s, code, `remote-${i + 1}`); Object.assign(s.corp.servers[`remote-${i + 1}`].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power: n } }); });
  down.forEach(([code, adv, known], i) => { const id = installCorpForTest(s, code, `remote-${i + 6}`); Object.assign(s.corp.servers[`remote-${i + 6}`].root.find(c => c.instanceId === id)!, { advancementCounters: adv, ...(known ? { runnerKnows: true } : {}) }); });
  s.runner.grip.length = grip; s.runner.clicks = 0; return s;
}
const f = (x: number) => x.toFixed(3);
const show = (name: string, mk: (g: number) => GameState, truth: (g: number) => string) => {
  const row = [1, 2, 3, 4, 5].map(g => { const s = mk(g); return inDecision(s, 'runner', () => `grip ${g}: score ${f(scoreOdds(s, g))} die ${f(flatlineOdds(s, g, true))} (true ${truth(g)}) eval ${evaluate(s, 'runner').toFixed(1)}`); });
  console.log('## ' + name + '\n' + row.join('\n'));
};
const F4: [string, number, boolean][] = [[FUJII, 3, true]];


show('unknown card with 2 counters, one Phat', g => board([], [[PHAT, 2]], [['30069', 2, false]], g), g => (g < 3 ? 'score' : '0'));
show('unknown card with 2 counters, two Phat', g => board([], [[PHAT, 2], [PHAT, 2]], [['30069', 2, false]], g), g => (g < 6 ? 'score' : '0'));
show('Phat, then Djupstad with the known agenda', g => { const s = board([], [[PHAT, 2], [D, 0]], [], g); const id = installCorpForTest(s, '30069', 'remote-2'); Object.assign(s.corp.servers['remote-2'].root.find(c => c.instanceId === id)!, { advancementCounters: 2, runnerKnows: true }); return s; }, g => (g < 4 ? '1' : '0'));

show('two Phat (3 + 1)', g => board([], [[PHAT, 2], [PHAT, 0]], [['30069', 2, true]], g), g => (g < 4 ? '1' : '0'));
show('two Phat (3 + 3), Djupstad between them holds the known agenda (7 with the core)', g => { const s = board([], [[PHAT, 2], [D, 0], [PHAT, 2]], [], g); const id = installCorpForTest(s, '30069', 'remote-2'); Object.assign(s.corp.servers['remote-2'].root.find(c => c.instanceId === id)!, { advancementCounters: 2, runnerKnows: true }); return s; }, g => '1');
for (const n of [1, 2]) { const row = [1, 2, 3, 4, 5].map(g => { const s = newGame(5); startRunnerTurn(s); s.corp.credits = 9; for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id]; for (let i = 0; i < n; i++) { const id = installCorpForTest(s, PHAT, `remote-${i + 1}`); Object.assign(s.corp.servers[`remote-${i + 1}`].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power: 2 } }); } const d = installCorpForTest(s, '30067', 'remote-8'); void d; s.runner.grip.length = Math.min(5, g); s.runner.clicks = 0; return inDecision(s, 'runner', () => `grip ${g}: score ${f(scoreOdds(s, g))} die ${f(flatlineOdds(s, g, true))}`); }); console.log(`## unsure score, ${n} Phat\n` + row.join('\n')); }
