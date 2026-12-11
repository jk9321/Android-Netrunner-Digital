/**
 * Corp value net, overnight prototype (brief: project files netrunner-ai/corp-value-net/overnight-prototype-brief.md;
 * plan https://claude.ai/artifact/WhY4k6y1R5rkZUZdCMCe96 rev 2). Measurement only: no line of play changes, nothing
 * under src/ changes, nothing merges. Not milestone N1: the features are a rough tier A.
 *
 * Two trees, both copies of this checkout's src (as scripts/levelup-m0/profile.ts):
 *  - `cn`: patched with two hooks (each patch must match exactly once). It plays the collected games.
 *     1. replySampled (runnerReply.ts): each finished sample's value, whether it settled a game end, the agenda points the
 *        Runner gained in it (scored, plus the open-remote agendas openAgendaLoss counts) and the servers it ran.
 *     2. planTurn (turnPlanner.ts), once the pick is made and the decision's work meter has been read: for every line the
 *        reply scored, base = its line leaf on the line end (the leaf the reply used, `seen` included) and the feature
 *        vector of that end (the Corp's decision view; the Runner's unseen pool from runnerHidden(end, 'reply'), never
 *        the true grip or stack). The planner never calls the leaf for a replied line (turnPlanner.ts, the scored loop),
 *        so this is extra work: timed on its own (hookMs).
 *  - `plain`: unchanged. Every CONTROL_EVERY-th deal is also played on it; the two games must be identical (steps,
 *    turns, winner, score, and the Corp's per-turn credits), else the deal's rows are flagged and the summary says STOP.
 *
 * Output: stdout, one JSON line a deal (summary + timing); rows go to OUT_DIR/rows-<shard>.ndjson.gz, one JSON array a
 * replied line: [game (seed, +100000 in the batch pool), dec, line, turn, clicks, pick, capped, base, bonus, f[],
 * samples[[k, value, settle, gained, open, ranMask, deckOutAlt, ms]], walk0[], walk1[], [walkMs0, walkMs1], replyMs,
 * yard (run 3, YARD_EVERY: null or [[v2, v3], ms of 2..3, [v16..v23], ms of 16..23, [v24..v31] or null, leaf ms]).
 * Run 2 adds the walk's run prices on the reply's deals 0 and 1 (walkFeatures, timed per line against the line's reply
 * samples' own ms) and deckOutAlt: a +-1000 deck-out sample priced as a game end (null otherwise).
 *
 *   ARGS="POOL=std,batch GAMES=1" SHARD=0/256 OUT_DIR=/tmp/cn npx vite-node scripts/corp-net/collect.ts
 *   POOL (std, batch, comma-separated), GAMES per pairing (default 1), SEED_BASE (default 1000, corp-losses' seeds),
 *   CONTROL_EVERY (default 4; 0 none), MAX_STEPS (6000), MAX_MS (a shard's wall budget), DEALS=seed,seed, LIMIT (deals a shard).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, createWriteStream, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import type { GameState, CardInstance } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { STANDARD_HELD_OUT, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { FEATURE_NAMES, WALK_NAMES } from './features';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/corp-net', String(shard));
const POOLS = (process.env.POOL ?? 'std,batch').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const CONTROL_EVERY = Number(process.env.CONTROL_EVERY ?? 4);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const LIMIT = Number(process.env.LIMIT ?? Infinity);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const OUT_DIR = process.env.OUT_DIR ?? '';
// Run 3: the fresh-deal yardstick on every YARD_EVERY-th searched decision of a game (0: none), a second one on every YARD2_EVERY-th
const YARD_EVERY = Number(process.env.YARD_EVERY ?? 0);
const YARD2_EVERY = Number(process.env.YARD2_EVERY ?? 0);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

// ------------------------------------------------------------------------------------------------ the cn tree's patches
type Patch = [file: string, at: string, to: string];
const G = '(globalThis as any)';
const PATCHES: Patch[] = [
  // 0. Each reply sample's start (its time to the sample hook is the sample's ms)
  ['ai/runnerReply.ts', `    for (let k = range.from; k < range.from + range.count; k++) {\n`, `    for (let k = range.from; k < range.from + range.count; k++) {\n      ${G}.__cnK?.();\n`],
  // 1. Each finished reply sample (after its value is known; the hook reads, never writes)
  ['ai/runnerReply.ts', `      values.push(value);\n      total += value;`, `      values.push(value);\n      ${G}.__cnS?.(end, k, value, settle, last, nakedAgendas.filter(id => unrun.includes(id)), [...ran]);\n      total += value;`],
  // 2. The decision's lines once the pick is made and the meter read (the hook's own time is measured and left out)
  [
    'ai/turnPlanner.ts',
    `    const work = meter ? meter() : 0;\n`,
    `    const work = meter ? meter() : 0;\n    if (side === 'corp' && rounds) ${G}.__cnD?.({ state, root, scored, toReply, replied, best, capped, frame: (s: GameState, seen: readonly string[] | undefined, f: (s: GameState) => unknown) => withKnownCards(side, inHand(s, side, seen ?? []), () => withPricing({ leaves: [...pricing().leaves, { side, plan: plan() }] }, () => f(s))) });\n`,
  ],
];
/** The valuation's parts (sideStrength's terms, in its order), appended to the cn tree's evaluate.ts. */
const SIDE_PARTS = `
export function __cnSideParts(state: GameState, side: SideCode, viewer: SideCode): number[] {
  if (side === 'corp') {
    const corp = state.corp;
    return [
      sideCreditValue(state, 'corp', viewer),
      handAndClicks(state, 'corp', viewer),
      pointValue(progress(state, 'corp'), corpPointScale(viewer)),
      corpBoardValue(state, viewer),
      corp.scoreArea.reduce((n, a) => n + countersWorth(state, a, 'agenda'), 0) + countersWorth(state, corp.identity, 'power'),
    ];
  }
  const runner = state.runner;
  return [
    sideCreditValue(state, 'runner', viewer),
    handAndClicks(state, 'runner', viewer),
    pointValue(progress(state, 'runner')),
    -tagsWorth(state, viewer),
    -coreSlotWorth(state) * runner.coreDamage,
    -(flatlineWorth(state) * flatlineOdds(state, lifeGrip(state), true) + lifeCards(runner.grip.length)),
    runnerRigValue(state),
  ];
}
`;

const read = (dir: string, f: string) => readFileSync(join(dir, 'src', f), 'utf8');
const write = (dir: string, f: string, t: string) => writeFileSync(join(dir, 'src', f), t);
function patchOnce(text: string, at: string, to: string, f: string): string {
  if (text.split(at).length !== 2) throw new Error(`a patch does not match once in ${f}: ${at.slice(0, 90)}`);
  return text.replace(at, () => to);
}
function makeTree(name: string, patched: boolean): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  if (patched) {
    for (const [f, at, to] of PATCHES) write(dir, f, patchOnce(read(dir, f), at, to, f));
    write(dir, 'ai/evaluate.ts', read(dir, 'ai/evaluate.ts') + SIDE_PARTS);
  }
  return dir;
}

// ------------------------------------------------------------------------------------------------ the deals
type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const pools: Record<string, DeckList[]> = { batch: ALL_DECKS, std: STANDARD_POOL_DECKS };
  const list: Deal[] = [];
  // Game-major across pools: every pairing's game 0 first, then game 1, ... (so a cut run still covers every pairing)
  for (let g = 0; g < GAMES; g++)
    for (const pool of POOLS) {
      const decks = pools[pool];
      if (!decks) throw new Error(`unknown pool ${pool}`);
      let pairing = 0;
      for (const c of decks.filter(d => d.side === 'corp'))
        for (const r of decks.filter(d => d.side === 'runner')) {
          pairing++;
          // corp-losses' seeds (a pairing's deals 10 apart while GAMES <= 10)
          const seed = SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1;
          if (ONLY.length && !ONLY.includes(seed)) continue;
          list.push({ pool, seed, c, r });
        }
    }
  return list;
}

async function load(dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/evaluate.ts', 'ai/hiddenPool.ts', 'ai/runnerReply.ts'];
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, evaluate, hidden, reply] = mods;
  return {
    ai, po, core, decks, evaluate, hidden, runLine, reply, vm,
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

// ------------------------------------------------------------------------------------------------ the features
/**
 * The server slots, in feature order: HQ, R&D, Archives, the top 3 remotes (by agenda points in root, then advancement,
 * then cards in root, then id), and the rest of the remotes pooled.
 */
function slotsOf(t: Loaded, s: GameState): string[][] {
  const def = (c: CardInstance) => t.core.cardDef(c);
  const remotes = Object.values(s.corp.servers).filter(v => v.isRemote);
  const key = (v: (typeof remotes)[number]) => [
    v.root.reduce((n, c) => n + (def(c).type_code === 'agenda' ? def(c).agenda_points ?? 0 : 0), 0),
    v.root.reduce((n, c) => n + (c.advancementCounters ?? 0), 0),
    v.root.length,
  ];
  remotes.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return a.id < b.id ? -1 : 1;
  });
  return [['hq'], ['rd'], ['archives'], ...[0, 1, 2].map(i => (remotes[i] ? [remotes[i].id] : [])), remotes.slice(3).map(v => v.id)];
}

const BREAKER_TYPES = ['fracter', 'decoder', 'killer', 'ai'] as const;
function breakerType(t: Loaded, c: CardInstance): number {
  const d = t.core.cardDef(c);
  if (d.type_code !== 'program') return -1;
  const kw = (d.keywords ?? '').toLowerCase();
  if (!kw.includes('icebreaker')) return -1;
  for (let i = 0; i < 3; i++) if (kw.includes(BREAKER_TYPES[i])) return i;
  return /\bai\b/.test(kw) ? 3 : -1;
}

/** One line end's features (names: features.ts FEATURE_NAMES, same order). The Corp's honest view only. */
function featuresOf(t: Loaded, s: GameState, parts: number[][], slots: string[][]): number[] {
  const def = (c: CardInstance) => t.core.cardDef(c);
  const corp = s.corp;
  const run = s.runner;
  const f: number[] = [];
  // globals
  const hqAgendas = corp.hq.filter(c => def(c).type_code === 'agenda');
  f.push(
    s.turnNumber, corp.score, run.score, corp.credits, corp.clicks, corp.hq.length, hqAgendas.length,
    hqAgendas.reduce((n, c) => n + (def(c).agenda_points ?? 0), 0), corp.rd.length, corp.archives.faceDown.length,
    corp.archives.faceUp?.length ?? 0, corp.badPublicity ?? 0,
  );
  const hidden = t.hidden.runnerHidden(s, 'reply');
  const installed = [...run.rig.programs, ...run.rig.hardware, ...run.rig.resources];
  const brk = [0, 0, 0, 0];
  for (const c of run.rig.programs) {
    const b = breakerType(t, c);
    if (b >= 0) brk[b]++;
  }
  const unseenBrk = [0, 0, 0, 0];
  let unseenEvents = 0;
  for (const c of hidden.unseen) {
    const b = breakerType(t, c);
    if (b >= 0) unseenBrk[b]++;
    if (def(c).type_code === 'event') unseenEvents++;
  }
  f.push(
    run.credits, run.clicks, run.grip.length, run.stack.length, run.heap.length, run.tags, run.coreDamage,
    run.memoryUnitsTotal - run.memoryUnitsUsed, run.rig.programs.length, run.rig.hardware.length, run.rig.resources.length,
    installed.length, ...brk, ...unseenBrk, unseenEvents, hidden.unseen.length, hidden.seen.length,
  );
  // the valuation's parts: the Corp's 5, the Runner's 7 (as the Corp prices them)
  f.push(...parts[0].map(r2), ...parts[1].map(r2));
  // per slot
  for (const ids of slots) {
    const sv = ids.map(id => corp.servers[id]).filter(Boolean);
    const ice = sv.flatMap(v => v.ice);
    const rootCards = sv.flatMap(v => v.root);
    const rezzed = ice.filter(c => c.isRezzed);
    const unrezzed = ice.filter(c => !c.isRezzed);
    const unrezCost = unrezzed.reduce((n, c) => n + (def(c).cost ?? 0), 0);
    const types = [0, 0, 0];
    for (const c of rezzed) {
      const kw = (def(c).keywords ?? '').toLowerCase();
      ['barrier', 'code gate', 'sentry'].forEach((k, i) => kw.includes(k) && types[i]++);
    }
    const agendas = rootCards.filter(c => def(c).type_code === 'agenda');
    f.push(
      ice.length, rezzed.length, unrezzed.length, unrezCost, unrezCost - corp.credits, ...types,
      agendas.reduce((n, c) => n + (def(c).agenda_points ?? 0), 0),
      rootCards.reduce((n, c) => n + (c.advancementCounters ?? 0), 0),
      rootCards.length,
    );
  }
  return f;
}

/**
 * The walk's run prices (run 2), read only: one runLine ask a server (runner/runLine.ts, the owner rankRunRows reads), on
 * the reply Runner's own board (`s`, a guessHidden deal: the reply's Runner reads it as it is, planner off), with the
 * options its ranking gives a plain run (a fresh memory). Per slot (features.ts WALK_PER_SLOT); the pooled remotes and
 * the best/second-best worths after (WALK_TAIL). Nothing here prices anything itself.
 */
const WORTH_CAP = 100;
function walkFeatures(t: Loaded, s: GameState, slots: string[][]): number[] {
  const ask = (id: string) => {
    const sv = s.corp.servers[id];
    if (!sv || (sv.isRemote && !sv.root.length)) return null;
    try {
      return t.runLine.runLine(s, id, { memory: new Map() });
    } catch {
      return 'error' as const;
    }
  };
  const per = (a: any): number[] => {
    if (a === null) return [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (a === 'error' || a.refused || !Number.isFinite(a.worth)) return [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const p = a.parts;
    const e = a.end;
    return [
      0, 0, Math.max(-WORTH_CAP, Math.min(WORTH_CAP, r2(a.worth))), a.reaches ? 1 : 0, r2(p?.win ?? 0), r2(p?.breach ?? 0), r2(p?.money ?? 0),
      e?.damage ?? 0, a.startClicks !== undefined && e ? a.startClicks - e.clicks : 0, e ? r2(s.runner.credits - e.pool) : 0, e?.tags ?? 0,
    ];
  };
  const out: number[] = [];
  const worths: number[] = [];
  for (const ids of slots.slice(0, 6)) {
    const row = per(ids.length ? ask(ids[0]) : null);
    out.push(...row);
    if (!row[0] && !row[1]) worths.push(row[2]);
  }
  // the other remotes pooled: asked, their best worth, how many get in, their best breach part
  let rest = [-WORTH_CAP, 0, 0];
  for (const id of slots[6]) {
    const row = per(ask(id));
    if (row[0] || row[1]) continue;
    worths.push(row[2]);
    rest = [Math.max(rest[0], row[2]), rest[1] + row[3], Math.max(rest[2], row[5])];
  }
  worths.sort((a, b) => b - a);
  out.push(...rest, worths[0] ?? -WORTH_CAP, worths[1] ?? -WORTH_CAP, worths.length);
  return out;
}

// ------------------------------------------------------------------------------------------------ the hooks
type Sample = { k: number; value: number; settle: boolean; gained: number; open: number; ran: string[]; ms: number };
let sampleT0 = 0;
function hookSampleStart() {
  if (H.on) sampleT0 = now();
}
let samplesBy = new Map<GameState, Sample[]>();
let T: Loaded;
const H = { on: false, seed: 0, dec: 0, rows: [] as unknown[][], hookMs: 0, lines: 0, sampleRows: 0, walkMs: 0, replyMs: 0 };

function hookSample(end: GameState, k: number, value: number, settle: boolean, last: GameState, openIds: string[], ran: string[]) {
  if (!H.on) return;
  let open = 0;
  for (const v of Object.values(last.corp.servers)) for (const c of v.root) if (openIds.includes(c.instanceId)) open += T.core.cardDef(c).agenda_points ?? 1;
  const list = samplesBy.get(end) ?? [];
  list.push({ k, value, settle, gained: last.runner.score - end.runner.score, open, ran, ms: now() - sampleT0 });
  samplesBy.set(end, list);
}

function hookDecision(d: any) {
  if (!H.on) {
    samplesBy = new Map();
    return;
  }
  const t0 = now();
  const dec = H.dec++;
  const pick = d.best ? d.scored.findIndex((x: any) => x.action === d.best.action) : -1;
  const clicks = d.state.corp.clicks;
  for (const r of d.toReply) {
    const end: GameState = r.state;
    const got = samplesBy.get(end) ?? [];
    const seen = d.scored[r.at]?.ends?.seen;
    const slots = slotsOf(T, end);
    const l0 = now();
    const base = r.leaf(end);
    const leafMs = now() - l0;
    const parts = d.frame(end, seen, (s: GameState) => [T.evaluate.__cnSideParts(s, 'corp', 'corp'), T.evaluate.__cnSideParts(s, 'runner', 'corp')]) as number[][];
    const f = featuresOf(T, end, parts, slots);
    const slotOf = new Map<string, number>();
    slots.forEach((ids, i) => ids.forEach(id => slotOf.set(id, i)));
    // Deck-out (evaluate's corpDecksOut) on a sample's leaf is +-1000 with no winner: also priced as a game end would be
    // (sampledEndWorth from the reply root's board), read here, after the meter, never inside the reply
    let rootBoard: number | undefined;
    const alt = (x: Sample) => {
      if (x.settle || Math.abs(x.value) < 999) return null;
      rootBoard ??= r.leaf({ ...end, winner: null, winReason: null }) - T.vm.pointsTerm(end);
      return r2(T.vm.sampledEndWorth(x.value > 0 ? 'corp' : 'runner', rootBoard!));
    };
    const smp = got.map(x => [x.k, r2(x.value), x.settle ? 1 : 0, x.gained, x.open, x.ran.reduce((m, id) => m | (1 << (slotOf.get(id) ?? 6)), 0), alt(x), r2(x.ms)]);
    const replyMs = got.reduce((n, x) => n + x.ms, 0);
    // The walk's run prices on the reply's own deals k = 0 and 1 (run 2), each timed
    const redeal = d.scored[r.at]?.redeal;
    const w: number[][] = [];
    const wMs: number[] = [];
    for (const k of [0, 1]) {
      const w0 = now();
      w.push(walkFeatures(T, T.reply.guessHidden(end, k, redeal), slots));
      wMs.push(r2(now() - w0));
    }
    H.walkMs += wMs[0];
    H.replyMs += replyMs;
    // Run 3: today's reply played on (samples 2 and 3) and the yardstick (8 fresh deals, 16..23; and 24..31 on a quarter),
    // all after the pick and the meter, on the same leaf and redeal as the reply the planner asked
    let yard: unknown = null;
    if (YARD_EVERY && dec % YARD_EVERY === 0 && !d.capped) {
      const play = (from: number, count: number) => {
        // The sample hooks stay off: these samples are not the planner's
        H.on = false;
        const t = now();
        try {
          const res = T.reply.replySampled(end, r.leaf, { range: { from, count }, redeal });
          return { v: res.values.map(r2), ms: r2(now() - t) };
        } finally {
          H.on = true;
        }
      };
      const more = play(2, 2);
      const y8 = play(16, 8);
      const y8b = YARD2_EVERY && dec % YARD2_EVERY === 0 ? play(24, 8) : null;
      yard = [more.v, more.ms, y8.v, y8.ms, y8b?.v ?? null, r2(leafMs)];
    }
    H.rows.push([H.seed, dec, r.at, d.state.turnNumber, clicks, r.at === pick ? 1 : 0, d.capped ? 1 : 0, r2(base), r2(r.bonus), f, smp, w[0], w[1], wMs, r2(replyMs), yard]);
    H.lines++;
    H.sampleRows += smp.length;
  }
  samplesBy = new Map();
  H.hookMs += now() - t0;
}

// ------------------------------------------------------------------------------------------------ playing
function playDeal(t: Loaded, d: Deal, collect: boolean) {
  t.clear();
  let nested = 0;
  let decMs = 0;
  const credits: number[] = [];
  const wrap = (agent: any) => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        nested++;
        const t0 = now();
        try {
          return f.call(agent, s, ...rest);
        } finally {
          decMs += now() - t0;
          nested--;
        }
      };
    }
    return agent;
  };
  const agents = { corp: wrap(t.ai.createAgent('corp', 'normal')), runner: wrap(t.ai.createAgent('runner', 'normal')) };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let steps = 0;
  let error: string | null = null;
  let lastTurn = -1;
  if (collect) {
    H.on = true;
    // A game's id: its seed, plus 100000 for the batch pool (the two pools share seeds)
    H.seed = d.seed + (d.pool === 'batch' ? 100000 : 0);
    H.dec = 0;
    H.rows = [];
    H.hookMs = 0;
    H.lines = 0;
    H.sampleRows = 0;
    H.walkMs = 0;
    H.replyMs = 0;
  }
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) {
      steps++;
      if (g.state.turnNumber !== lastTurn) {
        lastTurn = g.state.turnNumber;
        credits.push(g.state.corp.credits);
      }
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  H.on = false;
  const wall = now() - t0;
  return {
    pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: g.state.turnNumber, winner: g.state.winner ?? null,
    score: [g.state.corp.score, g.state.runner.score], credits, error, wall: r1(wall), decMs: r1(decMs),
  };
}

let gz: ReturnType<typeof createGzip> | null = null;
function writeRows(rows: unknown[][]) {
  if (!gz) return;
  for (const r of rows) gz.write(JSON.stringify(r) + '\n');
  // Flushed a deal at a time, so a piece stopped at the job deadline keeps its finished deals readable
  gz.flush();
}

async function main() {
  const cnDir = makeTree('cn', true);
  const plainDir = makeTree('plain', false);
  const g = globalThis as any;
  g.__cnS = hookSample;
  g.__cnD = hookDecision;
  g.__cnK = hookSampleStart;
  T = await load(cnDir);
  const P = await load(plainDir);
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true });
    gz = createGzip({ level: 9 });
    gz.pipe(createWriteStream(join(OUT_DIR, `rows-${shard}.ndjson.gz`)));
  }
  out({ kind: 'start', shard, shards, pools: POOLS, games: GAMES, features: FEATURE_NAMES.length, heldOut: STANDARD_HELD_OUT });
  let i = 0;
  for (const [k, d] of deals().entries()) {
    if (k % shards !== shard) continue;
    if (i >= LIMIT || Date.now() - started > MAX_MS) break;
    const control = CONTROL_EVERY > 0 && i % CONTROL_EVERY === 0;
    // Alternate which arm plays first, so warm-up favours neither
    const order = control ? (i % (2 * CONTROL_EVERY) === 0 ? ['cn', 'plain'] : ['plain', 'cn']) : ['cn'];
    i++;
    const recs: Record<string, any> = {};
    for (const arm of order) {
      try {
        recs[arm] = arm === 'cn' ? playDeal(T, d, true) : playDeal(P, d, false);
      } catch (e) {
        out({ kind: 'error', arm, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
      }
    }
    const cn = recs.cn;
    if (!cn) continue;
    const width = H.rows[0] ? (H.rows[0][9] as number[]).length : FEATURE_NAMES.length;
    if (width !== FEATURE_NAMES.length) throw new Error(`features: ${width} values, ${FEATURE_NAMES.length} names`);
    if (H.rows[0] && (H.rows[0][11] as number[]).length !== WALK_NAMES.length) throw new Error(`walk features: ${(H.rows[0][11] as number[]).length} values, ${WALK_NAMES.length} names`);
    let same: boolean | null = null;
    if (recs.plain) {
      const a = recs.plain;
      same = a.steps === cn.steps && a.T === cn.T && a.winner === cn.winner && JSON.stringify(a.score) === JSON.stringify(cn.score) && JSON.stringify(a.credits) === JSON.stringify(cn.credits) && a.error === cn.error;
    }
    // A deal whose control differs ships no rows (brief: stop; the summary reports it)
    if (same !== false) writeRows(H.rows);
    out({
      kind: 'deal', ...cn, game: H.seed, credits: undefined, lines: H.lines, samples: H.sampleRows, decisions: H.dec, hookMs: r1(H.hookMs), walkMs: r1(H.walkMs), replyMs: r1(H.replyMs),
      ...(recs.plain ? { control: { same, wall: recs.plain.wall, decMs: recs.plain.decMs, steps: recs.plain.steps, T: recs.plain.T, winner: recs.plain.winner } } : {}),
    });
  }
  if (gz) await new Promise<void>(res => gz!.end(res));
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (OUT_DIR && existsSync(OUT_DIR)) writeFileSync(join(OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
