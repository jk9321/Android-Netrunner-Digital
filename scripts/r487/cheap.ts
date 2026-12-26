/** The r281 board with Neurospike left in the Corp's deck: what the new and the base Runner do, click by click, with the ranks. */
import { createAgent } from '../../src/ai';
import { createAgent as baseAgent } from '../../srcbase/ai';
import { activePrompt, executeAction, GameState, cardDef } from '../../src/core';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { HeuristicRunnerAI as BaseAI } from '../../srcbase/ai/runnerAI';
import { flatlineOdds } from '../../src/ai/damageClock';
import { scoreOdds } from '../../src/ai/scoreChance';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from '../../tests/helpers';
type Any = any;
export function twoRemotes(credits: number, expensive: string[], known: boolean, seed = 3): GameState {
  const s = newGame(seed); s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; s.runner.credits = credits;
  installIceForTest(s, '30055', 'remote1', true); installCorpForTest(s, '30044', 'remote1');
  for (const c of expensive) installIceForTest(s, c, 'remote2', true);
  installCorpForTest(s, '30044', 'remote2'); for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, '34116', sv, true); installIceForTest(s, '34116', sv, true); }
  if (known) for (const c of s.corp.servers.remote1.root) c.runnerKnows = true;
  installProgramForTest(s, '30006'); s.runner.stack.push(...s.runner.grip.splice(0)); startRunnerTurn(s); return s;
}
const name = (s: GameState, a: Any) => a.type + (a.targetServerId ? ' ' + a.targetServerId : '') + (a.cardInstanceId ? ' ' + ([...s.runner.grip].filter(c => c.instanceId === a.cardInstanceId).map(c => cardDef(c).title)[0] ?? '') : '');
if (import.meta.main) for (const known of [true, false]) for (const [tag, mk, AI] of [['new', createAgent, HeuristicRunnerAI], ['base', baseAgent, BaseAI]] as Any[]) {
  const corp = mk('corp'), runner = mk('runner'); let s = structuredClone(twoRemotes(9, ['30072', '30063'], known)); const t = s.turnNumber;
  console.log(`## ${tag}, agenda ${known ? 'known' : 'unknown'}; corp ${s.corp.credits}c, HQ ${s.corp.hq.length}, neurospikes ${[...s.corp.hq, ...s.corp.rd].filter(c => c.cardCode === '30049').length}`);
  for (let i = 0; i < 80 && !s.winner && s.turnNumber === t && s.activePlayer === 'runner'; i++) {
    const p = activePrompt(s); const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    const a = (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)) as Any;
    if (side === 'runner' && !p && !s.activeRun) {
      const r = asSide('runner', () => inDecision(s, 'runner', () => [scoreOdds(s, s.runner.grip.length), flatlineOdds(s, s.runner.grip.length, true)]));
      const rk = new AI({ planner: false }).rankMainActions(structuredClone(s)).slice(0, 5).map((q: Any) => `${name(s, q.action)} ${q.score.toFixed(1)}`).join(' | ');
      console.log(`  ${s.runner.clicks} clicks grip ${s.runner.grip.length} ${s.runner.credits}c score ${r[0].toFixed(2)} clock ${r[1].toFixed(3)} -> ${name(s, a)}   [${rk}]`);
    }
    s = executeAction(s, a);
  }
  console.log('  end: score', s.runner.score, 'grip', s.runner.grip.length);
}
