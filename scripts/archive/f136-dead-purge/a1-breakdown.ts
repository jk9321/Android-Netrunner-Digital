/**
 * F136 phase A1: on the seed-7 board (NSG Fashion Lab vs Flow and Ebb, Corp turn 6, 0 credits, 3 clicks), each planner
 * candidate's playout line, its end board, the static leaf there, and every Runner reply sample: what the Runner did and
 * the leaf's parts at the sample's end (Corp and Runner strength by term). Measurement only: wraps the Corp agent's
 * planner reply to see each sample's end state; nothing in src changes.
 *
 * Run: npx vite-node scripts/archive/f136-dead-purge/a1-breakdown.ts [seed] [--terms]
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createInitialGameState, cardDef } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS as DECKS } from '../../nsg-sample-decks';
import { poolDeals } from '../../f136-dead-purge/deals';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { HeuristicCorpAI } from '../../../src/ai/corpAI';
import { planTurn, corpDecisionView, decisionSeedFor } from '../../../src/ai/turnPlanner';
import { builtBoard } from '../../../src/ai/boards';
import { withPricing, pricing } from '../../../src/ai/pricing';
import type { GameAction } from '../../../src/core';
import { runnerReply } from '../../../src/ai/runnerReply';
import { plannerIntake } from '../../../src/ai/corp/candidates';
import { playoutLine } from '../../../src/ai/corp/core';
import { plan } from '../../../src/ai/pricing';
import { installDiagnostics } from '../../../src/ai/diagnostics';
import { iceWorth } from '../../../src/ai/iceValues';
import { corpCardValue, corpBoardValue, handAndClicks, runnerRigValue, tagsWorth, sideStrength, evaluate } from '../../../src/ai/evaluate';
import { sideCreditValue, pointValue } from '../../../src/ai/valueModel';
import type { GameState } from '../../../src/core';

// [seed]: the probe's deal (reddit-1129/_probe-purge7.ts: corps[seed % n], runners[seed * 7 % m]); DEAL=g1:1001 or
// nrdb:1011: a g1 / NRDB g1 deal as count.ts names it. NTH=k: the k-th dead purge of the game (default the first)
const seed = Number(process.env.DEAL?.split(':')[1] ?? process.argv.slice(2).find(a => /^\d+$/.test(a)) ?? 7);
const corps = DECKS.filter(d => d.side === 'corp'), runners = DECKS.filter(d => d.side === 'runner');
const dealt = process.env.DEAL ? poolDeals(process.env.DEAL.split(':')[0] as 'g1' | 'nrdb').find(x => x.seed === seed) : null;
if (process.env.DEAL && !dealt) throw new Error(`no deal ${process.env.DEAL}`);
const c = dealt ? dealt.corp : corps[seed % corps.length], r = dealt ? dealt.runner : runners[(seed * 7) % runners.length];
let nth = Number(process.env.NTH ?? 1);
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);
const name = (code: string) => cardDef({ cardCode: code } as never)?.title ?? code;

function parts(s: GameState) {
  return withPricing({ leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => partsIn(s));
}
function partsIn(s: GameState) {
  return {
    leaf: r2(evaluate(s, 'corp')),
    hq: s.corp.hq.map(x => name(x.cardCode)).join(','),
    corp: r2(sideStrength(s, 'corp', 'corp')),
    cCred: r2(sideCreditValue(s, 'corp', 'corp')),
    cHand: r2(handAndClicks(s, 'corp', 'corp')),
    cPts: r2(pointValue(s.corp.score)),
    cBoard: r2(corpBoardValue(s, 'corp')),
    ice: Object.values(s.corp.servers).map(v => `${v.id}:${v.ice.map(x => `${name(x.cardCode)}${x.isRezzed ? '*' : ''}=${r2(iceWorth(s, x, 'corp'))}`).join('/')}`).join(' '),
    cards: Object.values(s.corp.servers).flatMap(v => v.root.map(x => `${name(x.cardCode)}${x.isRezzed ? '*' : ''}${x.counters && Object.keys(x.counters).length ? JSON.stringify(x.counters) : ''}=${r2(corpCardValue(x, s, 'corp'))}`)).join(','),
    runner: r2(sideStrength(s, 'runner', 'corp')),
    rCred: r2(sideCreditValue(s, 'runner', 'corp')),
    rHand: r2(handAndClicks(s, 'runner', 'corp')),
    rPts: r2(pointValue(s.runner.score)),
    rTags: r2(tagsWorth(s, 'corp')),
    rRig: r2(runnerRigValue(s)),
  };
}
const board = (s: GameState) =>
  `corp ${s.corp.credits}c ${s.corp.clicks}k hq ${s.corp.hq.length} score ${s.corp.score} | runner ${s.runner.credits}c grip ${s.runner.grip.length} score ${s.runner.score} tags ${s.runner.tags} | ` +
  Object.values(s.corp.servers)
    .map(v => `${v.id}[${v.ice.map(x => name(x.cardCode) + (x.isRezzed ? '*' : '')).join(',')} / ${v.root.map(x => name(x.cardCode) + (x.isRezzed ? '*' : '') + (x.hostedCredits ? `$${x.hostedCredits}` : '')).join(',')}]`)
    .join(' ');

// The Corp agent's plan() (corpAI.ts) with the reply wrapped: each playout end and each sample end recorded
let current: { end: GameState; leaf0: number; p0?: any; rescored?: string; samples: { s: GameState; v: number; p?: any }[] } | null = null;
const playouts: NonNullable<typeof current>[] = [];
(HeuristicCorpAI.prototype as any).plan = function (this: any, state: GameState, ranked: any) {
  const rollout = new HeuristicCorpAI({ synergy: this.synergy, planner: false });
  const reply = plan().runnerReply
    ? (s: GameState, leaf: (s: GameState) => number) => {
        current = { end: s, leaf0: leaf(s), p0: parts(s), samples: [] };
        playouts.push(current);
        const value = runnerReply(s, this.synergy, x => {
          const v = leaf(x);
          current!.samples.push({ s: x, v, p: parts(x) });
          return v;
        });
        if (process.argv.includes('--honest') && !honestDone) honest(s, leaf, this.synergy, value);
        // --rescore (root decision only): this playout's end with 8 samples, and over every card it could have drawn
        if (process.argv.includes('--rescore') && rescoreOn) current!.rescored = rescore(s, leaf, this.synergy);
        return value;
      }
    : undefined;
  if (process.argv.includes('--lines') && !linesDone) {
    linesDone = true;
    withPricing({ frozen: true, decisionSeed: decisionSeedFor(state, 'corp') }, () => fixedLines(corpDecisionView(state), this.synergy));
  }
  return planTurn(state, 'corp', ranked, { rank: s => rollout.rankMainActions(s), answer: s => rollout.chooseAction(s), reply, memory: this.planMemory, intake: plannerIntake, line: () => playoutLine(structuredClone(this.memory.heldLine), (s, held) => rollout.rankMainActions(s, undefined, held)) }, this.synergy);
};

// --honest: the first playout that drew, re-scored with the drawn card swapped for each R&D card in turn and more reply
// samples each (the line's expected value over what the draw could be, the Runner's access and its turn), inside the
// decision's own pricing frame; the planner's pick is not changed (the wrapper returns the reply as played)
let honestDone = true; // armed only for the root decision below
let rootHq = new Set<string>();
let rescoreOn = false;
function honest(end: GameState, leaf: (s: GameState) => number, synergy: boolean, played: number) {
  const drawn = end.corp.hq.filter(x => !rootHq.has(x.instanceId));
  if (drawn.length !== 1) return;
  honestDone = true;
  const SAMPLES = Number(process.env.F136_SAMPLES ?? 8);
  const d0 = drawn[0];
  const rows: { code: string; v: number }[] = [];
  const seenCodes = new Map<string, number>();
  for (const card of [d0, ...end.corp.rd]) {
    const k = seenCodes.get(card.cardCode);
    if (k !== undefined) { rows.push({ code: card.cardCode, v: rows[k].v }); continue; }
    const v = card === d0 ? end : (() => {
      const hq = end.corp.hq.map(x => (x === d0 ? card : x));
      const rd = end.corp.rd.map(x => (x === card ? d0 : x));
      return { ...end, corp: { ...end.corp, hq, rd } };
    })();
    const val = runnerReply(v, synergy, leaf, { from: 0, count: SAMPLES });
    seenCodes.set(card.cardCode, rows.length);
    rows.push({ code: card.cardCode, v: val });
  }
  const mean = rows.reduce((n, x) => n + x.v, 0) / rows.length;
  const agendas = rows.filter(x => cardDef({ cardCode: x.code } as never)?.type_code === 'agenda');
  console.log(`HONEST draw line: drawn in the playout ${name(d0.cardCode)}; played reply (2 samples) ${r2(played)}; over ${rows.length} possible draws x ${SAMPLES} samples: mean ${r2(mean)}`);
  console.log(`  agenda draws ${agendas.length}/${rows.length}, their mean ${r2(agendas.reduce((n, x) => n + x.v, 0) / Math.max(1, agendas.length))}; non-agenda mean ${r2(rows.filter(x => !agendas.includes(x)).reduce((n, x) => n + x.v, 0) / Math.max(1, rows.length - agendas.length))}`);
  const byCode = [...seenCodes.keys()].map(code => `${name(code)}=${r2(rows[seenCodes.get(code)!].v)}x${rows.filter(x => x.code === code).length}`);
  console.log('  by card:', byCode.join('  '));
}

function rescore(end: GameState, leaf: (s: GameState) => number, synergy: boolean): string {
  const N = 8;
  const many = runnerReply(end, synergy, leaf, { from: 0, count: N });
  const drawn = end.corp.hq.filter(x => !rootHq.has(x.instanceId));
  if (drawn.length !== 1) return `${N}s ${r2(many)}${drawn.length ? ` (drew ${drawn.length}, not re-dealt)` : ''}`;
  const d0 = drawn[0];
  const vals = [d0, ...end.corp.rd].map(card => runnerReply(card === d0 ? end : { ...end, corp: { ...end.corp, hq: end.corp.hq.map(x => (x === d0 ? card : x)), rd: end.corp.rd.map(x => (x === card ? d0 : x)) } }, synergy, leaf, { from: 0, count: N }));
  return `${N}s ${r2(many)}, over ${vals.length} draws ${r2(vals.reduce((n, x) => n + x, 0) / vals.length)} (drew ${name(d0.cardCode)})`;
}

// --lines: hand-built whole-turn lines from the decision's root view, in the planner's frame, each scored with 8 reply
// samples (lines that draw: over every card the draw could be, 8 samples each); the static leaf beside it
let linesDone = true; // armed only for the root decision below
const leafOf = (x: GameState) => withPricing({ leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => evaluate(x, 'corp'));
function fixedLines(root: GameState, synergy: boolean) {
  const N = Number(process.env.F136_SAMPLES ?? 8);
  const A = (type: string, extra: object = {}) => ({ type, player: 'corp', ...extra }) as unknown as GameAction;
  const lines: [string, GameAction[]][] = [
    ['purge (as played)', [A('PURGE_VIRUS')]],
    ['credit x3', [A('GAIN_CREDIT'), A('GAIN_CREDIT'), A('GAIN_CREDIT')]],
    ['draw, credit, credit (the planner line)', [A('DRAW_CARD'), A('GAIN_CREDIT'), A('GAIN_CREDIT')]],
    ['credit, credit, draw', [A('GAIN_CREDIT'), A('GAIN_CREDIT'), A('DRAW_CARD')]],
    ['draw x3', [A('DRAW_CARD'), A('DRAW_CARD'), A('DRAW_CARD')]],
    ['install Kessleroid on HQ, draw, credit (planner line)', [A('INSTALL_CARD', { cardInstanceId: 'inst-45', targetServerId: 'hq' }), A('DRAW_CARD'), A('GAIN_CREDIT')]],
    ['install Kessleroid on HQ, credit, credit', [A('INSTALL_CARD', { cardInstanceId: 'inst-45', targetServerId: 'hq' }), A('GAIN_CREDIT'), A('GAIN_CREDIT')]],
  ];
  const rootHqIds = new Set(root.corp.hq.map(x => x.instanceId));
  for (const [label, acts] of lines) {
    let end = root;
    try {
      for (const a of acts) end = builtBoard(end, a);
    } catch (e) {
      console.log(`LINE ${label}: failed (${(e as Error).message})`);
      continue;
    }
    const drawn = end.corp.hq.filter(x => !rootHqIds.has(x.instanceId));
    const two = runnerReply(end, synergy, leafOf, { from: 0, count: 2 });
    const many = runnerReply(end, synergy, leafOf, { from: 0, count: N });
    let overDraws = '';
    if (drawn.length === 1) {
      const d0 = drawn[0];
      const vals: number[] = [];
      for (const card of [d0, ...end.corp.rd]) {
        const v = card === d0 ? end : { ...end, corp: { ...end.corp, hq: end.corp.hq.map(x => (x === d0 ? card : x)), rd: end.corp.rd.map(x => (x === card ? d0 : x)) } };
        vals.push(runnerReply(v, synergy, leafOf, { from: 0, count: N }));
      }
      overDraws = ` | over all ${vals.length} draws x ${N}: ${r2(vals.reduce((n, x) => n + x, 0) / vals.length)} (drew ${name(d0.cardCode)} in this deal)`;
    } else if (drawn.length > 1) overDraws = ` | drew ${drawn.map(x => name(x.cardCode)).join(', ')} (not re-dealt)`;
    console.log(`LINE ${label}: static ${r2(leafOf(end))} | reply 2 samples ${r2(two)} | ${N} samples ${r2(many)}${overDraws} | end ${end.corp.credits}c hq ${end.corp.hq.length}`);
  }
}

const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp'), runner: createAgent('runner') });
let n = 0;
let prev: GameState | null = null;
while (n++ < 3000) {
  prev = structuredClone(g.state);
  if (!g.step()) break;
  const log = g.state.log as any[];
  if (/purge virus counters \(0 removed\)/i.test(String(log[log.length - 1]?.message)) && --nth <= 0) break;
  prev = null;
}
if (!prev) throw new Error('no dead purge in this game');
const s = prev;
console.log(`seed ${seed}: ${c.name} vs ${r.name}, turn ${s.turnNumber}`);
console.log('ROOT', board(s));
console.log('root parts', JSON.stringify(parts(s)), 'eval', r2(evaluate(s, 'corp')));
const d = installDiagnostics();
let cands: any[] = [];
d.onCandidates = (side, values, actions) => {
  if (side === 'corp') cands = actions.map((a: any, i) => ({ a: `${a.type}${a.cardInstanceId ? ':' + a.cardInstanceId : ''}`, v: r2(values[i]) }));
};
d.onClose = (top, pick) => console.log('contenders', JSON.stringify(top.map(t => [t.action.type, r2(t.first), r2(t.value), t.samples])), 'pick', pick.type);
const ai = new HeuristicCorpAI();
playouts.length = 0;
rootHq = new Set(s.corp.hq.map(x => x.instanceId));
honestDone = false;
linesDone = false;
rescoreOn = true;
const pick = ai.chooseAction(structuredClone(s));
console.log('PICK', JSON.stringify(pick));
if (process.argv.includes('--rescore'))
  console.log(`RESCORE ${process.env.DEAL ?? seed} T${s.turnNumber} ${s.corp.clicks}k ${s.corp.credits}c | ${playouts.map((p, i) => `${cands[i]?.a} ${cands[i]?.v} -> ${p.rescored}`).join(' | ')}`);
console.log('candidates', JSON.stringify(cands));
const rootLog = s.log.length;
playouts.forEach((p, i) => {
  console.log(`\n=== playout ${i} (${cands[i]?.a} = ${cands[i]?.v})`);
  console.log(' corp line:', (p.end.log as any[]).slice(rootLog).map(e => e.message).join(' | '));
  console.log(' END', board(p.end));
  console.log(' static leaf', r2(p.leaf0), JSON.stringify(p.p0));
  p.samples.forEach((x, k) => {
    console.log(`  sample ${k}: leaf ${r2(x.v)}  ${JSON.stringify(x.p)}`);
    console.log('   board', board(x.s));
    console.log('   runner turn:', (x.s.log as any[]).slice(p.end.log.length).map(e => e.message).join(' | ').slice(0, Number(process.env.LOGLEN ?? 1500)));
  });
});
