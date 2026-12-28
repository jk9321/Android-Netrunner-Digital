/* eslint-disable @typescript-eslint/no-explicit-any */
/** Power counters of Propeller and Revolver spent in runs, by whether the run installs from the hand and whether it steals. */
import { readFileSync } from 'node:fs'; import * as C from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number); const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id); const sum: any = { base: {}, new: {} };
const pw = (s: any) => s.runner.rig.programs.filter((c: any) => ['33027', '33018'].includes(c.cardCode)).reduce((n: number, c: any) => n + (c.tokens?.power ?? 0), 0);
readFileSync(process.env.G!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => { if (gi % of !== k) return; const g = JSON.parse(l);
  for (const arm of ['base', 'new']) { const c = sum[arm], add = (q: string, n = 1) => { c[q] = (c[q] ?? 0) + n; }; let s: any = { ...C.createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let run: any;
    for (const m of g[arm].moves) { const b = s; s = C.executeAction(s, m); if (!b.activeRun && s.activeRun) run = { p: b.runner.scoreArea.length, n: 0, after: 0 };
      if (run && b.activeRun) { if (m.type === 'USE_ABILITY' && m.cardInstanceId === b.runner.identity.instanceId) { run.put = 1; run.ice = b.activeRun.encounter?.iceId; }
        if (/BREAK|BOOST|USE_ABILITY/.test(m.type)) { const d = Math.max(0, pw(b) - pw(s)); run.n += d; if (run.put && b.activeRun.encounter?.iceId === run.ice) run.after += d; }
        if (!s.activeRun) { const q = `${run.put ? 'with an install' : 'without'}, ${s.runner.scoreArea.length > run.p ? 'steal' : 'no steal'}`; add(`runs ${q}`); add(`counters ${q}`, run.n); if (run.put) { add(`counters at the install's ice ${q}`, run.after); if (run.after) add(`  runs that spent some there ${q}`); } run = undefined; } } } } });
console.log(JSON.stringify(sum));
