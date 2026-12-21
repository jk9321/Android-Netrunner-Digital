/**
 * S5 probe (audits/2026-12-18-split-valuations S5): one board's tag price (runs.ts tagCost) and each rezzed-or-budgeted
 * ice's run price (icePrice) in the Runner's own frame, in the Corp's frame, and in the Corp's frame under
 * modelling('runner') (the Runner's learned table), to tell which cause gives the Corp's higher tag price.
 *   BOARD=tests/fixtures/steal-odds/funhouse.json SERVER=remote-1 npx vite-node scripts/gameplan/tag-frames.ts
 */
import { readFileSync } from 'node:fs';
import { GameState, cardDef } from '../../src/core';
import '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { modelling } from '../../src/ai/pricing';
import { icePrice } from '../../src/ai/iceCosts';
import { asRezzed, tagCost } from '../../src/ai/subroutineCosts';
import { stealOdds } from '../../src/ai/effectValues';
import { creditNeed } from '../../src/ai/valueModel';

const s = JSON.parse(readFileSync(process.env.BOARD as string, 'utf8')) as GameState;
const server = process.env.SERVER ?? 'remote-1';
const ice = s.corp.servers[server].ice.map(i => (i.isRezzed ? i : asRezzed(s, i)));
const read = () => ({
  tag: tagCost(s).toFixed(2),
  corpNeed: creditNeed(s, 'corp', 'corp').toFixed(1),
  ice: ice.map(i => { const p = icePrice(s, i); return `${cardDef(i).title} c${p.credits.toFixed(1)} v${p.value.toFixed(1)}`; }).join(' | '),
  steal: stealOdds(s, server).toFixed(3),
});
console.log('runner frame', JSON.stringify(inDecision(s, 'runner', read)));
console.log('corp frame  ', JSON.stringify(inDecision(s, 'corp', read)));
console.log('corp+model  ', JSON.stringify(inDecision(s, 'corp', () => modelling('runner', read))));
console.log(`board: active ${s.activePlayer}, runner clicks ${s.runner.clicks} $${s.runner.credits} grip ${s.runner.grip.length} tags ${s.runner.tags}`);
const r = { ...s, activePlayer: 'runner' as const, runner: { ...s.runner, clicks: 4 } };
const readR = () => ({ tag: tagCost(r).toFixed(2), ice: ice.map(i => { const p = icePrice(r, i); return `${cardDef(i).title} c${p.credits.toFixed(1)} v${p.value.toFixed(1)}`; }).join(' | ') });
console.log('runner turn (corp frame)', JSON.stringify(inDecision(s, 'corp', readR)));
