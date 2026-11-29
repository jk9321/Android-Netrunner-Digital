/**
 * R-C1 W1 commit 4 (brief netrunner-ai/runner-rework/briefs/rc1-w1-runner-question.md rev 1; bar file
 * r-c1/w1/bar-w1.md, its reading rules written before any number): the Runner's question to the walk asked at every
 * recorded run decision, beside today's runScore. Measurement only: nothing under src changes; the script copies src
 * into one tree whose only change is a wrapper of the same name around runScore (runs.ts), so play is the tree's own.
 *
 * The reading is asked through `ASK`, which loads `READING` from the tree (W1 commit 2's runLine.ts; on a tree without
 * it, a stub that answers nothing: every ask counted as `notAsked`). Commit 4: rule 3's classes by switches (SWITCHES,
 * PATCHES: each difference attributed to the first switch that closes it alone, else the least set that closes it),
 * and rule 2 on the L9 deals (the engine judge at each deciding ask, judgeAt).
 *
 * At each runScore call (M12: runScore's own call, the same state object, the Runner's dealt view):
 *  - the caller kind: deciding (the Runner's own top-level decision), rollout (inside the Runner planner's playouts),
 *    reply (the reply Runner inside the Corp's look-ahead), as rc1-timing.ts (deleted; at ai-runner-w1 9b13032) classed them;
 *  - runScore's value, and the reading's worth and outcome (reaches, the line's first step, the end board);
 *  - a difference (rule 3, S7): |worth - runScore| > 1e-9, both -Infinity counted equal; a decision difference where
 *    the ranking group's (the same board object and options within one top-level decision) argmax server, or run
 *    against no run, changes;
 *  - mid-resolution positions (S6): the reading refuses them; counted by kind.
 *
 * POOL=batch (b4/deals-45794820047.json, the lockstep's g1), nrdb (b4/deals-45800011213.json, NRDB g1), human
 * (tests/fixtures/human-games: the recorded moves replayed, the AI asked on a copy at every decision, as core-lockstep).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w1-count.ts -- POOL=batch,nrdb,human
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/w1-count.ts
 * Summed by scripts/runner-rework/w1-count-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from './facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w1-count', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
/** SAMPLES=n: the first n asks of each deal printed in full (both prices, the reading's outcome). */
const SAMPLES = Number(process.env.SAMPLES ?? 0);
/** SAMPLE_DIFF=1: only asks whose prices differ are sampled. */
const SAMPLE_DIFF = process.env.SAMPLE_DIFF === '1';
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
/** The reading's module in the tree (W1 commit 2) and the export the count asks. */
const READING = process.env.READING ?? 'ai/runner/runLine.ts';
/**
 * AT=reader (R-C1 W2 bar 4(c), rule 3 on the branch's own readers): the count hooks reader 1 (runner/read.ts runWorth,
 * which the ranking, the server prompts, the dig check and Alarm Clock read), and at each call that reads the walk
 * (the tree's walkReads('ranking')) prices the same ask with the tree's runScore beside it; the reader's answer is what
 * plays. AT=runScore (the default) is W1's count, at runScore's own calls.
 */
const AT = process.env.AT ?? 'runScore';
const EPS = 1e-9;
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

// ------------------------------------------------------------------------------------------------ the tree
/** Hooked by name: [file, name]: a wrapper of the same name that calls the original (unset, it does what it did). */
const HOOKED: [string, string][] = [
  AT === 'reader' ? ['ai/runner/read.ts', 'runWorth'] : ['ai/runs.ts', 'runScore'],
  ['ai/turnPlanner.ts', 'planTurn'],
];
/** AT=reader: the tree's runScore and walkReads (set in main). */
let BESIDE: { runScore: (...a: any[]) => number; walkReads: (at: 'ranking' | 'run') => boolean } | null = null;
function edit(dir: string, f: string, fn: (text: string) => string) {
  const path = join(dir, 'src', f);
  writeFileSync(path, fn(readFileSync(path, 'utf8')));
}
function hook(dir: string) {
  for (const [f, name] of HOOKED)
    edit(dir, f, text => {
      const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
      const hits = text.match(re) ?? [];
      if (hits.length !== 1) throw new Error(`hook ${name}: ${hits.length} definitions in ${f}`);
      const exported = hits[0].startsWith('export ');
      const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`));
      return `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = (globalThis as any).__w1Hook;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`;
    });
}
/**
 * Rule 3's switches (bar-w1.md, "Rule 3", the classes in its order): each is a flag on `globalThis.__w1sw`, read at call
 * time by a patch of the tree (the tree only: src is unchanged). A switch takes its class out of the comparison: where
 * one owner prices the quantity for both sides it is zeroed there (tags, damage, counters, the extra accesses); where
 * only one side has the fact it is taken off that side (the walk's jack-out, its approach tolls, its keep-back) or put
 * on the other (R-73's Corp choice); runScore's own floors and terms are skipped on its side. Options-level switches
 * (run-begin money, success credits, Baker, Window, shred) are set on the RunOptions both sides read (SWITCHES below).
 */
const SW = '(globalThis as any).__w1sw';
type Patch = [file: string, at: string, to: string];
const PATCHES: Patch[] = [
  // clicks along the run: the walk prices the run's own click only; runScore's bioroid clicks (icePrice) priced 0
  ['ai/runner/walkWorth.ts', `const clicks = runClick(state) * ((q.entry.kind === 'start' ? 1 : 0) + q.clicks - e.clicks);`, `const clicks = runClick(state) * ((q.entry.kind === 'start' ? 1 : 0) + (${SW}?.clicks ? 0 : q.clicks - e.clicks));`],
  ['ai/runs.ts', `  return { credits: 0, value: clicks * 1.5 };`, `  return { credits: 0, value: ${SW}?.clicks ? 0 : clicks * 1.5 };`],
  // damage: one owner for both sides (damageWorth, coreDamageWorth) priced 0; lethal stays lethal (each side's own)
  // ... and damage at the grip it lands on: the walk's damage takes no card from the grip (each subroutine's damage meets
  // the grip the run began with, as runScore's lethal checks do)
  ['ai/walk/traversal.ts', `    const w = { ...ws, grip: ws.grip - n };`, `    const w = { ...ws, grip: ${SW}?.damage ? ws.grip : ws.grip - n };`],
  // (and runScore's sums of the damage against the grip, over one tank, tankDamage, and over the run, runPrices, 10.4.4,
  // are not made)
  ['ai/runs.ts', `export function tankDamage(state: GameState, subs: readonly { label: string; i: number }[]): { damage: number; lethal?: number; flatline?: number } {\n  const grip = state.runner.grip.length;`, `export function tankDamage(state: GameState, subs: readonly { label: string; i: number }[]): { damage: number; lethal?: number; flatline?: number } {\n  const grip = ${SW}?.damage ? Infinity : state.runner.grip.length;`],
  ['ai/runs.ts', `  for (let damage = damageOf(); damage > state.runner.grip.length; damage = damageOf()) {`, `  for (let damage = damageOf(); !${SW}?.damage && damage > state.runner.grip.length; damage = damageOf()) {`],
  ['ai/effectValues.ts', `export function damageWorth(state: GameState, n: number, drawBack = false, grip = state.runner.grip.length): number {`, `export function damageWorth(state: GameState, n: number, drawBack = false, grip = state.runner.grip.length): number {\n  if (${SW}?.damage) return 0;`],
  ['ai/effectValues.ts', `export function coreDamageWorth(state: GameState): number {`, `export function coreDamageWorth(state: GameState): number {\n  if (${SW}?.damage) return 0;`],
  // ... and the lethal tests (rule-3 count's read, deal 2091; the switch was half on: the walk's flatline test and the
  // net-damage answers, SUB_RULES' "n > grip" BLOCKs and their blocks condition, still read the grip): switched, no
  // damage is lethal on either side
  ['ai/walk/traversal.ts', `        return n > ws.grip ? this.r.flatline : next(this.damaged(ws, n, e.type));`, `        return n > ws.grip && !${SW}?.damage ? this.r.flatline : next(this.damaged(ws, n, e.type));`],
  ['ai/walk/traversal.ts', `if (u.netDamage !== undefined && u.netDamage <= ws.grip)`, `if (u.netDamage !== undefined && (${SW}?.damage || u.netDamage <= ws.grip))`],
  ['ai/walk/traversal.ts', `if (f.unless?.netDamage !== undefined && f.unless.netDamage <= ws.grip)`, `if (f.unless?.netDamage !== undefined && (${SW}?.damage || f.unless.netDamage <= ws.grip))`],
  ['ai/runs.ts', `const lethal = (state: GameState, n: number) => n > state.runner.grip.length;`, `const lethal = (state: GameState, n: number) => !${SW}?.damage && n > state.runner.grip.length;`],
  ['ai/runs.ts', `const damageOf = (state: GameState, n: number) => (n > state.runner.grip.length ? BLOCK : damageWorth(state, n, ownRun(state)));`, `const damageOf = (state: GameState, n: number) => (lethal(state, n) ? BLOCK : damageWorth(state, n, ownRun(state)));`],
  ['ai/runs.ts', `    return n > state.runner.grip.length ? BLOCK : n * coreDamageWorth(state) + damageWorth(state, n);`, `    return lethal(state, n) ? BLOCK : n * coreDamageWorth(state) + damageWorth(state, n);`],
  ['ai/runs.ts', `    return x > state.runner.grip.length ? BLOCK : damageWorth(state, x, ownRun(state)) + tagCost(state) * x;`, `    return lethal(state, x) ? BLOCK : damageWorth(state, x, ownRun(state)) + tagCost(state) * x;`],
  // tags: one owner for both sides (tagCost) priced 0
  ['ai/runs.ts', `export function tagCost(state: GameState): number {`, `export function tagCost(state: GameState): number {\n  if (${SW}?.tags) return 0;`],
  // ... and SUB_RULES' price of an untagged Runner's "end the run if the runner is tagged" (1; the walk meets it as a
  // condition on the Runner's tags, which the tags switch leaves standing)
  ['ai/runs.ts', `price: (state, sel) => (state.runner.tags >= condOf<'runnerTagsAtLeast'>(sel).n ? BLOCK : 1)`, `price: (state, sel) => (state.runner.tags >= condOf<'runnerTagsAtLeast'>(sel).n ? BLOCK : ${SW}?.tags ? 0 : 1)`],
  // run-begin money and the fund: the walk's fund taken off (bad publicity; the run event's bonus is off by options)
  ['ai/runner/walkView.ts', `  first.fund = planning ?`, `  first.fund = ${SW}?.runBegin ? 0 : planning ?`],
  // ... and the run-begin cards (Knickknack's trash for credits, Side Hustle's payout), which runScore does not walk
  ['ai/runner/walkView.ts', `  const odd = oddCost(state);`, `  if (${SW}?.runBegin) board.runBegins = [];\n  const odd = oddCost(state);`],
  // the toll: the approach tolls off both sides
  ['ai/runner/walkView.ts', `...(approach.length ? { approach } : {})`, `...(approach.length && !${SW}?.toll ? { approach } : {})`],
  ['ai/runs.ts', `export function approachCost(state: GameState, serverId: string, clicks: number, credits: number, thisRun = false): { cost: number; credits: number } | null {`, `export function approachCost(state: GameState, serverId: string, clicks: number, credits: number, thisRun = false): { cost: number; credits: number } | null {\n  if (${SW}?.toll) return { cost: 0, credits: 0 };`],
  // a bypass chosen as an option: the rig's bypasses off both sides (the walk's fits and bypass cards; runBypasses)
  ['ai/runner/walkView.ts', `  const fits = gathering.fitMasks(state, server);`, `  const fits = ${SW}?.bypass ? undefined : gathering.fitMasks(state, server);\n  if (${SW}?.bypass) board.bypasses = [];`],
  ['ai/runs.ts', `  if (!plan().bypass || !server) return out;`, `  if (!plan().bypass || !server || ${SW}?.bypass) return out;`],
  // a jack-out: the walk without it
  ['ai/runner/runLine.ts', `    jackOut: true,`, `    jackOut: !${SW}?.jack,`],
  // R-73's Corp choice (rows 9, 18): the walk takes "X or end the run" as the run ended, as runScore's SUB_RULES do
  // (the opposite reading of the Corp choices now walked below: when both are on in a cumulative set, the later one wins)
  ['ai/runner/runLine.ts', `    orEndTakesEnd: false,`, `    orEndTakesEnd: !!${SW}?.corpChoice && !${SW}?.corpTakes,`],
  // runScore's floors: its value floor skipped (its budget floor stays: the walk's pool is the same bound); the walk's
  // ends that are not a breach as no way in
  ['ai/runs.ts', `  if (value <= 0) return -Infinity;`, `  if (value <= 0 && !${SW}?.floors) { if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.why = 'value'; return -Infinity; }`],
  ['ai/runner/runLine.ts', `    end: (ws, kind) => priced(ws, kind),`, `    end: (ws, kind) => (${SW}?.floors ? fail : priced(ws, kind)),`],
  // ... and any BLOCK: a flatline is no way in, as runScore's lethal BLOCK
  ['ai/runner/runLine.ts', `    flatline: A.of(loss, null),`, `    flatline: ${SW}?.floors ? fail : A.of(loss, null),`],
  // ... and runScore's "cannot steal or trash" BLOCK (SUB_RULES): a breach with nothing to steal is no way in
  ['ai/runner/runLine.ts', `    breach: ws => priced(ws, 'breach'),`, `    breach: ws => (${SW}?.floors && ws.noSteal ? fail : priced(ws, 'breach')),`],
  // the empty-grip terms (runScore's only)
  ['ai/runs.ts', `  if (state.runner.grip.length === 0) value -= `, `  if (${SW}?.emptyGrip) value += 0;\n  else if (state.runner.grip.length === 0) value -= `],
  // the rig's extra accesses and their counters: one owner for both sides (breachAccesses) gives none
  ['ai/runs.ts', `export function breachAccesses(state: GameState, serverId: string): { accesses: number; cost: number } {`, `export function breachAccesses(state: GameState, serverId: string): { accesses: number; cost: number } {\n  if (${SW}?.extra) return { accesses: 0, cost: 0 };`],
  // the unknown-ice split and waste's reserve: the walk without the keep-back (its pool the whole pool)
  ['ai/runner/runLine.ts', `  const pool = q.locked ? q.pool : Math.max(0, q.pool - outside.credits);`, `  const pool = q.locked || ${SW}?.keepBack ? q.pool : Math.max(0, q.pool - outside.credits);`],
  // counter and discard prices: one owner for counters (counterWorth) priced 0; the walk's discards (a plan's) unpriced
  ['ai/counterValues.ts', `export function counterWorth(state: GameState, card: CardInstance, type: CounterType): number {`, `export function counterWorth(state: GameState, card: CardInstance, type: CounterType): number {\n  if (${SW}?.counters) return 0;`],
  ['ai/runner/walkWorth.ts', `  const cards = e.damage + e.discard;`, `  const cards = e.damage + (${SW}?.counters ? 0 : e.discard);`],
  // ... and Audrey v2's plan, its hand-set counter and grip-card prices (AUDREY_COUNTER, AUDREY_DISCARD; the rule-3
  // count's read, deal NRDB 1251: the switch had missed them)
  ['ai/runs.ts', `      const value = uses * AUDREY_COUNTER + boosts * AUDREY_DISCARD;`, `      const value = ${SW}?.counters ? 0 : uses * AUDREY_COUNTER + boosts * AUDREY_DISCARD;`],
  // ... and a breaker a plan uses up (Mayfly's trash): runScore's hand-set 2, the walk's runnerEffect, both 0
  ['ai/runs.ts', `    const value = facts?.trashedWhenRunEnds ? 2 : 0;`, `    const value = facts?.trashedWhenRunEnds && !${SW}?.counters ? 2 : 0;`],
  ['ai/runner/walkWorth.ts', `    if (e.bounced.includes(i)) lostCards +=`, `    if (${SW}?.counters && (CARDS[rig[i].cardCode]?.runFacts as any)?.breaker?.trashedWhenRunEnds) continue;\n    if (e.bounced.includes(i)) lostCards +=`],
  ['ai/runner/walkWorth.ts', `import { counterWorth } from '../counterValues';`, `import { counterWorth } from '../counterValues';\nimport { CARDS } from '../cards';`],
  // ADDED after the rule-3 count's read (deals 1211, 1411; a deviation): the credit slide's curve, runScore pricing each
  // subroutine's payment or loss on the slide alone (SUB_RULES' creditCost) beside its break credits (spendCost of the
  // sum), against the walk's one spendCost of all it spent; switched, a credit is priced at the first credit's rate on
  // both sides (creditCost is spendCost), so the sums compose
  ['ai/runs.ts', `export function creditCost(state: GameState, credits: number): number {\n  if (credits <= 0) return 0;`, `export function creditCost(state: GameState, credits: number): number {\n  if (credits <= 0) return 0;\n  if (${SW}?.slide) return credits * (creditSlide(state.runner.credits, creditNeed(state, 'runner')) - creditSlide(state.runner.credits - 1, creditNeed(state, 'runner')));`],
  // ADDED after the rule-3 count's read (deal 1321; a deviation): Diviner's chance (row 17), SUB_RULES' "odd cost"
  // price (BLOCK at a grip of 1 or less, else 4) against the walk's chance from the grip; switched, both read the run
  // going on: runScore prices the subroutine as its 1 net damage, the walk takes the "no" side
  ['ai/runs.ts', `price: state => (state.runner.grip.length <= 1 ? BLOCK : 4), blocks: state => state.runner.grip.length <= 1 },`, `price: state => (${SW}?.chance ? damageOf(state, 1) : state.runner.grip.length <= 1 ? BLOCK : 4), blocks: state => (${SW}?.chance ? lethal(state, 1) : state.runner.grip.length <= 1) },`],
  ['ai/runner/runLine.ts', `    chance: (p, yes, no, ws) => A.chance(`, `    chance: (p, yes, no, ws) => ${SW}?.chance ? no() : A.chance(`],
  // DEBUG_PARTS=1: each side's terms, recorded on the unexplained samples
  // ... and where runScore returned no way in (its early returns)
  ['ai/runs.ts', `  if (!prices) return -Infinity;`, `  if (!prices) { if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.why = 'prices'; return -Infinity; }`],
  ['ai/runs.ts', `    if (total(price) === BLOCK) return -Infinity;`, `    if (total(price) === BLOCK) { if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.why = 'BLOCK ' + ice.cardCode + ' ' + JSON.stringify(price); return -Infinity; }`],
  ['ai/runs.ts', `  if (known > budget) return -Infinity;`, `  if (known > budget) { if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.why = 'budget ' + known + ' > ' + budget; return -Infinity; }`],
  ['ai/runs.ts', `  if (!approach) return -Infinity;`, `  if (!approach) { if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.why = 'approach'; return -Infinity; }`],
  ['ai/runs.ts', `  return value - spendCost(state, paid) - lost - spendCost(state, waste) - approach.cost - runClick(state) - bypassed.price;\n}`, `  if ((globalThis as any).__w1dbg) (globalThis as any).__w1dbg.rs = { breached, value, paid, spend: spendCost(state, paid), lost, waste: spendCost(state, waste), approach: approach.cost, click: runClick(state), bypass: bypassed.price, iceDamage, grip };\n  return value - spendCost(state, paid) - lost - spendCost(state, waste) - approach.cost - runClick(state) - bypassed.price;\n}`],
  // (W2: the end board's parts, endParts' return; on W1's tree the patch is endWorth's sum, at ai-runner-w1 e1efe7e)
  ['ai/runner/walkWorth.ts', `  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outside.lost + (outside.waste > 0 ? spendCost(state, outside.waste) : 0) };`, `  if ((globalThis as any).__w1dbg) ((globalThis as any).__w1dbg.w ??= []).push({ kind: e.kind, breach, spent, money, clicks, damage, tags, counters, lostCards, labels, outLost: outside.lost, outWaste: outside.waste > 0 ? spendCost(state, outside.waste) : 0, outCredits: outside.credits, pool0, end: e.pool, grip: e.grip });\n  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outside.lost + (outside.waste > 0 ? spendCost(state, outside.waste) : 0) };`],
  // a credit condition read at that moment's pool: the walk reads it at the question's start pool less the ice's own
  // loss before it, as runScore's SUB_RULES look-ahead does ("credits - 3 <= 6", Whitespace's: the only such condition)
  ['ai/runner/runLine.ts', `    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),`, `    creditsAtMost: (ws, n, next, end) => ((${SW}?.creditCond ? (globalThis as any).__w1pool0 - 3 : ws.pool) <= n ? end() : next(ws)),`],
  ['ai/runner/runLine.ts', `  const start = startOf(q, outside);`, `  const start = startOf(q, outside);\n  (globalThis as any).__w1pool0 = start.pool;`],
  // a partial break cheaper than the sum: the walk breaks every open subroutine of an ice or none
  ['ai/walk/traversal.ts', `    for (let set = 0; set < (ice.resolving ? 1 : 1 << open.length); set++) {`, `    for (let set = 0; set < (ice.resolving ? 1 : 1 << open.length); set++) {\n      if (${SW}?.partial && set !== 0 && set !== (1 << open.length) - 1) continue;`],
  // the Corp choices now walked (the bar's class; the trash or bounce target and the X of "X or end the run"), against
  // SUB_RULES' price of the whole subroutine: switched, the Corp takes the X, and the target is a label priced by the
  // subroutine's whole text (labelPrice's sublabel path, runScore's SUB_RULES), no card leaving the rig
  ['ai/walk/traversal.ts', `    if (!f.orEndRun) return best;`, `    if (!f.orEndRun || ${SW}?.corpTakes) return best;`],
  ['ai/walk/traversal.ts', `        return this.r.leavesOut ? next(ws) : this.corpTakes(`, `        return this.r.leavesOut ? next(ws) : ${SW}?.corpTakes ? next(this.r.mark!(ws, { kind: 'label', effect: { ...e, text: '' } as any, ice: card, sub })) : this.corpTakes(`],
  // and Mycoweb's lend (the bar names it in this class; re-count 46257758950's worst deals): switched, the borrowing
  // subroutine is a label priced by its whole text, as SUB_RULES prices it, no lent subroutine walked
  ['ai/walk/traversal.ts', `        return this.borrow(ws, card, e.subtype, next, at);`, `        return ${SW}?.corpTakes && !this.r.leavesOut ? next(this.r.mark!(ws, { kind: 'label', effect: { ...e, text: '' } as any, ice: card, sub })) : this.borrow(ws, card, e.subtype, next, at);`],
  // ADDED after the shard-0 start-up check (deal 1941; a deviation): a bioroid broken by clicks, the walk mixing click
  // breaks with a breaker's plan and leaving a subroutine to resolve, against runScore's "clicks only for the blocking
  // subroutines, and only with no breaker plan" (bioroidClicks, selfBreakPrice); switched, neither side breaks by clicks
  ['ai/walk/traversal.ts', `          const clicks = ice.bioroid && y > 0 ? ice.breakClicks[y] : 0;`, `          if (y > 0 && ice.bioroid && ${SW}?.bioroid) break;\n          const clicks = ice.bioroid && y > 0 ? ice.breakClicks[y] : 0;`],
  ['ai/runs.ts', `  if (!isBioroid(ice)) return BLOCKED;`, `  if (!isBioroid(ice) || ${SW}?.bioroid) return BLOCKED;`],
  ['ai/runs.ts', `    if (!card.isRezzed || !isBioroid(card)) continue;`, `    if (!card.isRezzed || !isBioroid(card) || ${SW}?.bioroid) continue;`],
  // ADDED after the wider local sample (7 deals; a deviation): a break by Botulus, the walk spending its hosted counters
  // where it likes against runScore's "the worst subroutines free, the rest by one plan"; switched, neither side uses it
  ['ai/walk/traversal.ts', `      const hosted = ice.anyBreaker ? ice.botulus.filter(i => !ws.gone.includes(i)) : [];`, `      const hosted = ice.anyBreaker && !${SW}?.botulus ? ice.botulus.filter(i => !ws.gone.includes(i)) : [];`],
  ['ai/runs.ts', `export function botulusBreaks(state: GameState, ice: CardInstance): number {`, `export function botulusBreaks(state: GameState, ice: CardInstance): number {\n  if (${SW}?.botulus) return 0;`],
  // ADDED after the wider local sample (a deviation): the labels, each effect the walk cannot carry priced alone by its
  // text, against runScore's SUB_RULES price of the whole subroutine; switched, the walk prices each labelled subroutine
  // once, by its whole label, as runScore does
  ['ai/runner/walkWorth.ts', `  for (const l of e.labels) labels += labelPrice(state, l);`, `  if (${SW}?.labels) {\n    for (const where of new Set(e.labels.map(l => l.split('|')[0]))) labels += labelPrice(state, where);\n  } else for (const l of e.labels) labels += labelPrice(state, l);`],
  // ADDED after the first local sample (not in the bar's list; a deviation): the Corp's credit gains, SUB_RULES' prices
  // against the end board's Corp credits; switched, neither side prices them
  ['ai/runs.ts', `price: state => 0.3 * state.runner.tags, blocks: never }`, `price: state => (${SW}?.corpGain ? 0 : 0.3 * state.runner.tags), blocks: never }`],
  ['ai/runs.ts', `nOf(f, 'corpGainsCredits') === 1, price: () => 0.3, blocks: never }`, `nOf(f, 'corpGainsCredits') === 1, price: () => (${SW}?.corpGain ? 0 : 0.3), blocks: never }`],
  ['ai/runs.ts', `DRAWS.has(first(f, 'corpSide').text), price: () => 0.8, blocks: never }`, `DRAWS.has(first(f, 'corpSide').text), price: () => (${SW}?.corpGain ? 0 : 0.8), blocks: never }`],
  ['ai/runs.ts', `price: (_state, sel) => 0.4 * (nOf(sel.facts, 'corpGainsCredits') as number), blocks: never }`, `price: (_state, sel) => (${SW}?.corpGain ? 0 : 0.4 * (nOf(sel.facts, 'corpGainsCredits') as number)), blocks: never }`],
  ['ai/runner/walkWorth.ts', `      corp: { ...state.corp, credits: e.corp },`, `      corp: { ...state.corp, credits: ${SW}?.corpGain ? state.corp.credits : e.corp },`],
  // ADDED after the first local sample (not in the bar's list; a deviation): the breach priced on the end board (its pool,
  // tags, clicks, rig and the Corp's credits) against runScore's start board; switched, the walk prices the start board
  ['ai/runner/walkWorth.ts', `    const board: GameState = {`, `    const board: GameState = ${SW}?.endBoard ? state : {`],
];
function makeTree(): string {
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, 'W');
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  // the engine judge (rule 2 on the L9 deals), reading the tree's src
  mkdirSync(join(dir, 'tests', 'helpers'), { recursive: true });
  cpSync('tests/helpers/walkJudge.ts', join(dir, 'tests', 'helpers', 'walkJudge.ts'));
  hook(dir);
  const missed: string[] = [];
  for (const [f, at, to] of PATCHES)
    edit(dir, f, text => {
      if (text.split(at).length === 2) return text.replace(at, () => to);
      missed.push(`${f}: ${at.slice(0, 100)}`);
      return text;
    });
  if (missed.length) throw new Error(`switch patches that do not match once:\n${missed.join('\n')}`);
  return dir;
}

// ------------------------------------------------------------------------------------------------ the ask
/** What the count reads of one ask of the reading (W1 commit 2's outputs, 4.2's table and the Corp side's condition 4). */
export interface Asked {
  /** The end-board worth of the best line; -Infinity when no line reaches the breach. */
  worth: number;
  reaches: boolean;
  /** The best line's first step, as the translator would name it (commit 3). */
  first: string | null;
  /** The end board's fields, by name (the field comparison of rule 2 and the swap test read the same object). */
  end: Record<string, unknown> | null;
  /** Mid-resolution position (S6): refused, not asked. */
  refused?: 'midResolution';
}
type Ask = (state: GameState, server: string, options: any) => Asked | null;
/** The stub until commit 2: answers nothing. */
const STUB: Ask = () => null;
let ASK: Ask = STUB;
async function loadAsk(dir: string): Promise<'reading' | 'stub'> {
  const path = join(dir, 'src', READING);
  if (!existsSync(path)) return 'stub';
  const m = await import(/* @vite-ignore */ path);
  if (typeof m.runLine !== 'function') throw new Error(`${READING} has no runLine export`);
  ASK = (state, server, options) => m.runLine(state, server, options) as Asked;
  return 'reading';
}

// ------------------------------------------------------------------------------------------------ the rows
const C = {
  host: '' as '' | 'corp' | 'runner',
  plan: 0,
  depth: 0,
  rows: {} as Record<string, Record<string, number>>,
  /** The ranking groups of this top-level decision: the asks of one board object and options, for decision differences. */
  groups: new Map<object, Map<string, { server: string; score: number; worth: number | null; cls: string | null }[]>>(),
  /** Differences seen in rollout and reply asks, for ATTRIB_EVERY's sampling. */
  attribN: 0,
  parts: null as unknown,
  unexplained: [] as unknown[],
  judged: [] as unknown[],
  /** (state, server) pairs the judge has played this top-level decision. */
  judgedAt: new WeakMap<object, Set<string>>(),
  samples: [] as unknown[],
  errors: [] as string[],
};
const kindOf = (): string => (C.host === 'corp' ? 'reply' : C.plan > 0 ? 'rollout' : 'deciding');
function bump(kind: string, field: string, x = 1) {
  const r = (C.rows[kind] ??= {});
  r[field] = (r[field] ?? 0) + x;
}
const same = (a: number, b: number) => (a === -Infinity && b === -Infinity) || (a === Infinity && b === Infinity) || Math.abs(a - b) <= EPS;

function hookFn(name: string, f: (...a: any[]) => any, a: any[]): any {
  if (!C.host) return f(...a);
  if (name === 'planTurn') {
    C.plan++;
    try {
      return f(...a);
    } finally {
      C.plan--;
    }
  }
  // runScore: only the outermost call is a run decision's ask (a price that reads another run's price is not one)
  if (C.depth) return f(...a);
  if (name === 'runWorth') {
    // AT=reader: the reader's answer plays; runScore is asked beside it where the reader reads the walk
    C.depth++;
    let played: number;
    try {
      played = f(...a);
    } finally {
      C.depth--;
    }
    if (BESIDE?.walkReads('ranking')) count(a, BESIDE.runScore);
    return played;
  }
  return count(a, f);
}

/** One ask counted (rule 3): `f` is runScore, its value against the reading's worth; returns runScore's value. */
function count(a: any[], f: (...a: any[]) => any): number {
  C.depth++;
  let score: number;
  try {
    score = f(...a);
  } finally {
    C.depth--;
  }
  const [state, server, options] = a as [GameState, string, any];
  const kind = kindOf();
  bump(kind, 'asks');
  C.depth++;
  let r: Asked | null = null;
  try {
    r = ASK(state, server, options ?? {});
  } catch (e) {
    bump(kind, 'askErrors');
    if (C.errors.length < 20) C.errors.push(`${kind} ${server}: ${(e as Error).stack?.slice(0, 300)}`);
  } finally {
    C.depth--;
  }
  let cls: string | null = null;
  if (!r) bump(kind, 'notAsked');
  else if (r.refused) bump(kind, `refused:${r.refused}`);
  else {
    bump(kind, 'read');
    if (!same(r.worth, score)) {
      bump(kind, 'differ');
      if (kind === 'deciding' || C.attribN++ % ATTRIB_EVERY === 0) {
        cls = attribute(state, server, options ?? {}, f);
        bump(kind, 'attributed');
        bump(kind, `class:${cls}`);
        if (cls === 'unexplained' && C.unexplained.length < UNEXPLAINED)
          C.unexplained.push({ kind, server, T: state.turnNumber, credits: state.runner.credits, clicks: state.runner.clicks, grip: state.runner.grip.length, tags: state.runner.tags, ice: state.corp.servers[server]?.ice.map(c => `${c.cardCode}${c.isRezzed ? '' : '*'}`), rig: rigCodes(state), options: optionKeys(options), runScore: score, worth: r.worth, end: r.end, line: (r as any).line, parts: C.parts });
      }
    }
    if (r.reaches !== (score > -Infinity)) bump(kind, 'reachDiffer');
    if (kind === 'deciding') judgeAt(state, server, options ?? {});
  }
  const key = JSON.stringify({ ...(options ?? {}), memory: undefined });
  let g = C.groups.get(state);
  if (!g) C.groups.set(state, (g = new Map()));
  const list = g.get(key) ?? [];
  if (!list.some(x => x.server === server)) list.push({ server, score, worth: r && !r.refused ? r.worth : null, cls });
  g.set(key, list);
  const differs = !!r && !r.refused && !same(r.worth, score);
  if (C.samples.length < SAMPLES && (!SAMPLE_DIFF || differs))
    C.samples.push({ kind, server, T: state.turnNumber, credits: state.runner.credits, clicks: state.runner.clicks, grip: state.runner.grip.length, ice: state.corp.servers[server]?.ice.map(c => `${c.cardCode}${c.isRezzed ? '' : '*'}`), runScore: score, worth: r?.worth, end: r?.end, line: (r as any)?.line });
  return score;
}

// ------------------------------------------------------------------------------------------------ rule 3: the classes
/**
 * The classes in the bar's order (bar-w1.md, rule 3); `sw` names a tree switch (PATCHES), `opts` a RunOptions change both
 * sides read. A difference is in the first class whose switch alone closes it (|worth - runScore| <= 1e-9 with the
 * switch on), else unexplained. 'control' (no switch, a fresh copy) comes first: a difference it closes is a memo or a
 * nondeterminism, not a class (expected 0). Classes with no switch here (an inert subroutine broken: the Runner's
 * reading keeps leavesOut off, so it has none) are not listed and fall to unexplained; the log says so. The Corp
 * choices now walked switch covers the trash or bounce target, the X of "X or end the run" and Mycoweb's lend. Classes added after the
 * first local samples are named "(added)": the breach priced on the end board and the Corp's credit gains (deal 1001),
 * a break by Botulus and the labels priced by effect (seven deals), a bioroid broken by clicks (shard 0's deal 1941).
 */
const SWITCHES: { name: string; sw?: string; opts?: (o: any) => any }[] = [
  { name: 'control' },
  { name: 'clicks along the run', sw: 'clicks' },
  { name: 'damage', sw: 'damage' },
  { name: 'tags', sw: 'tags' },
  { name: "a credit condition at that moment's pool", sw: 'creditCond' },
  { name: 'a partial break cheaper than the sum', sw: 'partial' },
  { name: 'run-begin money and the fund', sw: 'runBegin', opts: o => ({ ...o, bonusCredits: 0 }) },
  { name: 'the toll', sw: 'toll' },
  { name: 'a bypass', sw: 'bypass' },
  { name: 'a jack-out', sw: 'jack' },
  { name: "R-73's Corp choice", sw: 'corpChoice' },
  { name: "runScore's floors", sw: 'floors' },
  { name: 'the empty-grip terms', sw: 'emptyGrip' },
  { name: "the rig's extra accesses", sw: 'extra' },
  { name: 'success credits', opts: o => ({ ...o, successCredits: 0, successBonus: 0 }) },
  { name: "Baker's redirect", opts: o => ({ ...o, baker: false }) },
  { name: "Window's derez", opts: o => ({ ...o, derezOne: false }) },
  { name: 'shred', opts: o => ({ ...o, shred: false }) },
  { name: 'the unknown-ice keep-back', sw: 'keepBack' },
  { name: 'the Corp choices now walked', sw: 'corpTakes' },
  { name: 'counter and discard prices', sw: 'counters' },
  { name: 'the breach on the end board (added)', sw: 'endBoard' },
  { name: "the Corp's credit gains (added)", sw: 'corpGain' },
  { name: 'a break by Botulus (added)', sw: 'botulus' },
  { name: 'the labels, priced by effect (added)', sw: 'labels' },
  { name: 'a bioroid broken by clicks (added)', sw: 'bioroid' },
  { name: "the credit slide's curve (added)", sw: 'slide' },
  { name: "Diviner's chance (added)", sw: 'chance' },
];
/** ATTRIB_EVERY=n: every deciding difference is attributed, and every n-th rollout or reply difference (default 1: all). */
const ATTRIB_EVERY = Number(process.env.ATTRIB_EVERY ?? 1);
/** UNEXPLAINED=n: the first n unexplained differences of each deal printed in full, to be read (rule 3). */
const UNEXPLAINED = Number(process.env.UNEXPLAINED ?? 20);
const rigCodes = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => c.cardCode);
const optionKeys = (o: any) => Object.keys(o ?? {}).filter(k => o[k] !== undefined && k !== 'memory');
/**
 * The class of one difference. First each switch alone, in order: the first that closes it is its class. Else the
 * switches are put on together in order until the difference closes, and each earlier one is taken off again where the
 * rest still close it: the class is that set, "a + b" (two facts at once, each named). Else unexplained.
 */
function attribute(state: GameState, server: string, options: any, f: (...a: any[]) => any): string {
  const G = globalThis as any;
  const closes = (ks: (typeof SWITCHES)[number][]): boolean => {
    // A fresh copy: the board memos (valueModel's, the walk's plans) are keyed on the state object, and a switch changes prices
    const s = structuredClone(state);
    let o = options;
    for (const k of ks) if (k.opts) o = k.opts(o);
    G.__w1sw = Object.fromEntries(ks.filter(k => k.sw).map(k => [k.sw, true]));
    try {
      const a = f(s, server, o);
      const b = ASK(s, server, o);
      if (G.__w1dbg) G.__w1dbg.ab = { a: String(a), b: String(b?.worth), refused: b?.refused ?? null };
      return !!b && !b.refused && same(b.worth, a);
    } catch (e) {
      // a switch that throws closes nothing (counted: a switch should not throw)
      bump(kindOf(), 'switchErrors');
      if (C.errors.length < 20) C.errors.push(`switch ${ks.map(k => k.name).join('+')}: ${(e as Error).stack?.slice(0, 300)}`);
      return false;
    } finally {
      G.__w1sw = {};
    }
  };
  C.depth++;
  try {
    for (const k of SWITCHES) if (closes([k])) return k.name;
    const on: (typeof SWITCHES)[number][] = [];
    let n = -1;
    for (let i = 1; i < SWITCHES.length; i++) {
      on.push(SWITCHES[i]);
      if (i > 1 && closes(on)) {
        n = i;
        break;
      }
    }
    if (n < 0) {
      if (process.env.DEBUG_PARTS === '1') {
        G.__w1dbg = {};
        closes(SWITCHES.slice(1));
        C.parts = G.__w1dbg;
        G.__w1dbg = undefined;
      }
      return 'unexplained';
    }
    const set = [...on];
    for (let i = set.length - 2; i >= 0; i--) {
      const less = set.filter((_, j) => j !== i);
      if (closes(less)) set.splice(i, 1);
    }
    return set.map(k => k.name).join(' + ');
  } finally {
    C.depth--;
  }
}

// ------------------------------------------------------------------------------------------------ rule 2 on the L9 deals
/**
 * Rule 2 on the L9 deals (the g1 and NRDB pools are the L9 deals 45444888753 and 45458221138: the same seeds and decks,
 * played on this tree): at each deciding ask of a plain run (no run event's options) from the Runner's main action, the
 * engine judge (tests/helpers/walkJudge.ts, line mode) plays the reading's best line on a copy of the Runner's dealt view
 * with every ice of that server rezzed (M7, M10: the copy is rezzed, and the log says so); its end board is compared
 * field by field. Each difference is filed by the judge test's classes (tests/helpers/walkJudge.ts FACT_GAPS), else
 * unfiled and printed.
 */
let JUDGE: ((s: GameState, server: string) => any) | null = null;
/** The judge test's classes (tests/helpers/walkJudge.ts FACT_GAPS), the tree's copy. */
let FILE: ((s: GameState, server: string, diffs: string[], labels: string[]) => string) | null = null;
const JUDGE_ON = process.env.JUDGE !== '0';
const titleOf = (t: Tree, c: { cardCode: string }) => (t.core as any).cardDef?.(c)?.title ?? c.cardCode;
let TREE: Tree | null = null;
function judgeAt(state: GameState, server: string, options: any) {
  if (!JUDGE_ON || !JUDGE || state.activePlayer !== 'runner' || state.activeRun || state.pendingPrompts.length || state.runner.clicks < 1) return;
  if (optionKeys(options).some(k => !['wary'].includes(k))) return;
  let seen = C.judgedAt.get(state);
  if (!seen) C.judgedAt.set(state, (seen = new Set()));
  if (seen.has(server)) return;
  seen.add(server);
  const kind = 'deciding';
  C.depth++;
  const G = globalThis as any;
  const host = C.host;
  try {
    const s = structuredClone(state);
    for (const c of s.corp.servers[server]?.ice ?? []) c.isRezzed = true;
    // The judge plays outside the agent's decision: no hooks count its prices
    C.host = '';
    G.__w1sw = {};
    const j = JUDGE(s, server);
    if (j.asked.refused || !j.asked.end) {
      bump(kind, 'judgeNotAsked');
      return;
    }
    bump(kind, 'judged');
    const diffs: string[] = [...j.diffs, ...j.gaps.map((g: string) => `gap: ${g}`)];
    if (!diffs.length) {
      bump(kind, 'judgeEqual');
      return;
    }
    const filed = FILE!(s, server, diffs, j.asked.end.labels ?? []);
    bump(kind, `judge:${filed}`);
    if (filed === 'unfiled' && C.judged.length < UNEXPLAINED)
      C.judged.push({ server, T: s.turnNumber, credits: s.runner.credits, clicks: s.runner.clicks, ice: s.corp.servers[server].ice.map(c => titleOf(TREE!, c)), rig: rigCodes(s).map(code => titleOf(TREE!, { cardCode: code })), diffs, line: j.asked.line });
  } catch (e) {
    bump(kind, 'judgeErrors');
    if (C.errors.length < 20) C.errors.push(`judge ${server}: ${(e as Error).stack?.slice(0, 300)}`);
  } finally {
    C.host = host;
    C.depth--;
  }
}

/** At the end of a top-level decision: each ranking group's argmax by runScore against by the reading (decision differences). */
function closeGroups() {
  const kind = kindOf();
  for (const g of C.groups.values())
    for (const list of g.values()) {
      if (list.some(x => x.worth === null)) continue;
      const best = (f: (x: (typeof list)[number]) => number) => {
        let top = list[0];
        for (const x of list) if (f(x) > f(top)) top = x;
        return f(top) > -Infinity ? top.server : 'none';
      };
      bump(kind, 'groups');
      if (best(x => x.score) !== best(x => x.worth as number)) {
        bump(kind, 'decisionDiffer');
        // The classes of the group's differing asks (each once; 'unattributed' where a rollout or reply ask was not sampled)
        const classes = new Set(list.filter(x => !same(x.score, x.worth as number)).map(x => x.cls ?? 'unattributed'));
        for (const c of classes) bump(kind, `decisionClass:${c}`);
      }
    }
  C.groups = new Map();
}

// ------------------------------------------------------------------------------------------------ plays
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
function dealState(t: Tree, d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r));
}
/** Agents whose top-level decisions set the host (chooseAction, chooseRez, chooseOffTurn). */
function agentsOf(t: Tree) {
  let nested = 0;
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        nested++;
        C.host = side;
        try {
          return f.call(agent, s, ...rest);
        } finally {
          closeGroups();
          C.host = '';
          nested--;
        }
      };
    }
    return agent;
  };
  return { corp: wrap(t.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.createAgent('runner', 'normal'), 'runner') };
}
const flush = () => {
  const rows = C.rows;
  const errors = C.errors;
  const samples = C.samples;
  const unexplained = C.unexplained;
  const judged = C.judged;
  C.rows = {};
  C.errors = [];
  C.samples = [];
  C.unexplained = [];
  C.judged = [];
  return { rows, errors, unexplained, judged, ...(SAMPLES ? { samples } : {}) };
};

function playDeal(t: Tree, pool: string, d: Deal) {
  t.clear();
  const g = new t.GameRunner(dealState(t, d), agentsOf(t));
  let steps = 0;
  let error: string | null = null;
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  out({ kind: 'deal', pool, seed: d.seed, steps, T: g.state.turnNumber, winner: g.state.winner ?? null, error, ...flush() });
}

function decisionOf(core: any, s: GameState): boolean {
  const side = core.actingSide(s);
  if (!side || s.winner) return false;
  const w = s.priority;
  if (s.pendingPrompts.length === 0 && w && w.holder !== s.activePlayer) return !!core.wantsStop(s, side, w);
  return true;
}
function playHuman(t: Tree, file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const src = `human:${file.split('/').pop()}`;
  t.clear();
  let s: GameState;
  if (r.startsAt === 'state') s = structuredClone(r.state);
  else {
    s = t.core.createInitialGameState(t.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
  }
  const agents = agentsOf(t);
  let decisions = 0;
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    const ai = { ...s, stops: { corp: 'ai', runner: 'ai' } } as GameState;
    if (decisionOf(t.core, ai)) {
      decisions++;
      try {
        new t.GameRunner(structuredClone(ai), agents).step();
      } catch (e) {
        if (C.errors.length < 20) C.errors.push(`moves[${j}]: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    try {
      s = t.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
  }
  out({ kind: 'human', pool: 'human', src, moves: r.moves.length, decisions, stopped, ...flush() });
}

async function main() {
  const dir = makeTree();
  (globalThis as any).__w1Hook = hookFn;
  const t = await loadTree('W', dir);
  const reading = await loadAsk(dir);
  TREE = t;
  if (AT === 'reader') {
    const callers = await import(/* @vite-ignore */ join(dir, 'src', 'ai/runner/callers.ts'));
    BESIDE = { runScore: (t as any).runs.runScore, walkReads: callers.walkReads };
  }
  if (JUDGE_ON) {
    JUDGE = (s, server) => judgeMod.judgeRun(s, server, 'line');
    FILE = (s, server, diffs, labels) => judgeMod.FACT_GAPS.find((f: any) => f.on(s, server, labels, diffs))?.name ?? 'unfiled';
  }
  const judgeMod = JUDGE_ON ? await import(/* @vite-ignore */ join(dir, 'tests', 'helpers', 'walkJudge.ts')) : null;
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f.replace(/\.json$/, ''))) sources.push({ pool, id: join(hd, f) });
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, reading, readingFile: READING, at: AT });
  for (const src of mine) {
    if (Date.now() - started > MAX_MS) break;
    try {
      if (src.pool === 'human') playHuman(t, src.id as string);
      else playDeal(t, src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
