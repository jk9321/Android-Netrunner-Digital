/**
 * R-C2 Part 4b bar 3b (brief netrunner-ai/runner-rework/briefs/rc2-part4b-dominated.md rev 2, S1; a port of the red team's
 * adversarial/2026-12-02-rc2-part4b/traces/p4b-turns.ts): the whole-turn count. Count only, no play change.
 *
 * Trees, both from this checkout's src (the branch, the Runner's read deleted):
 *  - base: the Runner's read of `dominated` put back at both sites (turnPlanner.ts, the order's ruled pick and planTurn's
 *    intake), exactly the clauses Part 4b deleted; a third tree of the same text (play) plays the source games, never
 *    asked, as step 0's play tree did on beta 4a2ef30;
 *  - branch: the src as it is.
 * At each Runner turn's first main board where the read fires on the base (the base ranking holds a credit click that
 * `dominated` names), the Runner's rest of the turn is played on each tree (both AIs of that tree, the Runner's memory
 * copied; GameRunner, so the Corp's windows are played), under SALTS planner seeds. Per turn and tree: Telework used,
 * credit clicks, a credit click taken while a usable loaded Telework is left unused at the turn's end, Telework left
 * loaded and unused at all, end money (pool plus hosted credits on the Runner's cards) and end cards (grip).
 * Self-play (batch, NRDB g1 deal records, step 0's) and the human files (the AI's turn played from the person's board).
 * Summed by part4b-turns-sum.mjs.
 *   ARGS="POOL=batch DEALS=1001" npx vite-node scripts/archive/runner-rework/rc2/part4b-turns.ts
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/rc2/part4b-turns.ts -- POOL=batch,nrdb,human SALTS=0,1,2,3
 * Written for the deletion's tree (4310deb, run 46884261858). On the debt's tree (plan.runnerDebts.dominated) READ_BACK no
 * longer matches: read the debt with PLAN_OFF=runnerDebts.dominated on the branch tree instead.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { Patch, Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const SALTS = (process.env.SALTS ?? '0,1,2,3').split(',').map(Number).map(k => (k === 0 ? 0 : Math.imul(k, 0x2545f491) >>> 0));
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2p4bt-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const TELEWORK = '30027';
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const G = '(globalThis as any)';

/** The planner seed's salt (step 0's hook), on both trees. */
const SALT: Patch = {
  file: 'ai/turnPlanner.ts',
  at: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0 : pricing().decisionSeed;`,
  to: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b) ^ (side === 'runner' ? (${G}.__rc4Salt ?? 0) : 0)) >>> 0 : pricing().decisionSeed;`,
};
/** The Runner's read put back (the base): the two clauses R-C2 Part 4b deleted, as they stood on beta 4a2ef30. */
const READ_BACK: Patch[] = [
  {
    file: 'ai/turnPlanner.ts',
    at: '!dropped?.dropped.has(r.action) && !(hold && agendaInstall(now, r.action)));',
    to: "!dropped?.dropped.has(r.action) && !(side === 'runner' && dominated(now, r.action, ranked)) && !(hold && agendaInstall(now, r.action)));",
  },
  {
    file: 'ai/turnPlanner.ts',
    at: "  const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');",
    to: "  const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN' && !(side === 'runner' && dominated(state, r.action, ranked)));",
  },
];

let B: Tree; // base: the read back (asked)
let N: Tree; // branch
let P: Tree; // plays the source games (the read back, as step 0's play tree on beta 4a2ef30); never asked

const isMain = (t: Tree, s: any): boolean => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && t.core.actingSide(s) === 'runner' && (!s.priority || s.priority.holder === s.activePlayer) && s.runner.clicks > 0;
const teleworks = (s: any) => s.runner.rig.resources.filter((c: any) => c.cardCode === TELEWORK);
/** A Telework that is loaded and still usable this turn (once per turn: core/engine/actions/ability.ts:76). */
function usableLoaded(s: any): number {
  let n = 0;
  for (const c of teleworks(s)) {
    if ((c.tokens.credit ?? 0) <= 0) continue;
    // abilityUsedKey (core/engine/actions/ability.ts): set when the once-per-turn ability is used, cleared at the turn's start
    if (!((s.turnFlags ?? {})[`ability:${c.instanceId}:0`] > 0)) n++;
  }
  return n;
}
const hosted = (s: any) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].reduce((n: number, c: any) => n + (c.tokens?.credit ?? 0), 0);
const runnerMem = (agent: any): Map<string, string> => new Map(agent?.knownCards?.() ?? []);

/** Whether the base's read fires on this board: a credit click `dominated` names in the base ranking. */
function fires(s: any, mem: Map<string, string>): boolean {
  B.clear();
  const ag = B.createAgent('runner', 'normal');
  for (const [k, v] of mem) ag.knownCards().set(k, v);
  const rk = ag.rankMainActions(structuredClone(s));
  const tp = B.m['ai/turnPlanner.ts'];
  return rk.some((r: any) => r.score > -Infinity && r.action.type === 'GAIN_CREDIT' && tp.dominated(s, r.action, rk));
}

/** The Runner's rest of the turn from s on tree t (both AIs of t), until the turn passes. */
function playTurn(t: Tree, s0: any, mem: Map<string, string>, salt: number) {
  t.clear();
  (globalThis as any).__rc4Salt = salt;
  try {
    const runner = t.createAgent('runner', 'normal');
    for (const [k, v] of mem) runner.knownCards().set(k, v);
    const gr = new t.GameRunner(structuredClone(s0), { runner, corp: t.createAgent('corp', 'normal') });
    const moves: string[] = [];
    let tele = 0;
    let credit = 0;
    const T = s0.turnNumber;
    let last = gr.state;
    for (let i = 0; i < 800 && !gr.state.winner; i++) {
      const s = gr.state;
      if (s.activePlayer !== 'runner' || s.turnNumber !== T) break;
      last = s;
      if (!gr.step()) break;
      const a = gr.last;
      if (!a || a.player !== 'runner' || !isMain(t, s)) continue;
      if (a.type === 'GAIN_CREDIT') {
        credit++;
        moves.push('C');
      } else if (a.type === 'USE_ABILITY' && teleworks(s).some((c: any) => c.instanceId === a.cardInstanceId)) {
        tele++;
        moves.push('T');
      } else moves.push(a.type === 'INITIATE_RUN' ? 'R' : a.type === 'DRAW_CARD' ? 'D' : a.type === 'INSTALL_CARD' ? 'I' : a.type === 'PLAY_OPERATION_OR_EVENT' ? 'E' : a.type === 'USE_ABILITY' ? 'A' : a.type === 'REMOVE_TAG' ? 'X' : '?');
    }
    // the turn's end: the last board still on the Runner's turn (its END_TURN board), or the game's end
    const end = gr.state.winner ? gr.state : last;
    const left = usableLoaded(end);
    return { moves: moves.join(''), tele, credit, left, creditLeft: credit > 0 && left > 0, money: end.runner.credits + hosted(end), cards: end.runner.grip.length, won: gr.state.winner ?? null };
  } finally {
    (globalThis as any).__rc4Salt = 0;
  }
}

function turn(pool: string, src: string, who: string, s: any, mem: Map<string, string>) {
  try {
    const res: Record<string, any[]> = { base: [], branch: [] };
    for (const salt of SALTS) {
      res.base.push(playTurn(B, s, mem, salt));
      res.branch.push(playTurn(N, s, mem, salt));
    }
    out({ kind: 't', pool, src, who, T: s.turnNumber, clicks: s.runner.clicks, credits: s.runner.credits, loaded: teleworks(s).map((c: any) => c.tokens.credit ?? 0), res });
  } catch (e) {
    out({ kind: 'err', where: 'turn', src, T: s.turnNumber, error: (e as Error).stack?.slice(0, 400) });
  }
}

function playDeal(pool: string, d: Deal) {
  for (const t of [B, N, P]) t.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  if (!Object.keys(rd.cards).includes('Telework Contract')) {
    out({ kind: 'deal', pool, src: `${pool}:${d.seed}`, skipped: 'no Telework' });
    return;
  }
  const agents = { runner: P.createAgent('runner', 'normal'), corp: P.createAgent('corp', 'normal') };
  const gr = new P.GameRunner(P.core.createInitialGameState(P.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  const src = `${pool}:${d.seed}`;
  let done = -1;
  let n = 0;
  for (let steps = 0; steps < MAX_STEPS && !gr.state.winner; steps++) {
    const s = gr.state;
    if (isMain(P, s) && s.turnNumber !== done && teleworks(s).length) {
      const mem = runnerMem(agents.runner);
      if (fires(s, mem)) {
        done = s.turnNumber;
        n++;
        turn(pool, src, 'play', s, mem);
      }
    }
    if (!gr.step()) break;
  }
  out({ kind: 'deal', pool, src, T: gr.state.turnNumber, winner: gr.state.winner ?? null, turns: n });
}

function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const name = file.replace(/^tests\/fixtures\/human-games\//, '').replace(/\.json$/, '');
  const hard = (r.config.level ?? r.config.difficulty) === 'hard';
  const person = r.config.ai === 'corp' ? 'runner' : r.config.ai === 'runner' ? 'corp' : null;
  const set = name.startsWith('rc2/') ? 'new' : 'r0';
  const pool = person === 'runner' ? (hard ? 'peopleHC' : `people-${set}`) : hard ? 'aiHardOnHuman' : 'aiOnHuman';
  for (const t of [B, N]) t.clear();
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : B.core.createInitialGameState(B.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const obs = B.createAgent('runner', 'normal');
  const src = `human:${name}`;
  let done = -1;
  let n = 0;
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    obs.observe?.(s);
    if (isMain(B, s) && move.player === 'runner' && s.turnNumber !== done && teleworks(s).length) {
      const mem = runnerMem(obs);
      if (fires(s, mem)) {
        done = s.turnNumber;
        n++;
        turn(pool, src, person === 'runner' ? 'people' : 'aiOnHuman', s, mem);
      }
    }
    try {
      s = B.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
  }
  out({ kind: 'deal', pool, src, T: s.turnNumber, stopped, person, turns: n });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  P = await loadTree('play', makeTree(root, 'play', READ_BACK));
  B = await loadTree('base', makeTree(root, 'base', [SALT, ...READ_BACK]));
  N = await loadTree('branch', makeTree(root, 'branch', [SALT]));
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
  out({ kind: 'start', shard, shards, sources: mine.length, salts: SALTS.length });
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
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2p4bt-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
