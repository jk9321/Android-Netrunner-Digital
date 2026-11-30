/**
 * Untangle U2 count (brief netrunner-ai/untangle/briefs/u2-line-memo.md rev 1, item 1; red team S1, S5): how much of the
 * Corp's main-decision time a per-board memo of the pick-independent line answer, and of the board-level questions
 * `place` re-asks per install, could remove. Scripts only; measurement only (no line of logic changes in the tree).
 *
 * One tree (this checkout's src, copied) with timers on the functions below and one passive mark in `twoTurn` (the
 * point after which only the pick's part runs: the spare clicks' hold check and the veto). Each Corp main decision of the
 * playing Corp (GameRunner, RULE-SCRIPT-RULES) is a record (`kind: 'dec'`) with, by class (own = the decision's own
 * ladder and lineAsk; roll = inside a planner playout, not a reply; reply = inside a reply sample), per timed name:
 * [inclusive ms of its outermost calls, self ms, calls], and the repeat sums:
 *  - `twoTurn`: a call whose (board object, pricing frame key, held line's canonical value before the call) was asked
 *    before on that board (board-lived, as valueModel's memo()): its pick-independent ms (the call up to the mark, less
 *    the assetCover it asks, which reads the pick) is what a memo hit saves (`piRep`); `pi`, every call's part.
 *  - `scoringShort`, `reservedForAgenda`: a call whose (board, frame) was asked before (`bqRep`), not counted when it sits
 *    inside a repeated twoTurn's pick-independent part (already in piRep).
 *  - `serverHold`: (board, frame, server, opts) asked before on the same object (`shSame`, split by whether a place call
 *    is open: iceFallback/iceCount's), and calls that build their question and then find the answer in walkPick's
 *    existing value cache (`shValue`: turnQuestion ran, solveTurn did not; the equal question on another object, F145's
 *    kind); `tq`, the question-build ms (turnQuestion) of every call.
 *
 *   ARGS="POOL=batch,nrdb DEALS=1001,1011 MAX_STEPS=6000" npx vite-node scripts/untangle/u2-count.ts > out.txt
 * Summed by scripts/untangle/u2-count-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { Patch, corpMain, dealsOf, makeTree, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u2-count', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

const TIMED: [string, string][] = [
  ['ai/corp/core.ts', 'lineAsk'],
  ['ai/turnPlanner.ts', 'planTurn'],
  ['ai/turnPlanner.ts', 'playout'],
  ['ai/runnerReply.ts', 'runnerReply'],
  ['ai/corp/placement.ts', 'place'],
  ['ai/corp/placement.ts', 'placeRules'],
  ['ai/corp/placement.ts', 'twoTurn'],
  ['ai/corp/placement.ts', 'startTurnStep'],
  ['ai/corp/placement.ts', 'spareAfter'],
  ['ai/corp/placement.ts', 'assetCover'],
  ['ai/corp/placement.ts', 'scoringShort'],
  ['ai/corp/placement.ts', 'reservedForAgenda'],
  ['ai/corp/placement.ts', 'iceFallback'],
  ['ai/corp/placement.ts', 'iceCount'],
  ['ai/corp/placement.ts', 'iceRedirect'],
  ['ai/corp/placement.ts', 'centralIce'],
  ['ai/corp/placement.ts', 'assetPartner'],
  ['ai/corp/lines.ts', 'scoreInTwo'],
  ['ai/corp/lines.ts', 'lineHolds'],
  ['ai/corp/lines.ts', 'finishTurnStep'],
  ['ai/corp/lines.ts', 'heldLaterStep'],
  ['ai/corp/hold.ts', 'serverHold'],
  ['ai/corp/hold.ts', 'turnQuestion'],
  ['ai/corp/hold.ts', 'solveTurn'],
];
const REGIONS = new Set(['rank', 'lineAsk', 'planTurn', 'playout', 'runnerReply']);
/** The mark: past it, twoTurn runs only the pick's part (the spare clicks' hold check, the veto). */
const PATCHES: Patch[] = [['ai/corp/placement.ts', '  if (!pick) return { action: null, held: h };\n', `  if (!pick) return { action: null, held: h };\n  ${G}.__u2mark?.();\n`]];

function applyTimers(dir: string) {
  for (const [f, name] of TIMED) {
    const path = join(dir, 'src', f);
    const text = readFileSync(path, 'utf8');
    const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
    const hits = text.match(re) ?? [];
    if (hits.length !== 1) throw new Error(`timer ${name}: ${hits.length} definitions in ${f}`);
    const exported = hits[0].startsWith('export ');
    const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`).replace(/^export /, 'export '));
    writeFileSync(path, `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = ${G}.__u2T;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`);
  }
}

// ------------------------------------------------------------------------------------------------ the timer
type Frame = { name: string; t0: number; child: number; o0: number; rep?: boolean; counted?: boolean; mark?: number; ac: number; tq: number; solve: number };
type Dec = { t: Record<string, [number, number, number]>; r: Record<string, number> };
let D: Dec | null = null;
let ovh = 0;
const stack: Frame[] = [];
const regions: string[] = [];
const depth: Record<string, number> = {};
let frameKey: () => string = () => '';
/** Board-lived asked keys (valueModel memo's lifetime): the board object -> keys asked on it. */
const asked = new WeakMap<object, Set<string>>();
const ask = (s: object, k: string): boolean => {
  let m = asked.get(s);
  if (!m) asked.set(s, (m = new Set()));
  if (m.has(k)) return true;
  m.add(k);
  return false;
};
const canon = (x: unknown): string => {
  if (x === null || typeof x !== 'object') return JSON.stringify(x ?? null);
  if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
  return `{${Object.keys(x as object).sort().filter(k => (x as any)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canon((x as any)[k])}`).join(',')}}`;
};
const cls = () => (regions.includes('runnerReply') ? 'reply' : regions.includes('playout') ? 'roll' : 'own');
const add = (k: string, v: number) => {
  if (D) D.r[k] = (D.r[k] ?? 0) + v;
};
/**
 * Inside a part already counted as removable: a repeated twoTurn's pick-independent part (not past its mark, not inside
 * the assetCover it asks), or a repeated board question or serverHold counted itself (no time counted twice).
 */
function covered(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const f = stack[i];
    if (f.name === 'twoTurn') {
      const child = stack[i + 1];
      if (f.rep && f.mark === undefined && child?.name !== 'assetCover') return true;
    } else if (f.counted) return true;
  }
  return false;
}
const placeOpen = () => stack.some(f => f.name === 'place');

function timer(name: string, f: (...a: any[]) => any, a: any[]) {
  if (!D) return f(...a);
  const o0 = now();
  const c = cls();
  const k = `${c}/${name}`;
  let rep = false;
  // Repeat keys (the script's own work, taken out of every timer open around it)
  if (name === 'twoTurn') {
    rep = ask(a[0], `two|${frameKey()}|${canon(a[2])}`);
    add(`${c}|two.calls`, 1);
    if (rep) add(`${c}|two.rep`, 1);
    if (!a[1]) add(`${c}|two.noPick`, 1);
  } else if (name === 'scoringShort' || name === 'reservedForAgenda') {
    rep = ask(a[0], `${name}|${frameKey()}`);
    add(`${c}|${name}.calls`, 1);
    if (rep) add(`${c}|${name}.rep`, 1);
  } else if (name === 'serverHold') {
    rep = ask(a[0], `sh|${frameKey()}|${a[1]}|${canon(a[2])}`);
    add(`${c}|sh.calls`, 1);
    if (rep) add(`${c}|sh.same`, 1);
  }
  const isRegion = REGIONS.has(name);
  if (isRegion) regions.push(name);
  const outer = !depth[k];
  depth[k] = (depth[k] ?? 0) + 1;
  const parent = stack[stack.length - 1];
  const wasCovered = name !== 'twoTurn' && rep && covered();
  const fr: Frame = { name, t0: 0, child: 0, o0: 0, rep, counted: name !== 'twoTurn' && rep && !wasCovered, ac: 0, tq: 0, solve: 0 };
  stack.push(fr);
  ovh += now() - o0;
  fr.o0 = ovh;
  fr.t0 = now();
  try {
    return f(...a);
  } finally {
    const t1 = now();
    const ms = t1 - fr.t0 - (ovh - fr.o0);
    stack.pop();
    if (isRegion) regions.pop();
    depth[k]--;
    const r = (D.t[k] ??= [0, 0, 0]);
    if (outer) r[0] += ms;
    r[1] += ms - fr.child;
    r[2]++;
    if (parent) {
      parent.child += ms;
      if (name === 'assetCover' && parent.name === 'twoTurn' && parent.mark === undefined) parent.ac += ms;
      if (name === 'turnQuestion' || name === 'solveTurn') {
        // credited to the nearest serverHold
        for (let i = stack.length - 1; i >= 0; i--)
          if (stack[i].name === 'serverHold') {
            if (name === 'turnQuestion') stack[i].tq += ms;
            else stack[i].solve++;
            break;
          }
      }
    }
    if (name === 'twoTurn') {
      // the pick-independent part: up to the mark (or the whole call when it returns before it), less assetCover
      const upTo = fr.mark !== undefined ? fr.mark - fr.t0 - (fr as any).ovhAtMark : ms;
      const pi = Math.max(0, upTo - fr.ac);
      add(`${c}|two.pi`, pi);
      add(`${c}|two.ms`, ms);
      if (rep) add(`${c}|two.piRep`, pi);
    } else if (name === 'scoringShort' || name === 'reservedForAgenda') {
      add(`${c}|${name}.ms`, ms);
      if (rep && !wasCovered) add(`${c}|${name}.repMs`, ms);
    } else if (name === 'serverHold') {
      add(`${c}|sh.ms`, ms);
      add(`${c}|sh.tq`, fr.tq);
      if (rep && !wasCovered) {
        add(`${c}|sh.sameMs`, ms);
        if (placeOpen()) add(`${c}|sh.samePlaceMs`, ms);
      }
      if (!rep && fr.tq > 0 && fr.solve === 0) {
        add(`${c}|sh.value`, 1);
        add(`${c}|sh.valueMs`, ms);
      }
    }
  }
}
(globalThis as any).__u2T = timer;
(globalThis as any).__u2mark = () => {
  for (let i = stack.length - 1; i >= 0; i--)
    if (stack[i].name === 'twoTurn') {
      stack[i].mark = now();
      (stack[i] as any).ovhAtMark = ovh - stack[i].o0;
      return;
    }
};

// ------------------------------------------------------------------------------------------------ the game
async function main() {
  const dir = makeTree(root, 'u2', PATCHES);
  applyTimers(dir);
  const t = await loadTree('u2', dir);
  const { HeuristicCorpAI } = await import(/* @vite-ignore */ join(dir, 'src/ai/corpAI.ts'));
  const pricing = await import(/* @vite-ignore */ join(dir, 'src/ai/pricing.ts'));
  frameKey = () => pricing.frameKeys().pricing;
  const proto = HeuristicCorpAI.prototype;
  const orig = proto.rankMainActions;
  proto.rankMainActions = function (this: unknown, ...a: any[]) {
    return timer('rank', (...b: any[]) => orig.apply(this, b), a);
  };
  for (const { pool, d } of dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard)) {
    try {
      t.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      let step = 0;
      let mainMs = 0;
      const corp = agents.corp as any;
      const corpChoose = corp.chooseAction.bind(corp);
      corp.chooseAction = (s: any) => {
        if (!corpMain(t.core, s)) return corpChoose(s);
        D = { t: {}, r: {} };
        const t0 = now();
        const o0 = ovh;
        try {
          return corpChoose(s);
        } finally {
          const ms = now() - t0 - (ovh - o0);
          mainMs += ms;
          const dec = D;
          D = null;
          const tr: Record<string, number[]> = {};
          for (const [k, [i, sf, n]] of Object.entries(dec.t)) tr[k] = [Math.round(i * 1000) / 1000, Math.round(sf * 1000) / 1000, n];
          const rr: Record<string, number> = {};
          for (const [k, v] of Object.entries(dec.r)) rr[k] = Math.round(v * 1000) / 1000;
          out({ kind: 'dec', pool, seed: d.seed, step, T: s.turnNumber, ms: Math.round(ms * 100) / 100, t: tr, r: rr });
        }
      };
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null, mainMs: Math.round(mainMs) });
    } catch (e) {
      D = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
