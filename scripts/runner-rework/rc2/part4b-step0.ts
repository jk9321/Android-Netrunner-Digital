/**
 * R-C2 Part 4b step 0 (brief netrunner-ai/runner-rework/briefs/rc2-part4b-dominated.md rev 0; tracker R-184): the recount
 * of the Runner's read of `dominated` (turnPlanner.ts, the order's ruled pick and planTurn's intake) on today's tree. Count
 * only, no play change. A port of part0.ts RUN=arms C4 with the domOff arm only (the other arms retire), plus a null arm.
 *
 * At each playing-Runner main board (self-play: the deciding Runner's memory; human files: a Runner that watched every
 * board), with every tree's caches cleared before each ask so the three picks start alike:
 *  - base: the eval tree's pick (hooks only, play identical); `dominated`'s fires during it (__rc4d);
 *  - null: a second, identical eval tree's pick (the arm-vs-base noise of a tree that changes nothing);
 *  - domOff: the Runner's read off (part0's patch: `dominated` false while the Runner is the active player);
 *  - seeds: the base pick under C4's 8 planner salts (a FLIP share of planned boards; FLIP=1 reads every board);
 *  - the open rows (finite, END_TURN out) that `dominated` names on the base ranking, with their rank, and the ability rows
 *    that dominate them (money card, rank, score, credits on it);
 *  - people's boards: the person's move (key and kind).
 * Summed by part4b-step0-sum.mjs.
 *   ARGS="POOL=batch DEALS=1001 FLIP=1" npx vite-node scripts/runner-rework/rc2/part4b-step0.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rc2/part4b-step0.ts -- POOL=batch,nrdb,human FLIP=1
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { Patch, Tree, loadTree, makeTree } from './trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const FLIP = Number(process.env.FLIP ?? 1);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2p4b-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const SALTS = [0, 1, 2, 3, 4, 5, 6, 7].map(k => (k === 0 ? 0 : Math.imul(k, 0x2545f491) >>> 0));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : 'nan');
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const G = '(globalThis as any)';

/** The hooks (play identical): dominated's fires, and the planner seed's salt (part0's trees.ts C4 hooks). */
const HOOKS: Patch[] = [
  {
    file: 'ai/turnPlanner.ts',
    at: "  if (action.type !== 'GAIN_CREDIT') return false;\n  return ranked.some(r => {",
    to: `  if (action.type !== 'GAIN_CREDIT') return false;\n  const __dom = ranked.some(r => {`,
  },
  {
    file: 'ai/turnPlanner.ts',
    at: "    return !!profile && profile.every === 'click' && profile.pay > 1 && (card.tokens.credit ?? 0) > 1;\n  });\n}",
    to: `    return !!profile && profile.every === 'click' && profile.pay > 1 && (card.tokens.credit ?? 0) > 1;\n  });\n  if (__dom) ${G}.__rc4d?.(state);\n  return __dom;\n}`,
  },
  {
    file: 'ai/turnPlanner.ts',
    at: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0 : pricing().decisionSeed;`,
    to: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b) ^ (side === 'runner' ? (${G}.__rc4Salt ?? 0) : 0)) >>> 0 : pricing().decisionSeed;`,
  },
];
/** part0's domOff arm (trees.ts ARMS.domOff), on top of the hooks: the Runner's read of `dominated` off at both sites. */
const DOM_OFF: Patch = {
  file: 'ai/turnPlanner.ts',
  at: "  if (action.type !== 'GAIN_CREDIT') return false;\n  const __dom",
  to: "  if (action.type !== 'GAIN_CREDIT' || state.activePlayer === 'runner') return false;\n  const __dom",
};

let S: Tree; // plays
let E: Tree; // base (asked)
let N: Tree; // null arm (asked; identical to E)
let D: Tree; // domOff arm (asked)

const cardIn = (s: any, id?: string) => (id ? S.core.findCardAnywhere(s, id) : undefined);
const codeOf = (s: any, a: any): string => cardIn(s, a?.cardInstanceId)?.cardCode ?? '';
const titleOf = (s: any, id?: string): string => {
  const c = cardIn(s, id);
  return c ? (S.core.cardDef(c)?.title ?? c.cardCode) : '';
};
const keyOf = (s: any, a: any): string => {
  if (!a) return '-';
  const c = codeOf(s, a);
  return [a.type, c, a.targetServerId ?? '', a.hostInstanceId ? 'host' : '', a.abilityIndex ?? ''].join(':');
};
const isMainBoard = (s: any): boolean => {
  if (s.winner || s.activePlayer !== 'runner' || s.activeRun || s.pendingPrompts.length) return false;
  if (S.core.actingSide(s) !== 'runner') return false;
  const w = s.priority;
  if (w && w.holder !== s.activePlayer) return false;
  return s.runner.clicks > 0;
};
const isServerPrompt = (s: any) => {
  const p = S.core.activePrompt(s);
  return p?.kind === 'effect_choice' && p.side === 'runner' && p.options.length > 0 && p.options.every((o: any) => s.corp.servers[o.id]);
};
/** A move's kind (part0's: a card or ability that starts a run is a run; money from an ability is abilityMoney). */
function kindOf(s: any, a: any): string {
  if (!a) return 'none';
  switch (a.type) {
    case 'INITIATE_RUN':
      return 'run';
    case 'GAIN_CREDIT':
      return 'credit';
    case 'DRAW_CARD':
      return 'draw';
    case 'REMOVE_TAG':
      return 'tag';
    case 'END_TURN':
      return 'end';
    case 'INSTALL_CARD':
      return 'install';
  }
  if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') {
    try {
      const after = S.core.executeAction(structuredClone(s), a);
      if ((after.activeRun && !s.activeRun) || isServerPrompt(after)) return 'run';
      if (after.runner.credits > s.runner.credits) return a.type === 'USE_ABILITY' ? 'abilityMoney' : 'eventMoney';
    } catch {
      /* an illegal guess: kind by type */
    }
    return a.type === 'USE_ABILITY' ? 'ability' : 'event';
  }
  return 'other';
}
const runnerMem = (agent: any): Map<string, string> => new Map(agent?.knownCards?.() ?? []);
function eAgent(t: Tree, memory: Map<string, string>): any {
  const a = t.createAgent('runner', 'normal');
  for (const [k, v] of memory) a.knownCards().set(k, v);
  return a;
}

const g = globalThis as any;
let fires: number | null = null;
g.__rc4d = (state: any) => {
  if (fires !== null && state.activePlayer === 'runner') fires++;
};
/** One pick on tree t, caches cleared first; ms taken. */
function pickOn(t: Tree, state: any, memory: Map<string, string>, salt = 0): { key: string; action: any; ms: number } {
  t.clear();
  g.__rc4Salt = salt;
  const t0 = performance.now();
  try {
    const a = eAgent(t, memory).chooseAction(structuredClone(state));
    return { key: keyOf(state, a), action: a, ms: performance.now() - t0 };
  } finally {
    g.__rc4Salt = 0;
  }
}
function hash(x: string): number {
  let h = 2166136261;
  for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}

function board(pool: string, src: string, who: string, state: any, memory: Map<string, string>, move: any = null) {
  try {
    E.clear();
    const rank: any[] = eAgent(E, memory).rankMainActions(state);
    const open = rank.filter((r: any) => r.score > -Infinity && r.action.type !== 'END_TURN');
    const tp = E.m['ai/turnPlanner.ts'];
    // the rows `dominated` names on the base ranking (fires counted only during the picks, below)
    const domRows = open.map((r: any, i: number) => ({ r, i })).filter(({ r }) => tp.dominated(state, r.action, rank));
    let abil: any[] = [];
    if (domRows.length) {
      const profiles = E.m['ai/cards/index.ts'].CARD_PROFILES;
      abil = open
        .map((r: any, i: number) => ({ r, i }))
        .filter(({ r }) => {
          if (r.action.type !== 'USE_ABILITY' || r.action.abilityIndex !== 0) return false;
          const card = cardIn(state, r.action.cardInstanceId);
          const prof = card && profiles[card.cardCode];
          return !!prof && prof.every === 'click' && prof.pay > 1 && (card.tokens.credit ?? 0) > 1;
        })
        .map(({ r, i }) => ({ at: i, card: titleOf(state, r.action.cardInstanceId), code: codeOf(state, r.action), score: r3(r.score), tokens: cardIn(state, r.action.cardInstanceId)?.tokens?.credit ?? 0 }));
    }
    fires = 0;
    const base = pickOn(E, state, memory);
    const baseFires = fires;
    fires = null;
    const nul = pickOn(N, state, memory);
    fires = 0;
    const off = pickOn(D, state, memory);
    const offFires = fires; // 0 by the patch, unless the read fires off-turn (a check)
    fires = null;
    const planned = open.length > 1;
    let seeds: string[] | null = null;
    if (planned && (FLIP >= 1 || hash(`${src}#${state.turnNumber}#${state.runner.clicks}#${state.runner.credits}`) < FLIP)) {
      seeds = [base.key];
      for (const salt of SALTS.slice(1)) seeds.push(pickOn(E, state, memory, salt).key);
    }
    const kinds = { base: kindOf(state, base.action), off: kindOf(state, off.action) };
    out({
      kind: 'b',
      pool,
      src,
      who,
      T: state.turnNumber,
      clicks: state.runner.clicks,
      credits: state.runner.credits,
      open: open.length,
      planned,
      fires: baseFires,
      offFires,
      dom: domRows.map(({ r, i }) => ({ at: i, score: r3(r.score) })),
      dom5: domRows.some(({ i }) => i < 5),
      abil,
      top: keyOf(state, open[0]?.action),
      base: base.key,
      nul: nul.key,
      off: off.key,
      kinds,
      ms: { base: Math.round(base.ms), off: Math.round(off.ms) },
      seeds,
      person: move ? { key: keyOf(state, move), kind: kindOf(state, move) } : undefined,
    });
  } catch (e) {
    fires = null;
    out({ kind: 'err', where: 'board', src, T: state.turnNumber, error: (e as Error).stack?.slice(0, 400) });
  }
}

function playDeal(pool: string, d: Deal) {
  for (const t of [S, E, N, D]) t.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const gr = new S.GameRunner(S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  const src = `${pool}:${d.seed}`;
  let steps = 0;
  for (; steps < MAX_STEPS && !gr.state.winner; steps++) {
    const s = gr.state;
    if (isMainBoard(s)) board(pool, src, 'play', s, runnerMem(agents.runner));
    if (!gr.step()) break;
  }
  out({ kind: 'deal', pool, src, T: gr.state.turnNumber, winner: gr.state.winner ?? null, steps, runner: rd.name });
}

function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const name = file.replace(/^tests\/fixtures\/human-games\//, '').replace(/\.json$/, '');
  const hard = (r.config.level ?? r.config.difficulty) === 'hard';
  const person = r.config.ai === 'corp' ? 'runner' : r.config.ai === 'runner' ? 'corp' : null;
  const set = name.startsWith('rc2/') ? 'new' : 'r0';
  const pool = person === 'runner' ? (hard ? 'peopleHC' : `people-${set}`) : hard ? 'aiHardOnHuman' : 'aiOnHuman';
  for (const t of [S, E, N, D]) t.clear();
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const obs = E.createAgent('runner', 'normal');
  const src = `human:${name}`;
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    obs.observe?.(s);
    if (isMainBoard(s) && move.player === 'runner') board(pool, src, person === 'runner' ? 'people' : 'aiOnHuman', s, runnerMem(obs), move);
    try {
      s = S.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
  }
  out({ kind: 'deal', pool, src, T: s.turnNumber, winner: s.winner ?? null, stopped, person });
}

async function main() {
  // R-C2 Part 4b deleted the Runner's read: on such a tree the domOff arm would equal the base, so the count refuses it
  if (!readFileSync('src/ai/turnPlanner.ts', 'utf8').includes("side === 'runner' && dominated(")) throw new Error('part4b-step0: the Runner\'s read of `dominated` is deleted on this tree (R-C2 Part 4b, R-184); run it on a tree before it (79ab388)');
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  S = await loadTree('play', makeTree(root, 'play', []));
  E = await loadTree('eval', makeTree(root, 'eval', HOOKS));
  N = await loadTree('null', makeTree(root, 'null', HOOKS));
  D = await loadTree('domOff', makeTree(root, 'domOff', [...HOOKS, DOM_OFF]));
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      for (const dir of ['tests/fixtures/human-games', 'tests/fixtures/human-games/rc2'])
        for (const f of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
          const name = join(dir, f);
          if (!DEALS.length || DEALS.some(w => name.includes(w))) sources.push({ pool, id: name });
        }
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, flip: FLIP });
  for (const src of mine) {
    const t1 = Date.now();
    try {
      if (src.pool === 'human') playHuman(src.id as string);
      else playDeal(src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 600) });
    }
    out({ kind: 'time', src: typeof src.id === 'string' ? src.id : `${src.pool}:${src.id.seed}`, s: Math.round((Date.now() - t1) / 1000) });
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2p4b-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
