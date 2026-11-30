/**
 * R-C1 CP2 O bar 3 (brief runner-rework/briefs/rc1-cp2-o-overrides.md rev 1b): per-fire continuation pairs, the Runner
 * side's form of U3-del bar 0 (scripts/stage-d/post-pick.ts's cont part, GAMES deals per record).
 *
 * Source games: the BASE tree (the commit before O, with the overrides) plays each deal, Normal v Normal. Its Runner is a
 * proxy: every call the game makes to the Runner (chooseAction, chooseOffTurn) is asked first of a shadow Runner of the
 * BRANCH tree (this checkout: the overrides deleted) on a copy, then of the base Runner, whose answer is played. Both are
 * asked the same boards in the same order, so their memories stay alike. Where the two answers differ, a pair: the
 * board, then `keep` (the base's answer) and `del` (the branch's), each continued to the game's end by the branch tree's
 * fresh Normal agents (the Corp's held line copied from the source game's Corp). The site: the base's override hooks
 * hit in that call (an entry by card code, the discard, the access order, the free-action cut, the counted slot);
 * `other` where none did (the evaluate.ts hosted term, Read-Write Share's hosts left, Mary's access worth).
 * Reading (cont-sum.mjs): per site, the Runner's points less the Corp's, del - keep, mean and SE; the deletion stands
 * unless mean + 2 SE < 0. Wins reported beside it. CAP pairs a site a deal (the first ones).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/cp2-o/cont.ts -- BASE=<sha> GAMES=10
 *   ARGS="BASE=33b7c17 DEALS=1001 GAMES=1" npx vite-node scripts/runner-rework/cp2-o/cont.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { Tree, loadTree } from '../facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '33b7c17';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/o-cont', String(shard));
const GAMES = Number(process.env.GAMES ?? 10);
const CAP = Number(process.env.CAP ?? 4);
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const RECORD = process.env.RECORD ?? 'scripts/runner-rework/cp2-speed/deals-46375938025.json';
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const key = (a: unknown) => JSON.stringify(a ?? null);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

// ---------------------------------------------------------------------------------------------------------------- trees
type Patch = { file: string; at: string; to: string };
const H = (site: string, ...args: string[]) => `(globalThis as any).__oc?.(${[`'${site}'`, ...args].join(', ')});`;
/** The base's override sites (the R-166/L-48 count's hooks at 075e846, the ones O deletes or changes). */
const BASE_PATCHES: Patch[] = [
  { file: 'ai/runner/core.ts', at: '  if (full) {', to: `  if (full) {\n    ${H('counted', "'runner'", "'rwsFull'")}` },
  { file: 'ai/runnerAI.ts', at: '    if (!spendsClick && score <= RUNNER_TERMS.freeActionCut) return -Infinity; // free actions only when clearly good', to: `    if (!spendsClick && score <= RUNNER_TERMS.freeActionCut) { if (score > 0) ${H('freeCut', "'runner'", "''")} return -Infinity; }` },
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'access_order') {", to: `  if (prompt.kind === 'access_order') {\n    ${H('accessOrder', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'discard') {", to: `  if (prompt.kind === 'discard') {\n    ${H('discard', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: '    if (own) return { ...base, choice: own };', to: `    if (own) { ${H('entry', 'side', 'prompt.source.cardCode')} return { ...base, choice: own }; }` },
];
function patch(dir: string, patches: Patch[]) {
  for (const { file, at, to } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`base tree: a patch does not match once in ${file}: ${at.slice(0, 90)}`);
    writeFileSync(path, text.replace(at, () => to));
  }
}
function makeTrees(): { base: string; branch: string } {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const base = join(root, 'base');
  const branch = join(root, 'branch');
  mkdirSync(base, { recursive: true });
  mkdirSync(branch, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${base}`);
  patch(base, BASE_PATCHES);
  cpSync('src', join(branch, 'src'), { recursive: true });
  return { base, branch };
}
let B: Tree;
let R: Tree;

// ---------------------------------------------------------------------------------------------------------------- sites
let hits: string[] = [];
let listening = false;
(globalThis as any).__oc = (site: string, side: string, code: string) => {
  if (!listening || side !== 'runner') return;
  hits.push(code ? `${site}:${code}` : site);
};

// ---------------------------------------------------------------------------------------------------------------- continuations
interface ContOut {
  winner: string | null;
  T: number;
  rs: number;
  cs: number;
  err?: string;
}
function cont(s0: any, first: any, held: unknown): ContOut {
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
  return `${a.type}${c ? ` ${B.core.cardDef(c).title}` : ''}${choice}`;
};

function playDeal(d: Deal, g: number) {
  B.clear();
  R.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const seed = d.seed + g;
  const base = B.createAgent('runner', 'normal');
  const shadow = R.createAgent('runner', 'normal');
  const corp = B.createAgent('corp', 'normal');
  const perSite: Record<string, number> = {};
  let asked = 0;
  let differ = 0;
  let pairs = 0;
  const ask = (method: 'chooseAction' | 'chooseOffTurn', s: any) => {
    asked++;
    let del: any;
    try {
      del = shadow[method](structuredClone(s));
    } catch (e) {
      del = { error: (e as Error).message.slice(0, 80) };
    }
    hits = [];
    listening = true;
    let keep: any;
    try {
      keep = base[method](s);
    } finally {
      listening = false;
    }
    if (key(keep) !== key(del) && !del?.error) {
      differ++;
      const site = hits.length ? [...new Set(hits)].sort().join('+') : 'other';
      const n = (perSite[site] = (perSite[site] ?? 0) + 1);
      if (n <= CAP && keep && del) {
        pairs++;
        const held = structuredClone(corp.memory?.heldLine ?? null);
        const ck = cont(s, keep, held);
        const cdel = cont(s, del, held);
        out({ kind: 'c', seed, deal: d.seed, g, T: s.turnNumber, site, method, keep: label(s, keep), del: label(s, del), rs0: s.runner.score, cs0: s.corp.score, ck, cdel });
      }
    }
    return keep;
  };
  const proxy = { side: 'runner', chooseAction: (s: any) => ask('chooseAction', s), chooseOffTurn: (s: any) => ask('chooseOffTurn', s) };
  const game = new B.GameRunner(B.core.createInitialGameState(B.decks.deckGameSetup(seed, cd, rd)), { corp, runner: proxy });
  let steps = 0;
  let err: string | undefined;
  try {
    for (; steps < MAX_STEPS; steps++) if (!game.step()) break;
  } catch (e) {
    err = (e as Error).message.slice(0, 120);
  }
  out({ kind: 'deal', seed, deal: d.seed, g, steps, winner: game.state.winner ?? null, T: game.state.turnNumber, asked, differ, pairs, perSite, ...(err ? { err } : {}) });
}

async function main() {
  const t0 = Date.now();
  const dirs = makeTrees();
  B = await loadTree('base', dirs.base);
  R = await loadTree('branch', dirs.branch);
  const records: Deal[] = JSON.parse(readFileSync(RECORD, 'utf8'));
  const sources = records.filter(d => !DEALS.length || DEALS.includes(String(d.seed))).flatMap(d => Array.from({ length: GAMES }, (_, g) => ({ d, g })));
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE, games: GAMES, cap: CAP });
  for (const { d, g } of mine) {
    try {
      playDeal(d, g);
    } catch (e) {
      out({ kind: 'error', seed: d.seed + g, error: (e as Error).stack?.slice(0, 500) });
    }
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `o-cont-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
