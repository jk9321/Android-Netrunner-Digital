/**
 * I83 hand-off (Corp coordinator condition 2): a Corp prompt pick the lockstep moved, named. Plays the base (beta
 * 9be4230) game of a lockstep deal to the step, prints the prompt, its options' cards and both trees' readings of the
 * two hands (certainInHand, knownInHand). Needs node_modules/.cache/i83diag/{base,c1} (git archive 9be4230 / 4ea766a src).
 *   SEED=2171 STEP=237 PID=prompt-20 npx vite-node scripts/archive/runner-rework/i83/prompt-why.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { loadTree } from '../../../runner-rework/facts-trees';

const R = 'node_modules/.cache/i83diag';
const seed = Number(process.env.SEED);
const deals = [...JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45444888753.json', 'utf8')), ...JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45458221138.json', 'utf8'))];
const d = deals.find((x: any) => x.seed === seed);
const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
const base = await loadTree('base', join(R, 'base'));
const c1 = await loadTree('c1', join(R, 'c1'));
const hb = await import(/* @vite-ignore */ join(process.cwd(), R, 'base/src/core/engine/helpers.ts'));
const hc = await import(/* @vite-ignore */ join(process.cwd(), R, 'c1/src/core/engine/helpers.ts'));
const g = new base.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(seed, c, r)), { corp: base.createAgent('corp', 'normal'), runner: base.createAgent('runner', 'normal') });
// STEP is the lockstep's step; stop where the Corp's prompt PID is pending (the step count may be off by one)
// The c1 engine replays the base game's moves (FOLLOW=1: the branch takes base's picks), so its lists are its own walk's
let sc = { ...c1.core.createInitialGameState(c1.decks.deckGameSetup(seed, c, r)), stops: g.state.stops };
for (let i = 1; i < Number(process.env.STEP) + 3; i++) {
  if (i >= Number(process.env.STEP) - 3 && g.state.pendingPrompts.some((q: any) => q.id === process.env.PID)) break;
  if (!g.step()) break;
  sc = c1.core.executeAction(sc, g.last);
}
const s = g.state;
const name = (id: string) => {
  const card = base.core.findCardAnywhere ? base.core.findCardAnywhere(s, id) : undefined;
  return card ? `${id} ${card.cardCode} ${base.core.getCardDefinition(card.cardCode).title}` : id;
};
const p = s.pendingPrompts[0];
console.log(`T${s.turnNumber} ${s.activePlayer} prompt from ${p?.sourceCardId ? name(p.sourceCardId) : '?'}: ${(JSON.stringify(p) ?? 'none').slice(0, 600)}`);
for (const id of process.argv.slice(2)) console.log(' option', name(id));
const read = (h: any, s: any) => JSON.stringify({ hq: h.certainInHand(s, 'corp'), grip: h.certainInHand(s, 'runner'), khq: h.knownInHand(s, 'corp').map((e: any) => e.code), kgrip: h.knownInHand(s, 'runner').map((e: any) => e.code) });
console.log(' base', read(hb, s));
console.log(' c1  ', read(hc, sc));
console.log(' grip', s.runner.grip.map((x: any) => name(x.instanceId)).join('; '));
console.log(' hq  ', s.corp.hq.map((x: any) => name(x.instanceId)).join('; '));
console.log(' list grip', JSON.stringify(s.runner.knownToCorp), '\n list hq', JSON.stringify(s.corp.knownToRunner));
console.log(' c1 list hq', JSON.stringify(sc.corp.knownToRunner), '\n c1 hq size', sc.corp.hq.length);
