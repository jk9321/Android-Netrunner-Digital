/**
 * R-C2 Part 0 C5: the Wildcat Strike pin's trace (tests/playOverHold.test.ts:75, KNOWN_GAPS; tracker R-75), by the tuning
 * ladder. The pin's own board (turn 1, a starter grip of two cards plus Wildcat Strike, 2 and 6 credits, 4 clicks), ranked
 * by the planner-off Runner as the pin does; for the play row and the credit row: the board each leaves, the Corp's
 * answer to Wildcat's choice (scoreMain's prompt follow), and evaluate's terms on each board (the eval tree's rc2Terms).
 *   npx vite-node scripts/archive/runner-rework/rc2/wildcat-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOOKS, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

async function main() {
  const E = await loadTree('eval', makeTree(join(tmpdir(), 'rc2-wildcat'), 'eval', HOOKS));
  const helpers = await import(/* @vite-ignore */ join(process.cwd(), 'tests', 'helpers.ts'));
  const C = E.core;
  const ev = E.m['ai/evaluate.ts'];
  const prompts = E.m['ai/prompts.ts'];
  for (const extra of [0, 4]) {
    const state = helpers.newGame(3);
    state.id = `${state.id}-wildcat-${extra}`;
    state.turnStep = null;
    state.priority = undefined;
    helpers.startRunnerTurn(state);
    const card = C.createCardInstance(state, '30002');
    state.runner.grip = [...state.runner.grip.slice(0, 2), card];
    state.runner.credits = 2 + extra;
    const agent = new E.m['ai/runnerAI.ts'].HeuristicRunnerAI({ synergy: true, planner: false });
    const ranked = agent.rankMainActions(state);
    const play = ranked.find((r: any) => r.action.cardInstanceId === card.instanceId);
    const credit = ranked.find((r: any) => r.action.type === 'GAIN_CREDIT');
    console.log(`\n${extra ? '6' : '2'} credits: play ${play?.score.toFixed(3)}, credit ${credit?.score.toFixed(3)}; first ${ranked[0].action.type}`);
    const before = ev.rc2Terms(state);
    E.m['ai/pricing.ts'].asSide('runner', () => {
      for (const [name, action] of [
        ['play', play.action],
        ['credit', credit.action],
      ] as const) {
        let s = prompts.simulate(state, action);
        const steps: string[] = [];
        for (let i = 0; i < 3 && s; i++) {
          const p = C.activePrompt(s);
          if (!p) break;
          const ans = prompts.answerPrompt(s, p.side, agent.knownCards(), true);
          steps.push(`${p.side}:${JSON.stringify(ans.choice ?? ans.type).slice(0, 60)}`);
          s = prompts.simulate(s, ans);
        }
        const t = ev.rc2Terms(s);
        const d = Object.fromEntries(Object.keys(t).map(k => [k, +(t[k] - before[k]).toFixed(3)]).filter(([, v]) => Math.abs(v as number) > 1e-6));
        console.log(`  ${name}: answers ${steps.join(' ') || '-'}; credits ${s.runner.credits}, grip ${s.runner.grip.length}, clicks ${s.runner.clicks}; evaluate - before ${(ev.evaluate(s, 'runner') - ev.evaluate(state, 'runner')).toFixed(3)}; by term ${JSON.stringify(d)}`);
      }
    });
  }
}
main();
