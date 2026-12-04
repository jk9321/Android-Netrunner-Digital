/**
 * F173 step 0, rev 2 pin (the certain-win rez board): the Runner runs SERVER on the board F (+MODS); at the Corp's first
 * approach-ice window with an unrezzed ice each arm's tree (f173-arms.ts) answers chooseRez, with its parts: the counted
 * rez (countedRez, matchPointRez) and the priced rez (modelRezParts: pass, rez, stops). Measurement only.
 *
 *   npx vite-node scripts/archive/untangle/f173-rezpin.ts -- F=<state.json> SERVER=remote-2 MODS='<js>|<js>' [ARMS=base,c1,r1]
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeTree, readArgs } from '../../untangle/trees';
import { F173_ARMS } from './f173-arms';

readArgs();
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f173-rezpin');
const ARMS = (process.env.ARMS ?? 'base,c1,r1').split(',');
const SERVER = process.env.SERVER ?? 'remote-2';
const s0: any = JSON.parse(readFileSync(process.env.F!, 'utf8'));
const MODS = (process.env.MODS ?? 'true').split('|');
const f = (x: number | undefined) => (x === undefined ? '-' : x.toFixed(2));

async function main() {
  const trees: Record<string, any> = {};
  for (const arm of ARMS) {
    const dir = makeTree(root, arm, F173_ARMS[arm]);
    const imp = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
    trees[arm] = { ai: await imp('ai/index.ts'), core: await imp('core/index.ts'), po: await imp('ai/playout.ts'), rez: await imp('ai/corp/rez.ts'), rm: await imp('ai/rezModel.ts'), pools: await imp('ai/corp/pools.ts') };
  }
  const B = trees[ARMS[0]];
  for (const mod of MODS) {
    const s: any = structuredClone(s0);
    s.activeRun = null;
    s.pendingPrompts = [];
    s.priority = null;
    new Function('s', 'core', mod)(s, B.core);
    const g: any = new B.po.GameRunner(s, { corp: B.ai.createAgent('corp', 'normal'), runner: B.ai.createAgent('runner', 'normal') });
    g.apply({ type: 'INITIATE_RUN', player: 'runner', targetServerId: SERVER });
    let at: any = null;
    for (let i = 0; i < 60 && g.state.activeRun; i++) {
      const w = g.state.priority;
      if (g.state.pendingPrompts.length === 0 && w && w.holder === 'corp' && w.step === 'approach_ice' && B.po.rezCandidates(g.state, 'approach_ice').length) {
        at = g.state;
        break;
      }
      g.step();
    }
    console.log(`[${mod.slice(0, 140)}]`);
    if (!at) {
      console.log('  no rez window');
      continue;
    }
    for (const arm of ARMS) {
      const { ai, po, rez, rm, pools, core } = trees[arm];
      const b = structuredClone(at);
      const ice = po.rezCandidates(b, 'approach_ice')[0];
      const pick = ai.createAgent('corp', 'normal').chooseRez(structuredClone(b), po.rezCandidates(b, 'approach_ice'));
      const parts = rm.modelRezParts(structuredClone(b), ice, true);
      console.log(
        `  ${arm.padEnd(5)} ${b.corp.score}-${b.runner.score} cc${b.corp.credits} rc${b.runner.credits} rk${b.runner.clicks} ice ${core.getCardDefinition(ice.cardCode)?.title} (rez ${core.cardDef(ice).cost}) | pick ${pick?.type === 'REZ_CARD' ? 'rez' : 'pass'} | counted ${rez.countedRez(structuredClone(b), ice)} match ${rez.matchPointRez(structuredClone(b), ice)} | model pass ${f(parts?.pass)} rez ${f(parts?.rez)} stops ${parts?.stops} | runLoss ${f(pools.runLoss(b))}`,
      );
    }
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
