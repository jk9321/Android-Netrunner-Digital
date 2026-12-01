/**
 * R-C2 Part 3 bar 2 (brief runner-rework/briefs/rc2-part3-terms.md rev 1, step 0 a, S4): per-fire continuation pairs for the
 * family arms, the port of R-C1 CP2 O's scripts/runner-rework/cp2-o/cont.ts (retired: its base patches named O's override
 * sites, which O deleted, so it failed on every later beta).
 *
 * Source games: the BASE tree (BASE, a commit, or this checkout's src when unset) with the term hooks of
 * scripts/runner-rework/rc2/trees.ts (required on the base, S5) plays each deal, Normal v Normal. Its Runner is a proxy:
 * every call the game makes to the Runner (chooseAction, chooseOffTurn) is asked first of one shadow Runner per arm on a
 * copy, then of the base Runner, whose answer is played. An arm is ARMS=<names> (trees.ts ARMS, each patched onto the base's
 * own src: the family's every copy off, S6) or BRANCH=<commit|.> (a built deletion, its term hooks optional). The shadows
 * are asked the same boards in the same order, so their memories stay alike. F3's arm (sourdough) changes only A5's and
 * A15's prompt answers, so its shadow is asked only at those prompts, a fresh Runner with the base's memory (exact there).
 *
 * Where an arm's answer differs from the base's, a pair: the board, then `keep` (the base's answer) and `del` (the arm's),
 * each continued to the game's end by the ARM's tree with fresh Normal agents (the Corp's held line copied from the source
 * game's Corp). The site (S4: noise pairs read as `other`): the arm's families whose term fired in the base Runner's own
 * ranking or prompt answer in that call (not its planner's playouts; `deep` lists those too), else `other`.
 * Reading (cont-sum.mjs): per arm and site, the Runner's points less the Corp's at the game's end, del - keep, mean and SE;
 * a loss is mean + 2 SE < 0. A continuation pair reads one decision: a behaviour that persists across turns (saving up, a
 * dig) is understated by it. CAP pairs an arm and site a deal (the first ones).
 *
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rc2/cont.ts -- ARMS=bigHand,nudge,sourdough GAMES=10
 *   ARGS="ARMS=bigHand DEALS=1001 GAMES=1" npx vite-node scripts/runner-rework/rc2/cont.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { ARMS, type Family, HOOKS, type Tree, familyOf, loadTree, makeTree } from './trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '.';
const BRANCH = process.env.BRANCH ?? '';
const ARM_NAMES = (process.env.ARMS ?? '').split(',').filter(Boolean);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = process.env.TROOT ?? join(tmpdir(), `rc2-cont-${shard}-${process.pid}`);
const GAMES = Number(process.env.GAMES ?? 10);
const GAME_FROM = Number(process.env.GAME_FROM ?? 0);
const CAP = Number(process.env.CAP ?? 4);
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const POOL = process.env.POOL ?? 'batch';
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const key = (a: unknown) => JSON.stringify(a ?? null);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
/** Each arm's families (trees.ts ARMS names; a built branch reads every family it may have deleted). */
const ARM_FAMILIES: Record<string, Family[]> = {
  bigHand: ['bigHand'],
  nudge: ['nudge'],
  sourdough: ['sourdough'],
  saving: ['saving'],
  tag: ['tag'],
  dig: ['dig'],
  f1f3: ['bigHand', 'nudge', 'sourdough'],
  branch: (process.env.BRANCH_FAMILIES ?? 'bigHand,nudge,sourdough,saving,tag,dig').split(',') as Family[],
};
/** Arms asked only at A5's and A15's prompts (their patches touch nothing else). */
const PROMPT_ONLY = new Set(['sourdough']);
const SOURDOUGH: Record<string, string> = { '36022': 'host', '36020': 'trash' };

// ---------------------------------------------------------------------------------------------------------------- trees
/** A commit's src (git archive), or this checkout's for '.'. */
function srcOf(ref: string, name: string): string {
  if (ref === '.') return 'src';
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${ref}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${ref}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const dir = join(root, `src-${name}`);
  mkdirSync(dir, { recursive: true });
  execSync(`git archive ${ref} src | tar -x -C ${dir}`);
  return join(dir, 'src');
}
let B: Tree;
const T: Record<string, Tree> = {};

// ---------------------------------------------------------------------------------------------------------------- sites
/** The base Runner being asked (its own ranking's fires are `top`; its planner's rollouts are other instances: `deep`). */
let baseAgent: any = null;
let promptCall = false;
let listening = false;
const top = new Set<string>();
const deep = new Set<string>();
const G = globalThis as any;
G.__rc2t = (action: any, term: string, value: number, view?: any, agent?: any) => {
  if (!listening || !value) return;
  const names = term === 'nudge' ? nudgeFeatures(action, view) : [term];
  for (const n of names) {
    const f = familyOf(n);
    if (!f) continue;
    deep.add(f);
    if (agent ? agent === baseAgent : promptCall) top.add(f);
  }
};
/** Which nudge features fired on the row (part0.ts's reading). */
function nudgeFeatures(action: any, view: any): string[] {
  try {
    const r = B.m['ai/synergy.ts'].nudge(view, 'runner', action, true).reasons as string[];
    return r.map(x => /\(([a-zA-Z]+)\)/.exec(x)?.[1]).filter(Boolean).map(f => `nudge.${f}`);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------------------------- continuations
interface ContOut {
  winner: string | null;
  T: number;
  rs: number;
  cs: number;
  err?: string;
}
function cont(R: Tree, s0: any, first: any, held: unknown): ContOut {
  R.clear();
  let s: any;
  try {
    if (!R.core.isLegalAction(s0, first)) return { winner: null, T: 0, rs: 0, cs: 0, err: 'not legal' };
    s = R.core.executeAction(structuredClone(s0), first);
  } catch (e) {
    return { winner: null, T: 0, rs: 0, cs: 0, err: (e as Error).message.slice(0, 100) };
  }
  const corp = R.createAgent('corp', 'normal');
  if (corp.memory) corp.memory.heldLine = structuredClone(held ?? null);
  const g = new R.GameRunner(s, { corp, runner: R.createAgent('runner', 'normal') });
  try {
    for (let n = 0; n < MAX_STEPS; n++) if (!g.step()) break;
  } catch (e) {
    return { winner: g.state.winner ?? null, T: g.state.turnNumber, rs: g.state.runner.score, cs: g.state.corp.score, err: (e as Error).message.slice(0, 100) };
  }
  return { winner: g.state.winner ?? null, T: g.state.turnNumber, rs: g.state.runner.score, cs: g.state.corp.score };
}

// ---------------------------------------------------------------------------------------------------------------- source games
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const label = (s: any, a: any) => {
  if (!a) return 'none';
  const id = a.cardInstanceId;
  const c = id ? B.core.findCardAnywhere(s, id) : null;
  const choice = a.choice ? ` ${JSON.stringify(a.choice).slice(0, 80)}` : '';
  return `${a.type}${c ? ` ${B.core.cardDef(c).title}` : ''}${a.targetServerId ? ` ${a.targetServerId}` : ''}${choice}`;
};
const isSourdough = (s: any) => {
  const p = B.core.activePrompt(s);
  return !!p && p.side === 'runner' && p.kind === 'effect_cards' && SOURDOUGH[p.source?.cardCode] === p.source?.step;
};

function playDeal(d: Deal, g: number) {
  B.clear();
  for (const t of Object.values(T)) t.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const seed = d.seed + g;
  const base = B.createAgent('runner', 'normal');
  const shadows: Record<string, any> = {};
  for (const name of Object.keys(T)) if (!PROMPT_ONLY.has(name)) shadows[name] = T[name].createAgent('runner', 'normal');
  const corp = B.createAgent('corp', 'normal');
  const perSite: Record<string, number> = {};
  let asked = 0;
  const differ: Record<string, number> = {};
  const pairs: Record<string, number> = {};
  const ask = (method: 'chooseAction' | 'chooseOffTurn', s: any) => {
    asked++;
    const dels: Record<string, any> = {};
    for (const name of Object.keys(T)) {
      let shadow = shadows[name];
      if (PROMPT_ONLY.has(name)) {
        if (method !== 'chooseAction' || !isSourdough(s)) continue;
        shadow = T[name].createAgent('runner', 'normal');
        for (const [k, v] of base.knownCards()) shadow.knownCards().set(k, v);
      }
      try {
        dels[name] = shadow[method](structuredClone(s));
      } catch (e) {
        dels[name] = { error: (e as Error).message.slice(0, 80) };
      }
    }
    top.clear();
    deep.clear();
    baseAgent = base;
    promptCall = method === 'chooseAction' && !!B.core.activePrompt(s) && B.core.activePrompt(s).side === 'runner';
    listening = true;
    let keep: any;
    try {
      keep = base[method](s);
    } finally {
      listening = false;
    }
    const fired = [...top];
    const firedDeep = [...deep];
    for (const [name, del] of Object.entries(dels)) {
      if (key(keep) === key(del) || del?.error) continue;
      differ[name] = (differ[name] ?? 0) + 1;
      const fams = ARM_FAMILIES[name] ?? [];
      const hit = fams.filter(f => fired.includes(f));
      const site = `${name}:${hit.length ? hit.join('+') : 'other'}`;
      const n = (perSite[site] = (perSite[site] ?? 0) + 1);
      if (n <= CAP && keep && del) {
        pairs[name] = (pairs[name] ?? 0) + 1;
        const held = structuredClone(corp.memory?.heldLine ?? null);
        const ck = cont(T[name], s, keep, held);
        const cdel = cont(T[name], s, del, held);
        out({ kind: 'c', pool: POOL, seed, deal: d.seed, g, T: s.turnNumber, arm: name, site, fired, deep: firedDeep, method, keep: label(s, keep), del: label(s, del), rs0: s.runner.score, cs0: s.corp.score, ck, cdel });
      }
    }
    return keep;
  };
  const proxy = { side: 'runner', chooseAction: (s: any) => ask('chooseAction', s), chooseOffTurn: (s: any) => ask('chooseOffTurn', s) };
  const game = new B.GameRunner(B.core.createInitialGameState(B.m['data/decks.ts'].deckGameSetup(seed, cd, rd)), { corp, runner: proxy });
  let steps = 0;
  let err: string | undefined;
  try {
    for (; steps < MAX_STEPS; steps++) if (!game.step()) break;
  } catch (e) {
    err = (e as Error).message.slice(0, 120);
  }
  out({ kind: 'deal', pool: POOL, seed, deal: d.seed, g, steps, winner: game.state.winner ?? null, T: game.state.turnNumber, asked, differ, pairs, perSite, ...(err ? { err } : {}) });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const baseSrc = srcOf(BASE, 'base');
  B = await loadTree('base', makeTree(root, 'base', HOOKS, baseSrc, 'base'));
  for (const name of ARM_NAMES) {
    if (!ARMS[name]) throw new Error(`unknown arm ${name}`);
    T[name] = await loadTree(name, makeTree(root, name, [...HOOKS, ...ARMS[name]], baseSrc, 'base'));
  }
  if (BRANCH) T.branch = await loadTree('branch', makeTree(root, 'branch', HOOKS, srcOf(BRANCH, 'branch'), 'branch'));
  if (!Object.keys(T).length) throw new Error('no arm: give ARMS=<names> or BRANCH=<commit|.>');
  const records: Deal[] = JSON.parse(readFileSync(RECORDS[POOL], 'utf8'));
  const sources = records.filter(d => !DEALS.length || DEALS.includes(String(d.seed))).flatMap(d => Array.from({ length: GAMES }, (_, k) => ({ d, g: GAME_FROM + k })));
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE, arms: Object.keys(T), branch: BRANCH || null, pool: POOL, games: GAMES, gameFrom: GAME_FROM, cap: CAP });
  for (const { d, g } of mine) {
    const t1 = Date.now();
    try {
      playDeal(d, g);
    } catch (e) {
      out({ kind: 'error', seed: d.seed + g, error: (e as Error).stack?.slice(0, 500) });
    }
    out({ kind: 'time', seed: d.seed + g, s: Math.round((Date.now() - t1) / 1000) });
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2-cont-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
