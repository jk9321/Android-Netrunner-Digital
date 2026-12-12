/**
 * Level-up step 2 feasibility test, stage A0 (plan: https://claude.ai/artifact/Rm5wLVUzXc32VE3PCS46M8 rev 2.1, approved
 * by Jeff 12-12). Measurement only: nothing under src/ changes and nothing merges (branch ai-value-net-feas).
 *
 * Self-play games (today's AI both sides) on fresh seeds, every board logged at the points where a net would judge it
 * in play, with the game's result as the label:
 *  - C1: a Corp line end. The Corp chose END_TURN (action phase over); its discard is applied as turnPlanner.ts
 *    discardStep would (hand and Archives taken from the board after the real discard; the rest from before END_TURN).
 *  - C2: a reply-sample end. The first step after the Runner's turn hands back to the Corp, not in a run (the stop test of
 *    runnerReply.ts replySampled).
 *  - R1, R2: the Runner mirrors (the Runner's END_TURN with its discard; the first step the Corp hands back).
 * Every board carries the Corp-view and Runner-view inputs (encode.ts), evaluate for each side read as the planner's
 * leaf reads it (encode.ts leafRead: the side's decision view, its decision frame, the leaves frame, frozen) with its parts,
 * and the critic copies. The game's result is on the game's record.
 *
 * Two trees, copies of this checkout's src: `fx` (two read-only exports added: turnPlanner.ts leafValue and an evaluate
 * parts reader) plays and is read; `plain` (unchanged) replays every CONTROL_EVERY-th deal, which must match exactly
 * (steps, turns, winner, score, per-turn credits; RULE-SCRIPT-RULES). A mismatched deal ships no boards.
 *
 *   ARGS="POOL=std,batch GAMES=5 MAX_GAMES=2000 SEED_BASE=7000000" SHARD=0/256 OUT_DIR=/tmp/a0 npx vite-node scripts/value-net-feas/collect.ts
 *   POOL (std, batch), GAMES per pairing, MAX_GAMES (first N deals, game-major), SEED_BASE (fresh: 7,000,000; the batch
 *   pool's seeds are offset by 500,000), CONTROL_EVERY (8; 0 none), MAX_STEPS (20000), MAX_MS (a shard's wall budget),
 *   DEALS=seed,..., LIMIT (deals a shard).
 * Output: stdout, one JSON line a deal; OUT_DIR/games-<shard>.ndjson.gz, one JSON line a game: { g, pool, seed, corp,
 * runner, result, profile: {corp, runner}, boards: [[kind, turn, active, evC, partsC, evR, partsR, encC, encR, crNow, crFut, ms]] }.
 * Feature names: OUT_DIR/names.json (written by every shard; identical).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import type { GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { STANDARD_HELD_OUT, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { Encoder, type Loaded } from '../../src/ai/valueNet/encode';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/value-net-feas', String(shard));
const POOLS = (process.env.POOL ?? 'std,batch').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const MAX_GAMES = Number(process.env.MAX_GAMES ?? Infinity);
const SEED_BASE = Number(process.env.SEED_BASE ?? 7000000);
const CONTROL_EVERY = Number(process.env.CONTROL_EVERY ?? 8);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 20000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const LIMIT = Number(process.env.LIMIT ?? Infinity);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const OUT_DIR = process.env.OUT_DIR ?? '';
const NETCHECK = !!process.env.NETCHECK;
function netRead(t: Loaded, board: GameState, knownIds: string[], kind: 0 | 1): number {
  const { pricing: Pr, planner: PL, hv } = t;
  return Pr.agentDecision('corp', () => {
    const view: GameState = PL.corpDecisionView(board);
    return hv.inDecision(view, 'corp', () =>
      Pr.withPricing({ known: { ...Pr.pricing().known, corp: Pr.valueSet(view.corp.hq.map((c: any) => c.instanceId).filter((id: string) => knownIds.includes(id))) } }, () =>
        Pr.withPricing({ frozen: true, decisionSeed: PL.decisionSeedFor(board, 'corp') }, () => t.net.netCorpWin(view, kind)),
      ),
    );
  });
}
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;

// ------------------------------------------------------------------------------------------------ the fx tree
type Patch = [file: string, at: string, to: string];
const PATCHES: Patch[] = [['ai/turnPlanner.ts', `\nfunction leafValue(state: GameState, side: SideCode): number {`, `\nexport function leafValue(state: GameState, side: SideCode): number {`]];
/** sideStrength's terms in its order (evaluate.ts), read only: the parts of one evaluate. */
const SIDE_PARTS = `
export function __fxSideParts(state: GameState, side: SideCode, viewer: SideCode): number[] {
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

async function load(dir: string): Promise<Loaded> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = [
    'ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts',
    'ai/evaluate.ts', 'ai/hiddenPool.ts', 'ai/runnerReply.ts', 'ai/turnPlanner.ts', 'ai/pricing.ts', 'ai/runs.ts', 'ai/synergyTags.ts', 'core/engine/helpers.ts',
    ...(NETCHECK ? ['ai/valueNet/net.ts'] : []),
  ];
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, evaluate, hidden, reply, planner, pricing, runs, syn, helpers, net] = mods;
  return {
    ai, po, core, decks, hv, evaluate, hidden, reply, planner, pricing, runs, syn, helpers, net,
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

// ------------------------------------------------------------------------------------------------ the deals
type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const pools: Record<string, DeckList[]> = { batch: ALL_DECKS, std: STANDARD_POOL_DECKS };
  const list: Deal[] = [];
  // Game-major across pools: every pairing's game 0 first, then game 1, ... (MAX_GAMES cuts whole rounds first)
  for (let g = 0; g < GAMES; g++)
    for (const pool of POOLS) {
      const decks = pools[pool];
      if (!decks) throw new Error(`unknown pool ${pool}`);
      let pairing = 0;
      for (const c of decks.filter(d => d.side === 'corp'))
        for (const r of decks.filter(d => d.side === 'runner')) {
          pairing++;
          const seed = SEED_BASE + (pool === 'batch' ? 500000 : 0) + (pairing - 1) * Math.max(10, GAMES) + g + 1;
          list.push({ pool, seed, c, r });
        }
    }
  const cut = list.slice(0, Math.min(list.length, MAX_GAMES));
  return ONLY.length ? cut.filter(d => ONLY.includes(d.seed)) : cut;
}

// ------------------------------------------------------------------------------------------------ playing
type Pending = { kind: 'C1' | 'R1'; side: 'corp' | 'runner'; board: GameState };
function playDeal(t: Loaded, d: Deal, collect: boolean) {
  t.clear();
  const agents: Record<'corp' | 'runner', any> = { corp: t.ai.createAgent('corp', 'normal'), runner: t.ai.createAgent('runner', 'normal') };
  const setup = t.decks.deckGameSetup(d.seed, d.c, d.r);
  const enc = collect ? new Encoder(t, setup.corpDeck, setup.runnerDeck) : null;
  const boards: unknown[] = [];
  let pending: Pending | null = null;
  // The HQ (grip) the side knew at its turn's first main-phase decision: the mask a line from that decision prices with
  const known: Record<'corp' | 'runner', { turn: number; ids: string[] }> = { corp: { turn: -1, ids: [] }, runner: { turn: -1, ids: [] } };
  let encMs = 0;
  const record = (kind: string, board: GameState) => {
    if (!enc || board.winner) return;
    const t0 = now();
    try {
      const row = enc.board(kind, board, known.corp.ids, known.runner.ids, agents.runner.memory);
      // NETCHECK=1 (a stage B check): the frozen net's probability on the Corp boards, read by valueNet/net.ts in A0's frame,
      // appended to the row; train.py --check-net compares it with the fit applied to the row's stored inputs
      if (NETCHECK && (kind === 'C1' || kind === 'C2')) row.push(netRead(t, board, known.corp.ids, kind === 'C1' ? 1 : 0));
      boards.push(row);
    } catch (e) {
      enc.errors.push(`${kind} T${board.turnNumber}: ${(e as Error).message.slice(0, 160)}`);
    }
    encMs += now() - t0;
  };
  if (collect)
    for (const side of ['corp', 'runner'] as const) {
      const agent = agents[side];
      const f = agent.chooseAction;
      agent.chooseAction = (s: GameState, ...rest: unknown[]) => {
        const main = s.activePlayer === side && !s.activeRun && !t.core.activePrompt(s);
        const hand = side === 'corp' ? s.corp.hq : s.runner.grip;
        if (main && known[side].turn !== s.turnNumber) known[side] = { turn: s.turnNumber, ids: hand.map((c: any) => c.instanceId) };
        const a = f.call(agent, s, ...rest);
        if (main && a?.type === 'END_TURN') pending = { kind: side === 'corp' ? 'C1' : 'R1', side, board: s };
        return a;
      };
    }
  const g = new t.po.GameRunner(t.core.createInitialGameState(setup), agents);
  let steps = 0;
  let error: string | null = null;
  let lastTurn = -1;
  const credits: number[] = [];
  const saw = { corp: false, runner: false };
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) {
      steps++;
      const s: GameState = g.state;
      if (s.turnNumber !== lastTurn) {
        lastTurn = s.turnNumber;
        credits.push(s.corp.credits);
      }
      if (!collect) continue;
      if (pending) {
        const p: Pending = pending;
        const prompt = t.core.activePrompt(s);
        if (!(prompt && prompt.kind === 'discard' && prompt.side === p.side && !s.winner)) {
          pending = null;
          // turnPlanner.ts discardStep: over the hand limit, the hand and discard pile after the discard, the rest before END_TURN
          const b = p.board;
          const over = (p.side === 'corp' ? b.corp.hq.length : b.runner.grip.length) > Math.max(0, t.core.maxHandSize(b, p.side));
          const board = !over || s.winner ? b : p.side === 'corp' ? { ...b, corp: { ...b.corp, hq: s.corp.hq, archives: s.corp.archives } } : { ...b, runner: { ...b.runner, grip: s.runner.grip, heap: s.runner.heap } };
          record(p.kind, board);
        }
      }
      // runnerReply.ts replySampled's stop: the first step, not in a run, where the other side is active again
      if (s.activePlayer === 'runner') {
        if (saw.corp && !s.activeRun) {
          record('R2', s);
          saw.corp = false;
        }
        saw.runner = true;
      } else if (s.activePlayer === 'corp') {
        if (saw.runner && !s.activeRun) {
          record('C2', s);
          saw.runner = false;
        }
        saw.corp = true;
      }
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const wall = now() - t0;
  const st: GameState = g.state;
  return {
    rec: {
      pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: st.turnNumber, winner: st.winner ?? null, reason: st.winReason ?? null,
      score: [st.corp.score, st.runner.score], cut: !st.winner && !error ? (steps >= MAX_STEPS ? 'steps' : 'stalled') : null, error, wall: r1(wall), encMs: r1(encMs),
    },
    credits, boards, enc,
  };
}

let gz: ReturnType<typeof createGzip> | null = null;

async function main() {
  const fxDir = makeTree('fx', true);
  const plainDir = makeTree('plain', false);
  const T = await load(fxDir);
  const P = await load(plainDir);
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true });
    gz = createGzip({ level: 9 });
    gz.pipe(createWriteStream(join(OUT_DIR, `games-${shard}.ndjson.gz`)));
  }
  out({ kind: 'start', shard, shards, pools: POOLS, games: GAMES, maxGames: MAX_GAMES, seedBase: SEED_BASE, heldOut: STANDARD_HELD_OUT });
  let i = 0;
  let namesWritten = false;
  for (const [k, d] of deals().entries()) {
    if (k % shards !== shard) continue;
    if (i >= LIMIT || Date.now() - started > MAX_MS) break;
    const control = CONTROL_EVERY > 0 && i % CONTROL_EVERY === 0;
    // Alternate which arm plays first, so warm-up favours neither
    const order = control ? (i % (2 * CONTROL_EVERY) === 0 ? ['fx', 'plain'] : ['plain', 'fx']) : ['fx'];
    i++;
    const recs: Record<string, ReturnType<typeof playDeal> | undefined> = {};
    for (const arm of order) {
      try {
        recs[arm] = arm === 'fx' ? playDeal(T, d, true) : playDeal(P, d, false);
      } catch (e) {
        out({ kind: 'error', arm, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
      }
    }
    const fx = recs.fx;
    if (!fx) continue;
    let same: boolean | null = null;
    if (recs.plain) {
      const a = recs.plain.rec;
      const b = fx.rec;
      same = a.steps === b.steps && a.T === b.T && a.winner === b.winner && JSON.stringify(a.score) === JSON.stringify(b.score) && JSON.stringify(recs.plain.credits) === JSON.stringify(fx.credits) && a.error === b.error;
    }
    const enc = fx.enc!;
    if (OUT_DIR && !namesWritten && enc.names) {
      writeFileSync(join(OUT_DIR, 'names.json'), JSON.stringify(enc.names));
      namesWritten = true;
    }
    // A deal whose control differs ships no boards (RULE-SCRIPT-RULES)
    if (gz && same !== false) {
      const game = { g: d.seed, ...fx.rec, profile: enc.profiles(), boards: fx.boards };
      gz.write(JSON.stringify(game) + '\n');
      gz.flush();
    }
    out({
      kind: 'deal', ...fx.rec, boards: fx.boards.length, encErrors: enc.errors.length, encFirstError: enc.errors[0], groupMs: enc.groupMs(),
      ...(recs.plain ? { control: { same, wall: recs.plain.rec.wall, steps: recs.plain.rec.steps, T: recs.plain.rec.T, winner: recs.plain.rec.winner } } : {}),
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
