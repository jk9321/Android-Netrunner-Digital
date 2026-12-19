/* R-390 count (count-only branch ai-rd-r390-count, never merges): two split valuations (audit 2026-12-18 S7, S12).
   Deals: the g3 batch's (scripts/corp-losses.ts: the shipped pool, every Corp deck v every Runner deck, 3 games a pairing,
   seed 1000 + 10·(pairing-1) + g + 1), beta v beta, Normal.
   At each side's turn start (main phase, no prompt or run), in both frames (the Runner's runnerDecisionView, the Corp's
   corpDecisionView, each inside its own decision):
   S7, a Runner rig card lost: trashedCardCost (runs.ts, the rig's dearest min(cap, cost + click + replace)) against the rig
     owner on the same card class: addRigCard's own term (evaluate.ts, what tagLoss prices a resource with) and the rig's
     drop runnerRigValue(board) - runnerRigValue(board less the card) (its coverage and combo share too); the class's
     proxy (the same min(cap, ...) over that class only); whether the two pick the same card. Classes: program, hardware,
     resource, program or hardware (Retribution), any card. The tag clock's punisher share as tagLoss reads it.
   S12, a Corp gain or draw from a subroutine: the flat K.subGain1 / K.subGainN·n / K.subDraw against the owners: n more
     Corp credits on the credit owner (sideCreditValue(+n) - sideCreditValue, the frame's viewer) and cardRate(corp).
   Fires: installed Corp ice with a trash, gain or draw subroutine by text; a tag punisher in HQ (real) and the Runner's
   pool share. Args: <corpDeck> <runnerDeck> <seed> <out.jsonl>; SHARD=<k>/<n>. */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { inDecision } from '../../tests/helpers/pricing';
import { corpDecisionView, runnerDecisionView } from '../../src/ai/turnPlanner';
import { addRigCard, runnerRigValue, tagPunisher } from '../../src/ai/evaluate';
import { trashedCardCost } from '../../src/ai/runs';
import { cardRate, clickRate, sideCreditValue, valueLoops } from '../../src/ai/valueModel';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { centralShare, onePool } from '../../src/ai/hiddenPool';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const r3 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : null);
const TRASH = /trash (1|an?) installed (program|piece of hardware|resource|runner card|card)/i;
const GAIN = /gain (\d+|x) ?(\[credit\]|credits?)/i;
const DRAW = /\bdraw (1|\d) cards?/i;
const rigCards = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const CLASSES: Record<string, (c: CardInstance) => boolean> = {
  program: c => def(c).type_code === 'program',
  hardware: c => def(c).type_code === 'hardware',
  resource: c => def(c).type_code === 'resource',
  progHw: c => def(c).type_code === 'program' || def(c).type_code === 'hardware',
  any: () => true,
};
const without = (s: GameState, c: CardInstance): GameState => ({ ...s, runner: { ...s.runner, rig: { programs: s.runner.rig.programs.filter(x => x !== c), hardware: s.runner.rig.hardware.filter(x => x !== c), resources: s.runner.rig.resources.filter(x => x !== c) } } });
const proxyOf = (c: CardInstance) => Math.min(P(K.trashedCardCap), (def(c).cost ?? 0) + clickRate() + P(K.trashedCardReplace));
function frameRow(v: GameState, viewer: 'runner' | 'corp') {
  const out: Record<string, unknown> = {};
  try {
    const rig = rigCards(v);
    out.proxy = r3(trashedCardCost(v));
    const total = runnerRigValue(v);
    const per = rig.map(c => ({ c, own: addRigCard(v, c, 0), drop: total - runnerRigValue(without(v, c)), proxy: proxyOf(c) }));
    const cls: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(CLASSES)) {
      const xs = per.filter(x => f(x.c));
      if (!xs.length) continue;
      const by = (key: 'own' | 'drop' | 'proxy') => xs.reduce((b, x) => (x[key] > b[key] ? x : b), xs[0]);
      cls[k] = { n: xs.length, proxy: r3(by('proxy').proxy), own: r3(by('own').own), drop: r3(by('drop').drop), sameCard: by('proxy').c === by('drop').c,
        proxyCard: def(by('proxy').c).title, dropCard: def(by('drop').c).title, dropOfProxyCard: r3(by('proxy').drop) };
    }
    out.cls = cls;
    out.cards = per.map(x => ({ t: def(x.c).title, type: def(x.c).type_code, cost: def(x.c).cost ?? 0, own: r3(x.own), drop: r3(x.drop), proxy: r3(x.proxy) }));
  } catch (e) { out.errS7 = String(e).slice(0, 80); }
  try {
    const base = sideCreditValue(v, 'corp', viewer);
    const gain: Record<string, unknown> = {};
    for (const n of [1, 2, 3]) {
      const more = { ...v, corp: { ...v.corp, credits: v.corp.credits + n } };
      gain[n] = { owner: r3(sideCreditValue(more, 'corp', viewer) - base), flat: r3(n === 1 ? P(K.subGain1) : P(K.subGainN) * n) };
    }
    out.gain = gain;
    out.draw = { flat: r3(P(K.subDraw)), now: r3(cardRate(v, 'corp', 'now')), later: r3(cardRate(v, 'corp', 'later')) };
  } catch (e) { out.errS12 = String(e).slice(0, 80); }
  try {
    const punishes = (c: CardInstance) => tagPunisher(c, viewer);
    out.held = viewer === 'corp' ? (v.corp.hq.some(punishes) ? 1 : 0) : r3(1 - (1 - centralShare(onePool(v, 'runner'), code => punishes({ instanceId: '', cardCode: code } as CardInstance))) ** v.corp.hq.length);
  } catch (e) { out.errHeld = String(e).slice(0, 80); }
  return out;
}
function fires(s: GameState) {
  const ice = Object.values(s.corp.servers).flatMap(sv => sv.ice);
  const txt = (c: CardInstance) => def(c).stripped_text ?? '';
  return { ice: ice.length, trashIce: ice.filter(c => TRASH.test(txt(c))).map(c => def(c).title), gainIce: ice.filter(c => GAIN.test(txt(c))).map(c => def(c).title), drawIce: ice.filter(c => DRAW.test(txt(c))).map(c => def(c).title),
    rig: rigCards(s).length, corpCredits: s.corp.credits };
}
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const loops0 = valueLoops.size;
  const rows: Record<string, unknown>[] = [];
  const done = new Set<string>();
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.TURNS ?? 40) && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    const key = `${b.turnNumber}:${b.activePlayer}`;
    const side = b.activePlayer;
    const clicks = side === 'corp' ? b.corp.clicks : b.runner.clicks;
    if (!done.has(key) && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && clicks > 0) {
      done.add(key);
      const runnerFrame = inDecision(structuredClone(b), 'runner', () => frameRow(runnerDecisionView(structuredClone(b)), 'runner'));
      const corpFrame = inDecision(structuredClone(b), 'corp', () => frameRow(corpDecisionView(structuredClone(b)), 'corp'));
      const punisherInHq = b.corp.hq.some(c => tagPunisher(c, 'corp'));
      rows.push({ turn: b.turnNumber, side, tags: b.runner.tags, punisherInHq, fires: fires(b), runner: runnerFrame, corp: corpFrame });
    }
    if (!gr.step()) break;
  }
  appendFileSync(OUT, JSON.stringify({ corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, loops: valueLoops.size - loops0, rows }) + '\n');
}
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: [typeof corpDecks[number], typeof runnerDecks[number], number][] = [];
let pairing = 0;
for (const c of corpDecks) for (const r of runnerDecks) { pairing++; for (let g = 0; g < 3; g++) deals.push([c, r, 1000 + (pairing - 1) * 10 + g + 1]); }
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(d[0], d[1], d[2], outFile); } });
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  const d = deals[Number(a[0])];
  game(d[0], d[1], d[2], a[1]);
}
