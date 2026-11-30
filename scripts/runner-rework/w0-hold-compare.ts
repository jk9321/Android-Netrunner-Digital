/**
 * R-C1 W0 bar 2a (brief netrunner-ai/runner-rework/briefs/rc1-w0-one-traversal.md rev 1; red team 4): the Corp's answers
 * whole. Every distinct `serverHold` call the AI makes on the g1 and NRDB g1 deals (b4/lockstep.ts's pools) is asked of
 * BASE's hold.ts too, in the same process and the same module graph, and the two `Hold`s are compared whole (holds, rez,
 * rezCost, need, budget, margin, entries, and any other field), Infinity and -0 told apart.
 *
 * One tree: this checkout's src copied, with BASE's `src/ai/corp/hold.ts` beside it as `src/ai/corp/holdBase.ts` (its
 * imports resolve to the tree's own modules, so both answer under the same pricing frame, memo and decision anchor), and
 * the tree's `serverHold` wrapped by name (the hook method of rc1-timing.ts (deleted by W1; at ai-runner-w1 9b13032): every caller, hold.ts's own included, goes
 * through the wrapper). A call is distinct by the board without its log, the server and the options (hold-baseline.ts's
 * key). BASE's answer is asked inside the branch's call frame, after the branch's own answer.
 *
 * R-C1 W0b bars 1 and 2 (brief netrunner-ai/runner-rework/briefs/rc1-w0b-walk-misreads.md rev 1): keep's run sequence
 * too. The tree's `reachQuestion` and `reachSets` are wrapped the same way: each set keep asks of a branch question is
 * asked of BASE's `reachSets(reachQuestion(...))` on the same board, servers and start (its question gathered once per
 * branch question). Each differing answer is named by class from its board (`classOf`): class 1, a rig bypass card
 * (bypassModes) or a first-ice use of the run under way (runFirstIceUses: S-Dobrado's run, Alarm Clock's); class 2, a
 * rezzed root card with an approach toll on a server asked (HoldFacts.approach); anything else is `other` (a bug to read).
 * Before the deals, the sibling load is checked: every value BASE's hold.ts imports from the tree's modules is there.
 * ORACLE=1: each differing answer (at most ORACLE_MAX per deal of each class and direction, the rest counted; every changed answer is tallied by class in `classes`) is judged by the engine oracle
 * (scripts/stage-d/hold-oracle.ts, hold-baseline's judgeBoth order: the branch's set, the base's, then the other
 * affordable sets, retries on for 'runnerTurn'; a sequence asks every order of the set, nothing rezzed): each side is
 * labelled agree / false holds / false does not hold / unknown, and the change `toward`, `away` or `same`. Its
 * direction: `fall` where the branch reads the Runner's way in as easier (holds to not, need lower, a set reached),
 * `rise` the other way. 'restOfTurn' has no oracle form: unknown.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w0-hold-compare.ts -- BASE=<40-char sha> POOL=batch,nrdb
 *   ARGS="BASE=<sha> POOL=batch DEALS=1001 MAX_STEPS=300 ORACLE=1" npx vite-node scripts/runner-rework/w0-hold-compare.ts
 * One line per deal ({pool, seed, calls, distinct, diffs, first, reach, judged, covered: distinct calls per class}), errors as {kind: 'error'}; summed by
 * scripts/runner-rework/w0-hold-compare-sum.mjs. The script goes when W1's bar carries it (W1 re-runs bars 2a and 2b).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type GameState, cardDef, rezCostOf } from '../../src/core';
import { oracle } from '../stage-d/hold-oracle';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from './facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<40-character sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w0-hold-compare', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
/** At most this many differing calls written out per deal (all are counted). */
const SHOW = Number(process.env.SHOW ?? 3);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const ORACLE = process.env.ORACLE === '1';
/**
 * ASK=1 (R-C1 W1 bar 2a-ask, S9): the Runner's question (src/ai/runner/runLine.ts) asked and discarded at every Runner run
 * decision (each outermost runScore call: the same state object and options, before the Corp's next serverHold), so a
 * memo the Runner's gathering shares with the Corp's (walkPlans on valueModel's memo) shows as a difference here.
 */
const ASK = process.env.ASK === '1';
const ORACLE_MAX = Number(process.env.ORACLE_MAX ?? 20);
const CAP = Number(process.env.CAP ?? 40_000);
const QCAP = Number(process.env.QCAP ?? 200_000);
const MAX_SETS = Number(process.env.MAX_SETS ?? 16);
/**
 * CLASSES=w2 (R-C1 W2 commit 1, bar 2): the commit's named classes are added to each changed answer's: `r141` Attini
 * (holdFacts.resolvingNoSpend) rezzed or unrezzed anywhere on the board at its threat or more (a borrow lends its
 * subroutines across servers); `r138` a Mycoweb-type borrow on the board (the lender views read from the facts). R-139 and
 * R-142 change nothing the Corp reads (the collector keeps serverTolls' rule; the Corp's chance ignores the grip).
 * `mayfly` (bar 2's end re-run, the Corp side's ruling 22:08Z): a run under way whose run-end trash list holds a rig
 * card (Mayfly used this run), read by the walk's first state from 41c2a25.
 */
const CLASSES = process.env.CLASSES ?? '';

/**
 * WALK=1 (R-C1 CP2 V8, brief rc1-cp2-v8-known-ice.md rev 0a, "the Corp's reading play identical"): BASE's
 * src/ai/walk/traversal.ts goes beside the tree's too (walk/traversalBase.ts), and BASE's hold.ts reads it, so a branch
 * that changes the shared traversal is compared on the Corp's whole answer: BASE's hold.ts on BASE's traversal against
 * the tree's hold.ts on the tree's traversal, on the tree's own games.
 */
const WALK = process.env.WALK === '1';

function baseFile(path = 'src/ai/corp/hold.ts'): string {
  for (let tries = 0; ; tries++) {
    try {
      return execSync(`git show ${BASE}:${path}`, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
      // On CI the checkout is shallow and four processes share it: fetch, retried
      if (tries >= 8) throw e;
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function makeTree(): string {
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, 'tree');
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  // SELFTEST=1: BASE's last breach is worth 1, not 0, so the comparison must report differences (it sees one when there is one)
  const at0 = '    if (j + 1 >= this.targets.length) return 0;';
  let held = process.env.SELFTEST === '1' ? baseFile().replace(at0, () => at0.replace('return 0', 'return 1')) : baseFile();
  if (WALK) {
    // SELFTEST=walk: BASE's S-path rez costs 1 more, so the comparison must report differences
    const s0 = '      const paid = ws.corp - ice.rezCost;';
    const walk = baseFile('src/ai/walk/traversal.ts');
    if (process.env.SELFTEST === 'walk' && walk.split(s0).length !== 2) throw new Error('SELFTEST=walk: the S path does not match once');
    writeFileSync(join(dir, 'src/ai/walk/traversalBase.ts'), process.env.SELFTEST === 'walk' ? walk.replace(s0, () => s0.replace('rezCost;', 'rezCost - 1;')) : walk);
    const from = /from '\.\.\/walk\/traversal';/g;
    if ((held.match(from) ?? []).length < 1) throw new Error("WALK=1: BASE's hold.ts does not import ../walk/traversal");
    held = held.replace(from, "from '../walk/traversalBase';");
  }
  writeFileSync(join(dir, 'src/ai/corp/holdBase.ts'), held);
  const f = join(dir, 'src/ai/corp/hold.ts');
  let text = readFileSync(f, 'utf8');
  const hooks: [at: string, to: string][] = [
    ['export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {', 'function __serverHold(state: GameState, server: string, opts: HoldOptions): Hold {'],
    ['export function reachQuestion(state: GameState, servers: string[], from: TurnFrom = nextTurn(state)): ReachQuestion {', 'function __reachQuestion(state: GameState, servers: string[], from: TurnFrom = nextTurn(state)): ReachQuestion {'],
    ['export function reachSets(q: ReachQuestion): (set: string[]) => boolean {', 'function __reachSets(q: ReachQuestion): (set: string[]) => boolean {'],
  ];
  for (const [at, to] of hooks) {
    if (text.split(at).length !== 2) throw new Error(`hold.ts: the hook does not match once: ${at}`);
    text = text.replace(at, () => to);
  }
  if (ASK) {
    const rf = join(dir, 'src/ai/runs.ts');
    const at = 'export function runScore(state: GameState, serverId: string, options: RunOptions = {}): number {';
    const runs = readFileSync(rf, 'utf8');
    if (runs.split(at).length !== 2) throw new Error('runs.ts: the runScore hook does not match once');
    writeFileSync(
      rf,
      `${runs.replace(at, () => 'function __runScore(state: GameState, serverId: string, options: RunOptions = {}): number {')}
export function runScore(state: GameState, serverId: string, options: RunOptions = {}): number {
  const v = __runScore(state, serverId, options);
  const w = (globalThis as any).__w1Ask;
  if (w) w(state, serverId, options);
  return v;
}
`,
    );
  }
  writeFileSync(
    f,
    `${text}
export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {
  const h = __serverHold(state, server, opts);
  const w = (globalThis as any).__w0Watch;
  if (w) w(state, server, opts, h);
  return h;
}
export function reachQuestion(state: GameState, servers: string[], from: TurnFrom = nextTurn(state)): ReachQuestion {
  const q = __reachQuestion(state, servers, from);
  const w = (globalThis as any).__w0bAsked;
  if (w) w(q, state, servers, from);
  return q;
}
export function reachSets(q: ReachQuestion): (set: string[]) => boolean {
  const f = __reachSets(q);
  const w = (globalThis as any).__w0bReach;
  return w ? (set: string[]) => w(q, set, f(set)) : f;
}
`,
  );
  return dir;
}

/** Every value BASE's hold.ts imports from the tree that BASE's own module exported as a value is in the tree's module. */
async function siblingCheck(dir: string, text: string): Promise<string[]> {
  const missing: string[] = [];
  for (const m of text.matchAll(/^import (type )?\{([^}]*)\} from '(\.[^']*)';/gm)) {
    if (m[1]) continue;
    const rel = m[3];
    const path = join('src/ai/corp', rel).replace(/\\/g, '/');
    const file = [`${path}.ts`, `${path}/index.ts`].find(p => {
      try {
        execSync(`git cat-file -e ${BASE}:${p}`, { stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    });
    if (!file) continue;
    const baseText = execSync(`git show ${BASE}:${file}`, { encoding: 'utf8', maxBuffer: 1 << 26 });
    const mod = await import(/* @vite-ignore */ join(dir, file));
    for (const raw of m[2].split(',')) {
      const name = raw.trim().replace(/^type /, '').split(/\s+as\s+/)[0];
      if (!name || raw.trim().startsWith('type ')) continue;
      const value = new RegExp(`export (?:async )?(?:function\\*?|const|let|class) ${name}\\b|export \\{[^}]*\\b${name}\\b`).test(baseText);
      if (value && !(name in mod)) missing.push(`${rel}:${name}`);
    }
  }
  return missing;
}

/** A Hold as text, every field, Infinity, NaN and -0 kept apart. */
const whole = (h: unknown) => JSON.stringify(h, (_k, v) => (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? `#${Object.is(v, -0) ? '-0' : v}` : v));

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

/** The class of a changed answer, from its board (the brief's two; `other` is a bug to read). */
function classOf(t: any, state: GameState, servers: string[]): string[] {
  const out: string[] = [];
  try {
    for (const m of t.runs.bypassModes(state, [])) out.push(`c1:${m.code}:${m.mode}`);
    for (const u of t.runs.runFirstIceUses?.(state) ?? []) out.push(`c1:run@${u.at}${u.forced ? ':forced' : ''}`);
  } catch (e) {
    out.push(`c?:${(e as Error).message.slice(0, 60)}`);
  }
  for (const id of servers)
    for (const c of state.corp.servers[id]?.root ?? []) if (c.isRezzed && t.cards[c.cardCode]?.holdFacts?.approach?.toll) out.push(`c2:${c.cardCode}`);
  if (CLASSES === 'w2') {
    const ice = Object.values(state.corp.servers).flatMap(sv => sv.ice);
    const threat = Math.max(state.corp.score, state.runner.score);
    for (const c of ice) {
      const from = t.cards[c.cardCode]?.holdFacts?.resolvingNoSpend?.threatAtLeast;
      if (from !== undefined && threat >= from) out.push(`r141:${c.cardCode}`);
    }
    if (ice.some(c => /resolve 1 subroutine on/i.test(cardDef(c).stripped_text ?? ''))) out.push('r138');
    // W2 bar 6 (41c2a25): a program the run under way trashes as it ends (Mayfly used this run): the walk's first state
    // reads it, so the Corp's need can only fall or hold false more often (the Runner breaks for less)
    const rig = new Set([...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].map(c => c.instanceId));
    if (state.activeRun?.trashAtRunEnd?.some(id => rig.has(id))) out.push('mayfly');
  }
  return out.length ? [...new Set(out)] : ['other'];
}

/** The rez sets the Corp can afford for a hold question (hold-baseline.ts affordableSets, its copy). */
function affordableSets(s: GameState, server: string, opts: any): string[][] {
  const sv = s.corp.servers[server];
  if (!sv) return [[]];
  const subsets = <T>(xs: T[]): T[][] => xs.reduce<T[][]>((acc, x) => [...acc, ...acc.map(a => [...a, x])], [[]]);
  const credits = opts.corpCredits ?? s.corp.credits;
  if (opts.when === 'runnerTurn') {
    const open = sv.ice.slice(0, 10).filter(c => !c.isRezzed);
    return subsets(open).filter(set => set.reduce((n, c) => n + rezCostOf(s, c), 0) <= credits).map(set => set.map(c => c.instanceId));
  }
  const run = s.activeRun;
  const pos = opts.from ?? run?.icePosition ?? null;
  if (!run || pos === null) return [[]];
  const must = sv.ice.filter(c => opts.mustRez?.includes(c.instanceId));
  const base = must.reduce((n, c) => n + rezCostOf(s, c), 0);
  const open = (opts.further ?? true) ? sv.ice.slice(0, pos).filter(c => !c.isRezzed).slice(0, 10) : [];
  return subsets(open)
    .filter(set => set.reduce((n, c) => n + rezCostOf(s, c), 0) <= Math.max(0, credits - base) || set.length === 0)
    .map(set => [...must, ...set].map(c => c.instanceId));
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x));

/** The oracle's truth for a hold question: does some affordable set keep the Runner out (the turn's whole truth)? */
function holdTruth(state: GameState, server: string, opts: any, first: string[][]): { holds: boolean | null; work: number; why?: string } {
  if (opts.when !== 'runnerTurn' && opts.when !== 'thisRun') return { holds: null, work: 0, why: opts.when };
  const order = [...first.filter((x, i) => first.findIndex(y => sameSet(x, y)) === i)];
  for (const set of affordableSets(state, server, opts)) if (!order.some(x => sameSet(x, set))) order.push(set);
  let work = 0;
  let unknown = false;
  for (const [k, set] of order.entries()) {
    if (k >= MAX_SETS + first.length || work >= QCAP) return { holds: null, work, why: 'capped' };
    const a = oracle(state, { when: opts.when, targets: [server], rez: new Set(set), corpCredits: opts.corpCredits, cap: Math.min(CAP, QCAP - work), retries: opts.when === 'runnerTurn' });
    work += a.work;
    if (a.skipped) return { holds: null, work, why: `skipped: ${a.skipped}` };
    if (a.reached === null) unknown = true;
    else if (a.reached < 1) return { holds: true, work };
  }
  return unknown ? { holds: null, work, why: 'unknown' } : { holds: false, work };
}

/** The oracle's truth for a sequence: does some order of `set` get the Runner through each server, nothing rezzed? */
function reachTruth(state: GameState, set: string[], from: any): { reached: boolean | null; work: number; why?: string } {
  if (from?.rest) return { reached: null, work: 0, why: 'restOfTurn' };
  const orders = (ids: string[]): string[][] => (ids.length <= 1 ? [ids] : ids.flatMap((id, i) => orders([...ids.slice(0, i), ...ids.slice(i + 1)]).map(o => [id, ...o])));
  let work = 0;
  let unknown = false;
  for (const order of orders(set)) {
    if (work >= QCAP) return { reached: null, work, why: 'capped' };
    const a = oracle(state, { when: 'runnerTurn', targets: order, rez: new Set(), cap: Math.min(CAP, QCAP - work), retries: true });
    work += a.work;
    if (a.skipped) return { reached: null, work, why: `skipped: ${a.skipped}` };
    if (a.reached === null) unknown = true;
    else if (a.reached >= order.length) return { reached: true, work };
  }
  return unknown ? { reached: null, work, why: 'unknown' } : { reached: false, work };
}

/** A side's label against the truth, and the change's: toward (base wrong, branch right), away, same, unknown. */
const label = (says: boolean, truth: boolean | null) => (truth === null ? 'unknown' : says === truth ? 'agree' : says ? 'false holds' : 'false does not hold');
const change = (b: string, a: string) => (b === 'unknown' ? 'unknown' : b === a ? 'same' : b === 'agree' ? 'toward' : a === 'agree' ? 'away' : 'same');

async function main() {
  const dir = makeTree();
  const t = await loadTree('tree', dir);
  if (ASK) {
    const W = await import(/* @vite-ignore */ join(dir, 'src', 'ai/runner/runLine.ts'));
    let depth = 0;
    const asked = { n: 0, errors: 0 };
    (globalThis as any).__w1AskCount = asked;
    (globalThis as any).__w1Ask = (state: GameState, server: string, options: unknown) => {
      if (depth) return;
      depth++;
      try {
        W.runLine(state, server, options ?? {});
        asked.n++;
      } catch {
        asked.errors++;
      } finally {
        depth--;
      }
    };
  }
  // The sibling load (brief bar 2): BASE's hold.ts beside the branch's, every value it imports there
  const missing = await siblingCheck(dir, readFileSync(join(dir, 'src/ai/corp/holdBase.ts'), 'utf8'));
  if (missing.length) throw new Error(`BASE's hold.ts imports values the tree lacks: ${missing.join(', ')}`);
  const base = await import(/* @vite-ignore */ join(dir, 'src', 'ai/corp/holdBase.ts'));
  const G = globalThis as any;
  let acc = { calls: 0, distinct: 0, diffs: 0, first: [] as unknown[], reach: { asked: 0, distinct: 0, diffs: 0 }, judged: [] as unknown[], unjudged: 0, covered: {} as Record<string, number>, classes: {} as Record<string, { n: number; flips: number; judged: number }> };
  let seen = new Set<string>();
  let inside = false;
  const boardKey = (state: GameState) => {
    const rest: Partial<GameState> = { ...state };
    delete rest.log;
    return createHash('sha1').update(JSON.stringify(rest));
  };
  // Every changed answer by its classes (every one, not only the judged sample): "kind when classes dir", the classes by
  // card (c1:<code>, c1:run, c2:<code>, other), and how many flipped `holds` (or reached)
  let last = '';
  const tally = (kind: string, when: string, cls: string[], dir: string, flip: boolean) => {
    const k = `${kind} ${when} ${[...new Set(cls.map(c => c.split(':').slice(0, 2).join(':').replace(/@.*/, '')))].sort().join('+')} ${dir}`;
    const e = (acc.classes[k] ??= { n: 0, flips: 0, judged: 0 });
    e.n++;
    if (flip) e.flips++;
    last = k;
  };
  // The oracle judges up to ORACLE_MAX changed answers of each tally key per deal (so every class and direction is sampled)
  const judge = (x: Record<string, unknown>, f: () => Record<string, unknown>) => {
    if (!ORACLE) return;
    const e = acc.classes[last];
    if (e.judged >= ORACLE_MAX) return void acc.unjudged++;
    e.judged++;
    const t0 = performance.now();
    const r = f();
    acc.judged.push({ ...x, ...r, ms: Math.round(performance.now() - t0) });
  };
  G.__w0Watch = (state: GameState, server: string, opts: unknown, h: unknown) => {
    // A call made while BASE answers (by a shared module that reads the branch's serverHold) is not one the AI made
    if (inside) return;
    acc.calls++;
    const key = boardKey(state).update(`|${server}|${JSON.stringify(opts)}`).digest('hex');
    if (seen.has(key)) return;
    seen.add(key);
    acc.distinct++;
    // Coverage: the distinct calls on a board of each class (a class with no calls is not tested by this deal)
    for (const c of classOf(t, state, [server])) acc.covered[c.split(':')[0]] = (acc.covered[c.split(':')[0]] ?? 0) + 1;
    inside = true;
    let b: unknown;
    try {
      b = base.serverHold(state, server, opts);
    } finally {
      inside = false;
    }
    if (whole(b) !== whole(h)) {
      acc.diffs++;
      const cls = classOf(t, state, [server]);
      const hb = h as any;
      const bb = b as any;
      if (acc.first.length < SHOW) acc.first.push({ turn: state.turnNumber, server, opts, cls, branch: JSON.parse(whole(h)), base: JSON.parse(whole(b)) });
      const dir = hb.holds !== bb.holds ? (hb.holds ? 'rise' : 'fall') : hb.need < bb.need ? 'fall' : hb.need > bb.need ? 'rise' : 'other';
      const o = opts as any;
      tally('hold', o.when, cls, dir, hb.holds !== bb.holds);
      judge({ kind: 'hold', when: o.when, cls, dir, holds: [hb.holds, bb.holds], need: [hb.need, bb.need] }, () => {
        inside = true;
        try {
          const truth = holdTruth(state, server, o, [hb.holds && hb.rez ? hb.rez : null, bb.holds && bb.rez ? bb.rez : null].filter((x): x is string[] => !!x));
          const lb = label(hb.holds, truth.holds);
          const la = label(bb.holds, truth.holds);
          return { truth: truth.holds, why: truth.why, work: truth.work, branchLabel: lb, baseLabel: la, change: change(lb, la) };
        } finally {
          inside = false;
        }
      });
    }
  };
  // keep's run sequence (rezMoney.ts keepFor): the branch's questions and the board, start and servers each was asked on
  const asked = new WeakMap<object, { state: GameState; servers: string[]; from: unknown; baseQ?: unknown; key: string }>();
  G.__w0bAsked = (q: object, state: GameState, servers: string[], from: unknown) => {
    if (inside) return;
    asked.set(q, { state, servers, from, key: boardKey(state).update(`|${servers}|${JSON.stringify(from)}`).digest('hex') });
  };
  G.__w0bReach = (q: object, set: string[], answer: boolean) => {
    const a = asked.get(q);
    if (inside || !a) return answer;
    acc.reach.asked++;
    const key = `${a.key}|${[...set].sort()}`;
    if (seen.has(key)) return answer;
    seen.add(key);
    acc.reach.distinct++;
    inside = true;
    let b: boolean;
    try {
      a.baseQ ??= base.reachQuestion(a.state, a.servers, a.from);
      b = base.reachSets(a.baseQ)(set);
    } finally {
      inside = false;
    }
    if (b !== answer) {
      acc.reach.diffs++;
      const cls = classOf(t, a.state, set);
      tally('reach', (a.from as any)?.rest ? 'restOfTurn' : 'runnerTurn', cls, answer ? 'fall' : 'rise', true);
      if (acc.first.length < SHOW) acc.first.push({ kind: 'reach', turn: a.state.turnNumber, set, from: a.from, cls, branch: answer, base: b });
      judge({ kind: 'reach', rest: !!(a.from as any)?.rest, cls, dir: answer ? 'fall' : 'rise', reached: [answer, b] }, () => {
        inside = true;
        try {
          const truth = reachTruth(a.state, set, a.from);
          // Labelled as a hold: "holds" is "not reached"
          const lb = label(!answer, truth.reached === null ? null : !truth.reached);
          const la = label(!b, truth.reached === null ? null : !truth.reached);
          return { truth: truth.reached, why: truth.why, work: truth.work, branchLabel: lb, baseLabel: la, change: change(lb, la) };
        } finally {
          inside = false;
        }
      });
    }
    return answer;
  };
  const recs = (id: string): Deal[] => JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${id}.json`, 'utf8'));
  const pools: Record<string, Deal[]> = { batch: recs(RECORDS[0]), nrdb: recs(RECORDS[1]) };
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    if (!pools[pool]) throw new Error(`unknown pool ${pool}`);
    for (const d of pools[pool]) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  for (let i = shard; i < sources.length; i += shards) {
    const { pool, d } = sources[i];
    acc = { calls: 0, distinct: 0, diffs: 0, first: [], reach: { asked: 0, distinct: 0, diffs: 0 }, judged: [], unjudged: 0, covered: {}, classes: {} };
    // Distinct within a deal (a board of one deal is never another's)
    seen = new Set();
    try {
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      t.clear();
      const gr = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
      let steps = 0;
      while (steps < MAX_STEPS && gr.step()) steps++;
      out({ pool, seed: d.seed, steps, winner: gr.state.winner ?? null, ...acc, ...(ASK ? { asks: { ...(globalThis as any).__w1AskCount } } : {}) });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, ...acc, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  if (process.env.OUT_DIR) writeFileSync(join(process.env.OUT_DIR, `done-${shard}.txt`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
