/**
 * Top-Down Solutions speed lead: where the Corp's decision time goes, by prompt card, on Standard pool deals.
 * Measurement only. A patched copy of src wraps prompts.ts answerPrompt; each answer's inclusive time is added to its
 * card:step row (only the outermost call of that card, so nested chain answers count once), split by context: 'root'
 * (a real decision's answer, not frozen) or 'look' (frozen look-ahead), and the decision's side.
 *
 * EXP=resolved also times each followed step of corp/candidates.ts resolved (does its answer move what the order reads).
 *   POOL=std [SHARD=k/n] (every pairing, one deal) or PAIRS=corpId:runnerId,... [GAMES=1] [SEED_BASE=1000] [MAX_STEPS=6000] npx vite-node scripts/tds/profile.ts
 * Seeds follow scripts/levelup-sweep/counts.ts (STANDARD_POOL_DECKS pairing order).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DeckList } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { readArgs } from '../untangle/trees';

readArgs();

const env = process.env;
const PAIRS = (env.PAIRS ?? '').split(',').filter(Boolean).map(p => p.split(':'));
const GAMES = Number(env.GAMES ?? 1);
const SEED_BASE = Number(env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const SRC = env.SRC ?? 'src';
const root = resolve(env.TROOT ?? 'node_modules/.cache/tds', env.TAG ?? (env.SHARD ?? '0').replace('/', '-'));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;
const G = '(globalThis as any)';

function makeTree(): string {
  const dir = join(root, 'p');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(SRC, join(dir, 'src'), { recursive: true });
  const f = join(dir, 'src', 'ai/prompts.ts');
  const text = readFileSync(f, 'utf8');
  const at = 'export function answerPrompt(';
  if (text.split(at).length !== 2) throw new Error('answerPrompt patch');
  writeFileSync(
    f,
    text.replace(at, 'function __answerPrompt(') +
      `\nexport function answerPrompt(...a: any[]): any {\n  const w = ${G}.__tdW;\n  return w ? w(a[0], () => pricing(), () => (__answerPrompt as any)(...a)) : (__answerPrompt as any)(...a);\n}\n`
  );
  // Counted functions: calls and inclusive time while a Top-Down answer is open (by context), for the breakdown
  for (const [file, name] of COUNTED) {
    const g = join(dir, 'src', file);
    const t = readFileSync(g, 'utf8');
    const head = `export function ${name}(`;
    if (t.split(head).length !== 2) throw new Error(`${name} patch`);
    writeFileSync(g, t.replace(head, `function __${name}(`) + `\nexport function ${name}(...a: any[]): any {\n  const w = ${G}.__tdC;\n  return w ? w('${name}', () => (__${name} as any)(...a)) : (__${name} as any)(...a);\n}\n`);
  }
  if (env.EXP === 'resolved') {
    // Each followed step of candidates.ts resolved: does the step's answer change what the ordering reads (evaluate,
    // credits, clicks)? Time of the step's answer.
    const g = join(dir, 'src', 'ai/corp/candidates.ts');
    const t = readFileSync(g, 'utf8');
    const at = `    const next = simulate(after, answerPrompt(after, 'corp'));
    if (!next) break;
    after = next;`;
    if (t.split(at).length !== 2) throw new Error('resolved patch');
    writeFileSync(g, t.replace(at, `    const __p = activePrompt(after)!;
    const __t0 = performance.now();
    const next = simulate(after, answerPrompt(after, 'corp'));
    const __ms = performance.now() - __t0;
    ${G}.__tdR?.(i, __p, after, next, __ms, evaluate);
    if (!next) break;
    after = next;`));
  }
  return dir;
}
let res: Record<string, { n: number; ms: number; same: number; sameMs: number; maxd: number }> = {};
function resolvedStep(i: number, p: any, before: any, next: any, ms: number, evaluate: any) {
  const k = `${i}|${'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : p.kind}`;
  const r = (res[k] ??= { n: 0, ms: 0, same: 0, sameMs: 0, maxd: 0 });
  r.n++;
  r.ms += ms;
  if (!next) return;
  const d = Math.abs(evaluate(next, 'corp') - evaluate(before, 'corp'));
  if (d === 0 && next.corp.credits === before.corp.credits && next.corp.clicks === before.corp.clicks) {
    r.same++;
    r.sameMs += ms;
  }
  r.maxd = Math.max(r.maxd, d);
}
const COUNTED: [string, string][] = [
  ['ai/evaluate.ts', 'evaluate'],
  ['ai/prompts.ts', 'scoreOutcome'],
  ['ai/prompts.ts', 'simulate'],
  ['ai/prompts.ts', 'scoreAnswer'],
];
let counts: Record<string, Row> = {};
const open: Record<string, number> = {};
function counted(name: string, fn: () => any) {
  const tds = stack.find(c => c === WATCH);
  if (!tds || open[name]) return fn();
  open[name] = 1;
  const t0 = now();
  try {
    return fn();
  } finally {
    open[name] = 0;
    const k = `${name}|${stack.join('>')}`;
    const r = (counts[k] ??= { n: 0, ms: 0 });
    r.n++;
    r.ms += now() - t0;
  }
}
const WATCH = env.WATCH ?? '35044';

type Row = { n: number; ms: number };
let rows: Record<string, Row> = {};
const stack: string[] = [];
let decSide = '-';
let core: any;
function hook(state: any, pricing: () => any, fn: () => any) {
  const p = core.activePrompt(state);
  const code = p && 'source' in p ? `${p.source.cardCode}` : (p?.kind ?? '-');
  const key = p && 'source' in p ? `${code}:${p.source.step ?? ''}${p.source.data?.left !== undefined ? `:L${p.source.data.left}` : ''}${new Error().stack!.includes('resolved') ? ':cand' : ''}` : code;
  const first = !stack.includes(code);
  stack.push(code);
  const t0 = now();
  try {
    return fn();
  } finally {
    stack.pop();
    if (first) {
      const pr = pricing();
      if (p?.kind === 'effect_cards' && code === WATCH) {
        // Distinct cards among the pick's candidates (same code, same known-to-Runner mark)
        const ids: string[] = p.candidateIds;
        const codes = new Set(ids.map((id: string) => { const c = core.findCardAnywhere(state, id); return c ? `${c.cardCode}:${state.corp.knownToRunner?.includes?.(id) ?? ''}` : id; }));
        const d = (rows[`distinct|${pr.frozen ? 'look' : 'root'}|${ids.length}->${codes.size}`] ??= { n: 0, ms: 0 });
        d.n++;
        d.ms += now() - t0;
      }
      const k = `${decSide}|${pr.frozen ? 'look' : 'root'}|${key}|n${p && 'options' in p ? p.options.length : p && 'candidateIds' in p ? p.candidateIds.length : 0}`;
      const r = (rows[k] ??= { n: 0, ms: 0 });
      r.n++;
      r.ms += now() - t0;
    }
  }
}

type Deal = { seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
  const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
  const list: Deal[] = [];
  // POOL=std (ai-script, SHARD=k/n): every pairing, one deal each, this shard's share
  if (env.POOL === 'std') {
    const [k, n] = (env.SHARD ?? '0/1').split('/').map(Number);
    corps.forEach((c, ci) => runners.forEach((r, ri) => list.push({ seed: SEED_BASE + (ci * runners.length + ri) * 10 + 1, c, r })));
    return list.filter((_, i) => i % n === k);
  }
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
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: concurrent imports leave vite-node with an empty event loop
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts']) mods.push(await m(p));
  const [ai, po, c, decks, hv, ev, vm, iv, rl] = mods;
  core = c;
  (globalThis as any).__tdW = hook;
  (globalThis as any).__tdC = counted;
  (globalThis as any).__tdR = resolvedStep;
  for (const d of deals()) {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    rl.clearBreachAnswers?.();
    rows = {};
    counts = {};
    res = {};
    const dec: Record<string, Row> = {};
    let nested = 0;
    const wrap = (agent: any, side: string) => {
      for (const name of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
        const f = agent[name];
        if (typeof f !== 'function') continue;
        agent[name] = (s: any, ...rest: unknown[]) => {
          if (nested) return f.call(agent, s, ...rest);
          nested++;
          decSide = side;
          const p = c.activePrompt(s);
          const key = `${side}|${p && 'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : (p?.kind ?? 'main')}`;
          const t0 = now();
          try {
            return f.call(agent, s, ...rest);
          } finally {
            nested--;
            decSide = '-';
            const ms = now() - t0;
            for (const k of [side, key]) {
              const r = (dec[k] ??= { n: 0, ms: 0 });
              r.n++;
              r.ms += ms;
            }
          }
        };
      }
      return agent;
    };
    const agents = { corp: wrap(ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(ai.createAgent('runner', 'normal'), 'runner') };
    const g = new po.GameRunner(c.createInitialGameState(decks.deckGameSetup(d.seed, d.c, d.r)), agents);
    let steps = 0;
    let error: string | null = null;
    const t0 = now();
    try {
      while (steps < MAX_STEPS && g.step()) steps++;
    } catch (e) {
      error = (e as Error).message.slice(0, 200);
    }
    const s = g.state;
    const fix = (o: Record<string, Row>) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => [k, { n: v.n, ms: r1(v.ms) }]));
    console.log(JSON.stringify({ seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], error, wall: r1(now() - t0), dec: fix(dec), prompts: fix(rows), counts: fix(counts), resolved: Object.fromEntries(Object.entries(res).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => [k, { ...v, ms: r1(v.ms), sameMs: r1(v.sameMs) }])) }));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
