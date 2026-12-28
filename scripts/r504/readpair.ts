/** The pair's recorded moves replayed: trojans put down by click and during a run, whether their ice is met again, steals by the ice in front, runs that steal nothing. G=<jsonl> bun scripts/r504/readpair.ts */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs'; import { cardDef, createInitialGameState, executeAction, findCardAnywhere, hasKeyword } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number); const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const sum: any = { base: {}, new: {} };
readFileSync(process.env.G!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => { if (gi % of !== k) return; const g = JSON.parse(l);
  for (const arm of ['base', 'new']) { const c = sum[arm], add = (q: string, n = 1) => { c[q] = (c[q] ?? 0) + n; };
    let s: any = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; add('games');
    const wait = new Map<string, string>(); let run: any;
    for (const m of g[arm].moves) { const b = s; s = executeAction(s, m);
      if (m.type === 'INSTALL_CARD' && m.player === 'runner' && m.hostInstanceId) { const x: any = findCardAnywhere(b, m.cardInstanceId); if (x && hasKeyword(x, 'trojan')) { add('click trojans'); wait.set(m.hostInstanceId, m.hostInstanceId); } }
      if (m.type === 'USE_ABILITY' && b.activeRun && m.cardInstanceId === b.runner.identity.instanceId) { add('run installs'); if (run) run.put = 1; }
      if (!b.activeRun && s.activeRun) { run = { srv: s.activeRun.server, p: b.runner.scoreArea.length }; add('runs'); }
      const e = s.activeRun?.encounter?.iceId; if (e && wait.delete(e)) add('click trojans met');
      const got = s.runner.scoreArea.length - b.runner.scoreArea.length;
      if (got > 0 && b.activeRun) { const v: any = b.corp.servers[b.activeRun.server]; add(`steals behind ${Math.min(3, v?.ice.length ?? 0)}${(v?.ice.length ?? 0) > 2 ? '+' : ''} ice`, got); }
      if (run && b.activeRun && !s.activeRun) { if (s.runner.scoreArea.length === run.p) { add('runs that steal nothing'); if (run.put) add('run installs, no steal'); } run = undefined; } } } });
console.log(JSON.stringify(sum));
