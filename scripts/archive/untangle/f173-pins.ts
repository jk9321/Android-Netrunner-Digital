/**
 * F173 step 0 item 5 (brief rev 1 pins): each pin board answered by each arm's tree (scripts/archive/untangle/f173-arms.ts: base =
 * beta, c1, c12, c123, c13), with the run term's parts on that tree: runLoss, the "no" board's score, the paid "yes"
 * board's score (the Corp's own trash pick), and F171b's compare (paid yes against no less runLoss). Measurement only.
 *
 *   npx vite-node scripts/archive/untangle/f173-pins.ts -- F=<state.json> MODS='<js>|<js>' [ARMS=base,c1,c12,c123]
 * A MOD is a function body of (s, core) run on a clone of the state (as the red team's q4.ts).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeTree, readArgs } from '../../untangle/trees';
import { F173_ARMS } from './f173-arms';

readArgs();
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f173-pins');
const ARMS = (process.env.ARMS ?? 'base,c1,c12,c123').split(',');
const s0: any = JSON.parse(readFileSync(process.env.F!, 'utf8'));
const MODS = (process.env.MODS ?? 'true').split('|');
const f = (x: number) => x.toFixed(2);

async function main() {
  const trees: Record<string, any> = {};
  for (const arm of ARMS) {
    const dir = makeTree(root, arm, F173_ARMS[arm]);
    const imp = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
    await imp('ai/index.ts');
    trees[arm] = { ai: await imp('ai/index.ts'), core: await imp('core/index.ts'), prompts: await imp('ai/prompts.ts'), hv: await imp('ai/handValues.ts'), pools: await imp('ai/corp/pools.ts'), ev: await imp('ai/evaluate.ts') };
  }
  for (const mod of MODS) {
    console.log(`[${mod.slice(0, 120)}]`);
    for (const arm of ARMS) {
      const { ai, core, prompts, hv, pools, ev } = trees[arm];
      const s: any = structuredClone(s0);
      new Function('s', 'core', mod)(s, core);
      // The played agent's answer (Normal), the answer that counts; and answerPrompt outside a decision frame
      const ans: any = ai.createAgent('corp', 'normal').chooseAction(structuredClone(s));
      const bare: any = prompts.answerPrompt(structuredClone(s), 'corp', undefined, true);
      let line = '';
      hv.inDecision(s, 'corp', () => {
        const p: any = core.activePrompt(s);
        const opts = prompts.promptAnswers(s, 'corp', true) as any[];
        const yes = opts.find(a => a.choice.optionId === 'yes');
        const no = opts.find(a => a.choice.optionId === 'no');
        if (!yes || !no) return void (line = 'no yes/no prompt');
        const yb: any = prompts.simulate(s, yes);
        const nb: any = prompts.simulate(s, no);
        const tr: any = prompts.answerPrompt(yb, 'corp', undefined, true);
        const paid: any = prompts.simulate(yb, tr);
        const L = pools.runLoss(s);
        const noScore = prompts.withChainWork(s, (at: any) => prompts.scoreAnswer(s, p, no, nb, 'corp', undefined, true, at));
        const y2 = prompts.withChainWork(yb, (at: any) => prompts.scoreAnswer(yb, core.activePrompt(yb), tr, paid, 'corp', undefined, true, at));
        const t = (c: any) => core.getCardDefinition(c.cardCode)?.title;
        const trashed = yb.corp.hq.filter((c: any) => !paid.corp.hq.some((d: any) => d.instanceId === c.instanceId)).map(t).join('+');
        const rp = prompts.withChainWork(s, (at: any) => [yes, no].map(a => prompts.runPrice(s, p, a, a === yes ? yb : nb, undefined, true, at)));
        const ra = prompts.withChainWork(s, (at: any) => prompts.runAnswer(s, undefined, true, at));
        line = `runPrice yes ${f(rp[0])} no ${f(rp[1])} runAnswer ${ra ? ra.map((a: any) => a.choice.optionId).join('/') : 'null'} | L ${f(L)} | no ${f(noScore)} no-L ${f(noScore - L)} | paidYes ${f(y2)} (trash ${trashed}) -> F171b ${y2 > noScore - L ? 'yes' : 'no'} by ${f(y2 - (noScore - L))} | eval ${f(ev.evaluate(s, 'corp'))}`;
      });
      console.log(`  ${arm.padEnd(5)} ${s.corp.score}-${s.runner.score} c${s.corp.credits} rk${s.runner.clicks} run ${s.activeRun?.server} hq${s.corp.hq.length} | agent ${ans?.choice?.optionId ?? JSON.stringify(ans?.choice ?? ans)} (bare ${bare?.choice?.optionId}) | ${line}`);
    }
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
