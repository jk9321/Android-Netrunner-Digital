/* eslint-disable @typescript-eslint/no-explicit-any */
/** Where the trojans are at each Runner turn's end, and runs by the ice in front: got in, stole. Measurement only. */
import { readFileSync } from 'node:fs'; import { cardDef, createInitialGameState, executeAction, hasKeyword } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number); const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id); const sum: any = { base: {}, new: {} };
readFileSync(process.env.G!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => { if (gi % of !== k) return; const g = JSON.parse(l);
  for (const arm of ['base', 'new']) { const c = sum[arm], add = (q: string, n = 1) => { c[q] = (c[q] ?? 0) + n; };
    let s: any = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let run: any;
    for (const m of g[arm].moves) { const b = s; s = executeAction(s, m);
      if (!b.activeRun && s.activeRun) { const id = s.activeRun.server; run = { id, n: Math.min(3, s.corp.servers[id]?.ice.length ?? 0), rem: /remote/.test(id), p: b.runner.scoreArea.length }; }
      if (run && b.activeRun && !s.activeRun) { const q = `${run.rem ? 'remote' : run.id === 'archives' ? 'arch' : 'central'} ${run.n} ice`; add(`runs ${q}`); if (/Run successful/.test(s.log.slice(b.log.length - 3).map((x: any) => x.message).join(' ')) ) add(`   in ${q}`); if (s.runner.scoreArea.length > run.p) add(`   steal ${q}`); run = undefined; }
      if (b.activePlayer === 'runner' && s.activePlayer !== 'runner' && b.turnNumber >= 5) { const P = b.runner.rig.programs, u = P.some((x: any) => x.cardCode === '34027'), z = u ? 'umbrella out: ' : 'no umbrella: ';
        add(z + 'turns'); add(z + 'trojans on ice', P.filter((x: any) => x.hostedOnId && hasKeyword(x, 'trojan')).length); add(z + 'trojans in hand', b.runner.grip.filter((x: any) => hasKeyword(x, 'trojan')).length);
        const v = (Object.values(b.corp.servers) as any[]).filter(q => q.isRemote && q.root.length && q.ice.length).sort((x, y) => y.ice.length - x.ice.length)[0];
        if (v) { add(z + 'main remote ice', v.ice.length); add(z + 'main remote ice with a trojan', v.ice.filter((i: any) => P.some((x: any) => x.hostedOnId === i.instanceId)).length); } } } } });
console.log(JSON.stringify(sum));
