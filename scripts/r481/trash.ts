/** Built boards: what the build pays to trash a Phật it could simply outdraw, by grip, cost of the way in and clicks. */
import { GameState, cardDef, isLegalAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { createAgent as createBase } from '../../srcbase/ai';
import { flatlineOdds, scoreOdds } from '../../src/ai/damageClock';
import { installCorpForTest, newGame, startRunnerTurn } from '../../tests/helpers';
import { createCardInstance } from '../../src/core';
import { inDecision } from '../../tests/helpers/pricing';
import { GameRunner } from '../../src/ai/playout';
const ICE: Record<string, string> = { none: '', damage: '30039', tax: '30073' };
function board(grip: number, credits: number, clicks: number, ice: string, down: number): GameState {
  const s = newGame(5); startRunnerTurn(s); s.corp.credits = 9;
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  const id = installCorpForTest(s, '35051', 'remote-1'); Object.assign(s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power: 2 } });
  if (ice) s.corp.servers['remote-1'].ice.push({ ...createCardInstance(s, ice), isRezzed: true, faceUp: true } as never);
  if (down >= 0) { const d = installCorpForTest(s, '30067', 'remote-2'); Object.assign(s.corp.servers['remote-2'].root.find(c => c.instanceId === d)!, { advancementCounters: down }); s.corp.servers['remote-2'].ice.push({ ...createCardInstance(s, '30073'), isRezzed: true, faceUp: true } as never, { ...createCardInstance(s, '30073'), isRezzed: true, faceUp: true } as never); }
  s.runner.grip.length = Math.min(grip, s.runner.grip.length); s.runner.clicks = clicks; s.runner.credits = credits; return s;
}
console.log('ice', ...Object.entries(ICE).map(([k, c]) => (c ? `${k}=${cardDef({ cardCode: c } as never).title}` : k)));
for (const ice of Object.keys(ICE)) for (const down of [-1, 0, 1, 2]) for (const grip of [2, 3, 4]) for (const [credits, clicks] of [[8, 4], [8, 1], [4, 2]]) {
  const out: string[] = [];
  for (const [name, mk] of [['base', createBase], ['new', createAgent]] as const) {
    const s = board(grip, credits, clicks, ICE[ice], down);
    const g = new GameRunner(s, { corp: createBase('corp', 'normal'), runner: mk('runner', 'normal') } as never);
    const did: string[] = []; let i = 0;
    while (g.state.activePlayer === 'runner' && !g.state.winner && i++ < 200 && g.step()) { const a = g.last as any; if (a.player === 'runner' && ['DRAW_CARD', 'GAIN_CREDIT', 'INITIATE_RUN', 'INSTALL_CARD', 'PLAY_OPERATION_OR_EVENT', 'TRASH_ACCESSED_CARD'].includes(a.type)) did.push(({ DRAW_CARD: 'draw', GAIN_CREDIT: 'cr', INSTALL_CARD: 'inst', PLAY_OPERATION_OR_EVENT: 'event', INITIATE_RUN: 'run ' + a.targetServerId } as any)[a.type] ?? a.type); }
    const up = g.state.corp.servers['remote-1']?.root.length;
    out.push(`${name}: ${did.join(',')} -> grip ${g.state.runner.grip.length} cr ${g.state.runner.credits}${up ? '' : ' PHAT GONE'}${g.state.winner ? ' DEAD' : ''}`);
  }
  const s = board(grip, credits, clicks, ICE[ice], down);
  const [o, f] = inDecision(s, 'runner', () => [scoreOdds(s, grip), flatlineOdds(s, grip, true)]);
  console.log(`${ice} counters ${down} grip ${grip} cr ${credits} clicks ${clicks} | odds ${o.toFixed(2)} clock ${f.toFixed(2)}${out[0].slice(4) === out[1].slice(3) ? ' SAME ' + out[1] : '\n   ' + out.join('\n   ')}`);
}
void isLegalAction;
