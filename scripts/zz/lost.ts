/* eslint-disable */
import { readFileSync } from 'node:fs';
import '../../srckept/ai'; import * as C from '../../srckept/core'; import { deckGameSetup } from '../../srckept/data/decks'; import { STANDARD_POOL_DECKS } from '../../srckept/data/testDecks/standardPool';
import { asSide } from '../../srckept/ai/pricing'; import { inDecision } from '../../srckept/ai/handValues'; import { keptUse, keptCards } from '../../srckept/ai/keptInstall'; import { breakPlans } from '../../srckept/ai/breakPlans';
const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const L = readFileSync('/tmp/s10/pair.jsonl', 'utf8').split('\n').filter(Boolean);
for (const [seed, turn, srv] of [[50240907,5,'remote-1'],[50240832,11,'remote-2'],[50240878,13,'remote-1'],[50240181,11,'remote-2'],[50240818,9,'remote-1'],[50240874,11,'remote-3'],[50240308,6,'remote-1'],[50240160,9,'remote-1'],[50240855,20,'remote-1']] as any) {
  const g = JSON.parse(L.find(l => l.startsWith(`{"seed": ${seed},`))!); let s: any = { ...C.createInitialGameState(deckGameSetup(seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  let from = 0, done = false;
  for (const m of g.base.moves) { const was = s; s = C.executeAction(s, m);
    if (!was.activeRun && s.activeRun && s.turnNumber === turn && s.activeRun.server === srv && !done) { done = true; from = was.log.length;
      const t = (c: any) => C.cardDef(c).title; const pw = (c: any) => Object.values(c.tokens ?? {}).join('/');
      console.log('\n##', seed, 'T', turn, srv, 'credits', was.runner.credits, 'rig', [...was.runner.rig.programs, ...was.runner.rig.hardware].map((c: any) => t(c) + '(' + pw(c) + (c.hostedOnId ? '@' + c.hostedOnId : '') + ')').join(', '));
      asSide('runner', () => inDecision(was, 'runner', () => { for (const ice of was.corp.servers[srv].ice) { if (!ice.isRezzed) { console.log('  ', ice.instanceId, 'facedown'); continue; }
        const f = (b: any, n: number) => breakPlans(b, ice, n).map((p: any) => `${t(p.plan.breaker)} ${p.plan.credits}c ${p.spends.counters ? p.spends.counters.n + 'x' : ''}`).join('; ');
        console.log('  ', ice.instanceId, t(ice), '| rig:', f(was, 3) || f(was, 2) || f(was, 1)); for (const k of keptCards(was)) { const u: any = keptUse(was, ice, k); console.log('      ', t(k), u ? `${t(u.program)} trash ${u.trash && t(u.trash)} fetch ${u.fetch} left ${u.left}: ${f(u.board, u.left)}` : '-'); } } })); }
    if (done && was.activeRun && !s.activeRun) { console.log('  LOG', was.log.slice(from).concat(s.log.slice(was.log.length)).map((l: any) => l.message).filter((m: string) => /used|spent|trash|install|encounter|broke|stole|successful|passed/i.test(m)).slice(0, 26).join(' / ').slice(0, 1500)); break; } } }
