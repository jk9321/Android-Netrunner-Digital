/**
 * Lead 2 (levelup-step1/sweep/counts.md item 3): evaluate gave different values on an exactly repeated board. Which
 * input outside the board moves it? Measurement only. A patched copy of src wraps evaluate.ts evaluate; inside each root
 * decision, every call is keyed by its board (B: every field but log, signals and id, as the sweep's X) and side, and
 * its value kept. A repeat with another value is UNSAFE; each unsafe repeat is put in the first class that explains it:
 *   frame:   the pricing frame differs (frameKeys pricing + context, rootSide, the leaves, the frame flags)
 *   log/id:  same frame, but the log length or board id differs (the sweep's key left them out)
 *   none:    same frame, same log and id: an input outside both (a cache, a module variable): a bug lead
 *
 *   PAIRS=corpId:runnerId,... [GAMES=1] [SEED_BASE=1000] [MAX_STEPS=6000] npx vite-node scripts/tds/evalRepeat.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DeckList } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const env = process.env;
const PAIRS = (env.PAIRS ?? '').split(',').filter(Boolean).map(p => p.split(':'));
const GAMES = Number(env.GAMES ?? 1);
const SEED_BASE = Number(env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const SAMPLES = Number(env.SAMPLES ?? 5);
const root = resolve(env.TROOT ?? 'node_modules/.cache/tds-eval', env.TAG ?? '0');
const G = '(globalThis as any)';

function makeTree(): string {
  const dir = join(root, 'p');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(env.SRC ?? 'src', join(dir, 'src'), { recursive: true });
  const f = join(dir, 'src', 'ai/evaluate.ts');
  const text = readFileSync(f, 'utf8');
  const head = 'export function evaluate(';
  if (text.split(head).length !== 2) throw new Error('evaluate patch');
  writeFileSync(
    f,
    `import * as __pr from './pricing';\n` +
      text.replace(head, 'function __evaluate(') +
      `\nexport function evaluate(...a: any[]): any {\n  const t0 = performance.now();\n  const v = (__evaluate as any)(...a);\n  ${G}.__erW?.(a[0], a[1], v, __pr, performance.now() - t0);\n  return v;\n}\n`
  );
  return dir;
}

const replacer = (_k: string, v: any) => (v instanceof Map ? { M: [...v.entries()] } : v instanceof Set ? { S: [...v] } : typeof v === 'function' ? 'fn' : v);
const sha = (s: string) => createHash('sha1').update(s).digest('base64').slice(0, 20);
type Seen = { v: number; frame: string; log: number; id: string };
let seen = new Map<string, Seen>();
let seenF = new Map<string, number>();
let sameObj = new WeakMap<object, Set<string>>();
let stats: Record<string, number> = {};
const samples: any[] = [];
const bump = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);
function frameOf(pr: any): string {
  const c = pr.pricing();
  const k = pr.frameKeys();
  const leaves = c.leaves.map((l: any) => l.side).join(',');
  return `${k.pricing}#${k.context}#${c.rootSide}#${leaves}#${c.frozen}#${c.pricingBreaker}#${c.averaging}`;
}
function onEval(state: any, side: string, v: number, pr: any, ms: number) {
  bump('calls');
  bump('evalMs', ms);
  const h0 = performance.now();
  const board = { ...state, log: undefined, signals: undefined, id: undefined };
  const key = `${side}|${sha(JSON.stringify(board, replacer))}`;
  const frame = frameOf(pr);
  bump('hashMs', performance.now() - h0);
  // The same board in the same frame: what a cache keyed by board and frame would serve (and must serve exactly)
  const keyF = `${key}|${frame}`;
  const prevF = seenF.get(keyF);
  if (prevF === undefined) seenF.set(keyF, v);
  else {
    bump('repeatsSameFrame');
    // The same object asked again in the same frame (a WeakMap on the board would serve it with no hashing)
    const objs = sameObj.get(state);
    if (objs?.has(frame)) bump('repeatsSameObject');
    if (prevF !== v && !(Number.isNaN(prevF) && Number.isNaN(v))) bump('unsafeSameFrame');
    bump('repeatSameFrameMs', ms);
  }
  let objs0 = sameObj.get(state);
  if (!objs0) sameObj.set(state, (objs0 = new Set()));
  objs0.add(frame);
  const prev = seen.get(key);
  if (!prev) {
    seen.set(key, { v, frame, log: state.log.length, id: state.id });
    return;
  }
  bump('repeats');
  if (prev.v === v || (Number.isNaN(prev.v) && Number.isNaN(v))) return;
  bump('unsafe');
  const cls = prev.frame !== frame ? 'frame' : prev.log !== state.log.length || prev.id !== state.id ? 'log/id' : 'none';
  bump(`unsafe:${cls}`);
  if (cls === 'frame') {
    // Which frame part differs
    const a = prev.frame.split('#');
    const b = frame.split('#');
    const names = ['pricing', 'context', 'rootSide', 'leaves', 'frozen', 'breaker', 'averaging'];
    bump(`frame:${names.filter((_, i) => a[i] !== b[i]).join('+')}`);
    if (a[1] !== b[1]) {
      const ca = a[1].split('|');
      const cb = b[1].split('|');
      const cn = ['frozen', 'knownCorp', 'knownRunner', 'anchor', 'seed', 'rezzing'];
      bump(`context:${cn.filter((_, i) => ca[i] !== cb[i]).join('+')}`);
    }
  }
  if (cls === 'none' && samples.length < SAMPLES) samples.push({ side, v0: prev.v, v1: v, frame, turn: state.turnNumber });
}

type Deal = { seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
  const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
  const list: Deal[] = [];
  for (const [cid, rid] of PAIRS) {
    const ci = corps.findIndex(d => d.id === cid);
    const ri = runners.findIndex(d => d.id === rid);
    if (ci < 0 || ri < 0) throw new Error(`no deck ${cid} or ${rid}`);
    const pairing = ci * runners.length + ri + 1;
    for (let g = 0; g < GAMES; g++) list.push({ seed: SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1, c: corps[ci], r: runners[ri] });
  }
  return list;
}

async function main() {
  const dir = makeTree();
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts']) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  const [ai, po, c, decks, hv, ev, vm, iv, rl] = mods;
  (globalThis as any).__erW = onEval;
  for (const d of deals()) {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    rl.clearBreachAnswers?.();
    stats = {};
    samples.length = 0;
    let nested = 0;
    const wrap = (agent: any) => {
      for (const name of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
        const f = agent[name];
        if (typeof f !== 'function') continue;
        agent[name] = (s: any, ...rest: unknown[]) => {
          if (nested) return f.call(agent, s, ...rest);
          nested++;
          seen = new Map();
          seenF = new Map();
          sameObj = new WeakMap();
          try {
            return f.call(agent, s, ...rest);
          } finally {
            nested--;
          }
        };
      }
      return agent;
    };
    const g = new po.GameRunner(c.createInitialGameState(decks.deckGameSetup(d.seed, d.c, d.r)), { corp: wrap(ai.createAgent('corp', 'normal')), runner: wrap(ai.createAgent('runner', 'normal')) });
    let steps = 0;
    let error: string | null = null;
    try {
      while (steps < MAX_STEPS && g.step()) steps++;
    } catch (e) {
      error = (e as Error).message.slice(0, 200);
    }
    console.log(JSON.stringify({ seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: g.state.turnNumber, error, stats, samples }));
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
