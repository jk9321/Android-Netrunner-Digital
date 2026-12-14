/**
 * PF1 fire-count reader: for a dumped board (lockstep.ts DUMP_DIR), each server's run line on this tree and on OLD_AI's
 * (worth, breach part, reaches, end pool), and the Fencer Fueno credits, so a moved pick can be read.
 *   OLD_AI=/tmp/wt-base npx vite-node scripts/runner-rework/pf1/explain.ts -- <board.json>...
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type GameState, executeAction } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { runLine } from '../../../src/ai/runner/runLine';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { inDecision } from '../../../tests/helpers/pricing';

const base = resolve(process.env.OLD_AI ?? 'old');
await import(`${base}/src/ai/index.ts`);
void executeAction;
void createAgent;
const oRun = (await import(`${base}/src/ai/runner/runLine.ts`)) as { runLine: typeof runLine };
const oView = (await import(`${base}/src/ai/turnPlanner.ts`)) as { runnerDecisionView: typeof runnerDecisionView };
const oHelp = (await import(`${base}/tests/helpers/pricing.ts`)) as { inDecision: typeof inDecision };
for (const f of process.argv.slice(2).filter(a => a !== '--')) {
  const s = JSON.parse(readFileSync(f, 'utf8')) as GameState;
  const fueno = s.runner.rig.resources.filter(c => c.cardCode === '26007').map(c => c.tokens.credit ?? 0);
  console.log(`== ${f} T${s.turnNumber} ${s.activePlayer} pool ${s.runner.credits} clicks ${s.runner.clicks} fueno ${fueno} corp ${s.corp.credits}`);
  for (const id of Object.keys(s.corp.servers)) {
    const n = inDecision(s, 'runner', () => runLine(runnerDecisionView(structuredClone(s)), id, {}));
    const o = oHelp.inDecision(s, 'runner', () => oRun.runLine(oView.runnerDecisionView(structuredClone(s)), id, {}));
    const fmt = (a: typeof n) => `worth ${a.worth.toFixed(2)} breach ${(a.parts?.breach ?? 0).toFixed(2)} reach ${a.reaches} endpool ${a.end?.pool}`;
    const root = s.corp.servers[id].root.map(c => `${c.cardCode}${c.isRezzed ? 'R' : ''}`).join(',');
    if (Math.abs(n.worth - o.worth) > 1e-9) console.log(`  ${id} [${root}] ice ${s.corp.servers[id].ice.length}: NEW ${fmt(n)} | OLD ${fmt(o)}`);
  }
}
