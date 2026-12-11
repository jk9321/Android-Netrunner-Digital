/**
 * Level-up step 1, "After 4a: a repeat-count sweep" (plan https://claude.ai/artifact/3YKUz7bT49kghcBc9T1xM4):
 * inside ONE imagined Runner turn (runnerReply.ts replySampled: one sample = one dealt Runner turn played by the rule
 * Runner and rule Corp), how much named work is computed again on inputs that did not change. Measurement only.
 *
 * Two trees, both copies of this checkout's src (as scripts/levelup-m0/profile.ts):
 *  - `sw`: each tracked function wrapped. Inside a reply sample a call's inputs are keyed under several projections
 *    (X exact board, C without the Runner's clicks, G also without grip/stack contents, K the Corp's side only, KM K plus
 *    the Runner's credits/clicks/tags), its result fingerprinted, its time taken (hashing time removed).
 *    A call whose key was already seen in the same sample is a repeat: SAFE when its result equals the first one's,
 *    UNSAFE when not (that projection misses an input: the exactness risk of a cache keyed that way).
 *  - `plain`: unchanged; plays each deal again so the sw game is checked to be the same game (steps, winner, score, board).
 *
 *   PAIRS=corpId:runnerId,... [GAMES=1] [SEED_BASE=1000] npx vite-node scripts/levelup-sweep/counts.ts
 * Seeds are profile.ts's (STANDARD_POOL_DECKS pairing order), so a deal here is the same deal M0 played.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const env = process.env;
const PAIRS = (env.PAIRS ?? '').split(',').filter(Boolean).map(p => p.split(':'));
const GAMES = Number(env.GAMES ?? 1);
const SEED_BASE = Number(env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const CONTROL = env.CONTROL !== '0';
const root = resolve(env.TROOT ?? 'node_modules/.cache/levelup-sweep', env.TAG ?? '0');
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;
const G = '(globalThis as any)';

// ------------------------------------------------------------------------------------------------ the sw tree
const TRACKED: [string, string][] = [
  ['ai/evaluate.ts', 'evaluate'],
  ['ai/evaluate.ts', 'sideStrength'],
  ['ai/evaluate.ts', 'corpBoardValue'],
  ['ai/evaluate.ts', 'hiddenCardOdds'],
  ['ai/evaluate.ts', 'keepValue'],
  ['ai/runner/runLine.ts', 'runLine'],
  ['ai/runner/walkView.ts', 'gatherRun'],
  ['core/engine/legalActions.ts', 'getLegalActions'],
  ['core/engine/gameEngine.ts', 'isLegalAction'],
  ['ai/prompts.ts', 'simulate'],
  ['ai/prompts.ts', 'answerPrompt'],
  ['ai/corp/hold.ts', 'serverHold'],
  ['core/engine/ice.ts', 'iceStrength'],
  ['core/engine/ice.ts', 'breakerStrength'],
  ['ai/runnerReply.ts', 'replySampled'],
  ['ai/runner/inRun.ts', 'walkRunAction'],
  ['ai/corp/rez.ts', 'decideRez'],
];
const RANK_HEADER = `  rankMainActions(state: GameState, legal = getLegalActions(state, 'runner')): ScoredAction[] {`;

function patchOnce(text: string, at: string, to: string, f: string): string {
  if (text.split(at).length !== 2) throw new Error(`a patch does not match once in ${f}: ${at.slice(0, 90)}`);
  return text.replace(at, () => to);
}
function makeTree(name: string, patched: boolean): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  if (!patched) return dir;
  const rd = (f: string) => readFileSync(join(dir, 'src', f), 'utf8');
  const wr = (f: string, t: string) => writeFileSync(join(dir, 'src', f), t);
  for (const [f, name] of TRACKED) {
    const text = rd(f);
    const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
    const hits = text.match(re) ?? [];
    if (hits.length !== 1) throw new Error(`${name}: ${hits.length} definitions in ${f}`);
    const exported = hits[0].startsWith('export ');
    wr(f, `${text.replace(re, m => m.replace(` ${name}`, ` __${name}`))}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = ${G}.__swW;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`);
  }
  // The reply Runner's ranking (one per click of the imagined turn)
  const f = 'ai/runnerAI.ts';
  const inner = RANK_HEADER.replace('  rankMainActions(', '  __rankMainActions(');
  wr(f, patchOnce(rd(f), RANK_HEADER, `  rankMainActions(...a: any[]): any {\n    const w = ${G}.__swW;\n    return w ? w('rankRunner', (...b: any[]) => (this as any).__rankMainActions(...b), a) : (this as any).__rankMainActions(...a);\n  }\n${inner}`, f));
  // Each sample's start (a new imagined turn: the repeat scope)
  const g = 'ai/runnerReply.ts';
  wr(g, patchOnce(rd(g), `guessHidden(end, k, call.redeal),`, `(${G}.__swS?.(), guessHidden(end, k, call.redeal)),`, g));
  return dir;
}

// ------------------------------------------------------------------------------------------------ keys
let hashMs = 0;
const replacer = (_k: string, v: any) => {
  if (v instanceof Map) return { M: [...v.entries()] };
  if (v instanceof Set) return { S: [...v] };
  if (typeof v === 'function') return 'fn';
  if (v && typeof v === 'object' && !Array.isArray(v) && 'corp' in v && 'runner' in v && 'turnNumber' in v && _k !== '') return 'S:' + stateKey(v, 'X');
  return v;
};
const sha = (s: string) => createHash('sha1').update(s).digest('base64').slice(0, 20);
type Proj = 'X' | 'C' | 'G' | 'K' | 'KM' | 'KR';
function project(s: any, p: Proj): unknown {
  const x = { ...s, log: undefined, signals: undefined, id: undefined };
  if (p === 'X') return x;
  if (p === 'C') return { ...x, runner: { ...s.runner, clicks: undefined } };
  if (p === 'G') return { ...x, runner: { ...s.runner, clicks: undefined, grip: s.runner.grip.length, stack: s.runner.stack.length } };
  const k = { corp: s.corp, activeRun: s.activeRun, turnNumber: s.turnNumber, activePlayer: s.activePlayer, phase: s.phase, turnFlags: s.turnFlags, runsThisTurn: s.runsThisTurn, pendingPrompts: s.pendingPrompts, winner: s.winner };
  if (p === 'K') return k;
  if (p === 'KR') return { ...k, r: [s.runner.credits, s.runner.tags, s.runner.score, s.runner.rig, s.runner.scoreArea] };
  return { ...k, r: [s.runner.credits, s.runner.clicks, s.runner.tags] };
}
/** Cached per object and projection; a cheap guard recomputes it if the object was changed in place since. */
const keyCache = new WeakMap<object, Map<Proj, { guard: string; key: string }>>();
const guardOf = (s: any) => `${s.log?.length}|${s.runner.clicks}|${s.runner.credits}|${s.corp.credits}|${s.runner.grip.length}|${s.pendingPrompts?.length}|${s.activeRun?.phase ?? ''}|${s.corp.clicks}|${s.nextInstanceId}`;
function stateKey(s: any, p: Proj): string {
  let m = keyCache.get(s);
  if (!m) keyCache.set(s, (m = new Map()));
  const guard = guardOf(s);
  const hit = m.get(p);
  if (hit && hit.guard === guard) return hit.key;
  const key = sha(JSON.stringify(project(s, p), replacer));
  m.set(p, { guard, key });
  return key;
}
const J = (x: unknown) => sha(JSON.stringify(x, replacer) ?? 'u');
const isState = (v: any) => v && typeof v === 'object' && 'corp' in v && 'runner' in v && 'turnNumber' in v;
function fingerprint(r: any): string {
  if (isState(r)) return 'S:' + stateKey(r, 'X');
  return J(r);
}
const idOf = (c: any) => `${c?.instanceId}:${J(c)}`;

/** Projections asked of each tracked function: name -> args -> { projection: key }. */
const SP = (ps: Proj[], rest: (a: any[]) => string) => (a: any[]) => Object.fromEntries(ps.map(p => [p, `${stateKey(a[0], p)}|${rest(a)}`]));
const KEYS: Record<string, (a: any[]) => Record<string, string>> = {
  evaluate: SP(['X', 'C'], a => a[1]),
  sideStrength: a => (a[1] === 'corp' ? SP(['X', 'C', 'K', 'KM', 'KR'], b => `${b[1]}|${b[2] ?? b[1]}`)(a) : SP(['X', 'C'], b => `${b[1]}|${b[2] ?? b[1]}`)(a)),
  corpBoardValue: SP(['X', 'C', 'K', 'KM', 'KR'], a => a[1]),
  hiddenCardOdds: SP(['X', 'C', 'K', 'KM', 'KR'], a => a[1] ?? 'runner'),
  keepValue: SP(['X', 'C'], a => idOf(a[1])),
  runLine: SP(['X', 'C', 'G'], a => `${a[1]}|${J(a[2] ?? {})}|${J(a[3] ?? {})}`),
  gatherRun: SP(['X', 'C', 'G'], a => `${a[1]}|${J(a[2] ?? {})}`),
  getLegalActions: SP(['X', 'C'], a => a[1]),
  isLegalAction: SP(['X', 'C'], a => J(a[1])),
  simulate: SP(['X', 'C'], a => J(a[1])),
  answerPrompt: SP(['X', 'C'], a => `${a[1]}|${J(a[2] ?? null)}`),
  serverHold: SP(['X', 'C', 'G'], a => `${a[1]}|${J(a[2] ?? {})}`),
  iceStrength: SP(['X', 'C', 'K'], a => idOf(a[1])),
  breakerStrength: SP(['X', 'C', 'G'], a => idOf(a[1])),
  walkRunAction: SP(['X'], a => `${J(a[1])}|${J(a[2] ?? null)}|${J(a[3] ?? null)}`),
  decideRez: SP(['X'], a => J(a.slice(1))),
  rankRunner: SP(['X', 'C'], a => J(a[1] ?? null)),
};

// ------------------------------------------------------------------------------------------------ the counters
type PStat = { rep: number; repMs: number; unsafe: number; unsafeMs: number; repSameRank: number; repSameRankMs: number };
type FStat = { calls: number; ms: number; proj: Record<string, PStat> };
let F: Record<string, FStat> = {};
let promptRows: Record<string, { n: number; ms: number }> = {};
let replyDepth = 0;
let scope: Record<string, Record<string, Map<string, { fp: string; rank: number }>>> = {};
/** DIFF=name:proj: for that projection's unsafe repeats, which top-level and runner/corp fields differ (what the key missed). */
const DIFF = env.DIFF ?? '';
const diffs: Record<string, number> = {};
function noteDiff(a: any, b: any) {
  const seen = new Set<string>();
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'log' || k === 'signals') continue;
    if ((k === 'runner' || k === 'corp') && a[k] && b[k]) {
      for (const j of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (JSON.stringify(a[k][j], replacer) !== JSON.stringify(b[k][j], replacer)) seen.add(`${k}.${j}`);
    } else if (JSON.stringify(a[k], replacer) !== JSON.stringify(b[k], replacer)) seen.add(k);
  }
  const key = [...seen].sort().join(',') || '(none: same board)';
  diffs[key] = (diffs[key] ?? 0) + 1;
}
const depth: Record<string, number> = {};
let rankSeq = 0;
const rankStack: number[] = [];
let samples = 0;
let replyMs = 0;
let T: any;

const lastAnswer = new Map<string, { ans: string }>();
let agree: Record<string, { asked: number; same: number; sameMs: number; ms: number }> = {};
function startSample() {
  if (!replyDepth) return;
  samples++;
  scope = {};
  lastAnswer.clear();
}

function wrapped(name: string, f: (...a: any[]) => any, a: any[]) {
  if (name === 'replySampled') {
    const h0 = hashMs;
    const t0 = now();
    replyDepth++;
    try {
      return f(...a);
    } finally {
      replyDepth--;
      if (!replyDepth) replyMs += now() - t0 - (hashMs - h0);
    }
  }
  if (!replyDepth) return f(...a);
  const keyer = KEYS[name];
  const outer = !depth[name];
  let keys: Record<string, string> | null = null;
  let meta = '';
  if (outer) {
    const k0 = now();
    try {
      keys = keyer(a);
    } catch {
      keys = null;
    }
    if (name === 'answerPrompt') {
      const p = T.core.activePrompt(a[0]);
      const code = p?.source?.cardCode ?? '';
      let card = code;
      try {
        card = code ? T.core.getCardDefinition(code).title : '';
      } catch {
        // unknown code: keep it
      }
      meta = `${a[1]}|${p?.kind ?? '-'}|${card}|${rankStack.length ? 'inRanking' : 'real'}|${Math.min(p?.options?.length ?? p?.cards?.length ?? 0, 9)}`;
    }
    hashMs += now() - k0;
  }
  const rank = name === 'rankRunner' ? ++rankSeq : 0;
  if (rank) rankStack.push(rank);
  depth[name] = (depth[name] ?? 0) + 1;
  const h0 = hashMs;
  const t0 = now();
  let r: any;
  try {
    r = f(...a);
    return r;
  } finally {
    const ms = now() - t0 - (hashMs - h0);
    depth[name]--;
    if (rank) rankStack.pop();
    if (outer) {
      const k1 = now();
      const st = (F[name] ??= { calls: 0, ms: 0, proj: {} });
      st.calls++;
      st.ms += ms;
      if (meta) {
        const row = (promptRows[meta] ??= { n: 0, ms: 0 });
        row.n++;
        row.ms += ms;
        // Reuse check: the same card's prompt answered earlier in this imagined turn (same side, same place): would the
        // earlier answer have been this one? (the agreement of a "reuse the last answer" shortcut, not exact)
        const fam = meta.split('|').slice(0, 4).join('|');
        const ans = J(r);
        const prev = lastAnswer.get(fam);
        if (prev) {
          const ag = (agree[fam] ??= { asked: 0, same: 0, sameMs: 0, ms: 0 });
          ag.asked++;
          ag.ms += ms;
          if (prev.ans === ans) {
            ag.same++;
            ag.sameMs += ms;
          }
        }
        lastAnswer.set(fam, { ans });
      }
      if (keys) {
        const fp = fingerprint(r);
        const cur = rankStack[rankStack.length - 1] ?? 0;
        for (const [p, key] of Object.entries(keys)) {
          const m = ((scope[name] ??= {})[p] ??= new Map());
          const ps = (st.proj[p] ??= { rep: 0, repMs: 0, unsafe: 0, unsafeMs: 0, repSameRank: 0, repSameRankMs: 0 });
          const seen = m.get(key);
          if (!seen) {
            m.set(key, { fp, rank: cur, ...(DIFF === `${name}:${p}` ? { s: a[0] } : {}) });
            continue;
          }
          if (seen.fp !== fp) {
            if ((seen as any).s) noteDiff((seen as any).s, a[0]);
            ps.unsafe++;
            ps.unsafeMs += ms;
            continue;
          }
          ps.rep++;
          ps.repMs += ms;
          if (cur && seen.rank === cur) {
            ps.repSameRank++;
            ps.repSameRankMs += ms;
          }
        }
      }
      hashMs += now() - k1;
    }
  }
}

// ------------------------------------------------------------------------------------------------ the deals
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

async function load(dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts'];
  const mods: any[] = [];
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine] = mods;
  return {
    ai, po, core, decks,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear();
      runLine.clearBreachAnswers?.();
    },
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

function playDeal(t: Loaded, d: Deal, measure: boolean) {
  t.clear();
  if (measure) {
    F = {};
    promptRows = {};
    agree = {};
    samples = 0;
    replyMs = 0;
    rankSeq = 0;
  }
  const dec: Record<string, { n: number; ms: number }> = {};
  let nested = 0;
  const wrap = (agent: any, side: string) => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        nested++;
        const h0 = hashMs;
        const t0 = now();
        try {
          return f.call(agent, s, ...rest);
        } finally {
          nested--;
          const row = (dec[side] ??= { n: 0, ms: 0 });
          row.n++;
          row.ms += now() - t0 - (hashMs - h0);
        }
      };
    }
    return agent;
  };
  const agents = { corp: wrap(t.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let steps = 0;
  let error: string | null = null;
  const h0 = hashMs;
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const s = g.state;
  const board = sha(JSON.stringify({ ...s, log: undefined, signals: undefined, id: undefined }));
  const base = { seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], board, error, wall: r1(now() - t0 - (hashMs - h0)), hashMs: r1(hashMs - h0), dec };
  if (!measure) return { arm: 'plain', ...base };
  const round = Object.fromEntries(Object.entries(F).map(([n, v]) => [n, { calls: v.calls, ms: r1(v.ms), proj: Object.fromEntries(Object.entries(v.proj).map(([p, x]) => [p, { ...x, repMs: r1(x.repMs), unsafeMs: r1(x.unsafeMs), repSameRankMs: r1(x.repSameRankMs) }])) }]));
  return { arm: 'sw', ...base, replyMs: r1(replyMs), samples, ranks: rankSeq, F: round, ...(DIFF ? { diffs } : {}), agree, prompts: Object.fromEntries(Object.entries(promptRows).map(([k, v]) => [k, { n: v.n, ms: r1(v.ms) }])) };
}

async function main() {
  const swDir = makeTree('sw', true);
  const plainDir = CONTROL ? makeTree('plain', false) : '';
  (globalThis as any).__swW = wrapped;
  (globalThis as any).__swS = startSample;
  const t = await load(swDir);
  T = t;
  const P = CONTROL ? await load(plainDir) : null;
  for (const d of deals()) {
    try {
      const rec = playDeal(t, d, true);
      out({ kind: 'deal', ...rec });
      if (P) {
        const c = playDeal(P, d, false);
        out({ kind: 'deal', ...c, same: c.steps === rec.steps && c.board === rec.board && c.winner === rec.winner });
      }
    } catch (e) {
      out({ kind: 'error', seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done' });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
