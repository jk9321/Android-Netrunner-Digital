/**
 * Untangle U1w bar 4 (brief netrunner-ai/untangle/briefs/u1w-work-cap.md rev 1 item 9, rev 0 bar 4): what the cap costs,
 * per fire. Scripts only; measurement only.
 *
 * Units: the Corp main decisions where the cap fires on the tip's own games (step 0b's list, `u1w-fires.json`, written by
 * u1w-lockstep-sum.mjs --cap 85000 --fires: the decisions whose work on commit 1 reached the cap, on the tip's games), each with R re-deals. Per unit:
 *  - the deal is played on `control` (this checkout's src, the cap patched to infinity: the tip's games, bar 2 of commit
 *    1) up to the decision; the deciding Corp's held line is read there;
 *  - three picks, each a fresh Normal Corp with that held line on a copy of the board: `cap` (the arm tree, the cap at
 *    85,000), `unc` (the control tree), `lad` (the arm tree with the look-ahead off: corp/core's ladder first, what a
 *    capped decision with no eligible line plays; brief rev 1 item 9, M9);
 *  - each distinct pick is played on to the game's end from the board after it (the arm tree's fresh Normal agents both
 *    sides, the Corp holding its pick's held line). Re-deal r > 0: after the pick, the RNG reseeded from (seed, step, r),
 *    R&D shuffled by the engine's own shuffleRD (the Runner's and the Corp's R&D memories updated as for a shuffle,
 *    10.2.2b) and the stack shuffled: the same for every pick of the unit. Identical picks share one continuation.
 * Leaf: the Corp wins 1, the Runner 0, unfinished 0.5. Pairs cap-unc and cap-lad, summed by u1w-pairs-sum.mjs (mean ±
 * SE, by game; the 5 heaviest games apart).
 * Hidden information: every pick is asked through createAgent(...).chooseAction (its own view).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1w-pairs.ts -- R=8
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1w-pairs.ts -- R=8 R0=8   (a top-up: re-deals 8 to 15)
 *   ARGS="UNITS=0 R=1" npx vite-node scripts/archive/untangle/u1w-pairs.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { type Patch, applyPatches, dealsOf, key, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1w-pairs', String(shard));
const R = Number(process.env.R ?? 4);
/** The first re-deal index (a top-up run takes R0 = the last run's R0 + R, so its pairs are new deals). */
const R0 = Number(process.env.R0 ?? 0);
const ONLY = (process.env.UNITS ?? '').split(',').filter(Boolean).map(Number);
const MAX_CONT = Number(process.env.MAX_CONT ?? 4000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const NOCAP: Patch[] = [['ai/turnPlanner.ts', '  workCap: 85000,', '  workCap: Infinity,']];

type Fire = { pool: string; seed: number; step: number };
const FIRES: Fire[] = JSON.parse(readFileSync(process.env.FIRES ?? 'scripts/archive/untangle/u1w-fires.json', 'utf8'));

function trees(): { control: string; arm: string } {
  rmSync(root, { recursive: true, force: true });
  const control = join(root, 'control');
  const arm = join(root, 'arm');
  for (const d of [control, arm]) {
    mkdirSync(d, { recursive: true });
    cpSync('src', join(d, 'src'), { recursive: true });
  }
  applyPatches(control, NOCAP, 'tree control');
  return { control, arm };
}

/** A label of an action: its type and, for a card, its title and where it goes. */
function label(t: any, s: any, a: any): string {
  if (!a) return 'none';
  const id = a.cardInstanceId;
  const c = id ? t.core.findCardAnywhere(s, id) : null;
  const where = a.type === 'INSTALL_CARD' ? (a.asNewRemote ? '>new' : `>${a.targetServerId}`) : a.serverId ? `@${a.serverId}` : a.targetServerId ? `@${a.targetServerId}` : '';
  return c ? `${a.type} ${t.core.cardDef(c).title}${where}` : `${a.type}${where}`;
}

async function main() {
  const dirs = trees();
  const control = await loadTree('control', dirs.control);
  const arm = await loadTree('arm', dirs.arm);
  const diags = new Map<any, any>([
    [control, await import(/* @vite-ignore */ join(dirs.control, 'src', 'ai/diagnostics.ts'))],
    [arm, await import(/* @vite-ignore */ join(dirs.arm, 'src', 'ai/diagnostics.ts'))],
  ]);
  const rdk = await import(/* @vite-ignore */ join(dirs.arm, 'src', 'core/engine/rdKnowledge.ts'));
  const rng = await import(/* @vite-ignore */ join(dirs.arm, 'src', 'core/rng.ts'));
  const deals = dealsOf(['batch', 'nrdb'], []);
  const units = FIRES.flatMap((f, i) => Array.from({ length: R }, (_, r) => ({ ...f, i, r: R0 + r })));
  // Contiguous blocks, so a fire's re-deals share a shard and its board is played once
  const mine = units.filter((_, k) => (ONLY.length ? ONLY.includes(k) : Math.floor((k * shards) / units.length) === shard));
  out({ kind: 'start', shard, shards, fires: FIRES.length, R, units: units.length, mine: mine.length });

  // The board at the fire (control replays the tip's game), and the deciding Corp's held line there
  let cached: { k: string; s: any; held: any; T: number } | null = null;
  const boardAt = (f: Fire) => {
    const k = `${f.pool}:${f.seed}:${f.step}`;
    if (cached?.k === k) return cached;
    const d = deals.find(x => x.pool === f.pool && x.d.seed === f.seed)!.d;
    const c0 = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r0 = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    const t = control;
    t.clear();
    const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
    const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c0, r0)), agents);
    for (let step = 0; step < f.step && !g.state.winner; step++) if (!g.step()) break;
    cached = { k, s: g.state, held: structuredClone(agents.corp.memory?.heldLine ?? null), T: g.state.turnNumber };
    return cached;
  };

  // One pick: a fresh Normal Corp of tree t with the held line, on a copy (lookahead false: the ladder's first)
  const pick = (t: any, s: any, held: any, look = true) => {
    t.clear();
    const agent = t.createAgent('corp', 'normal');
    if (agent.memory) agent.memory.heldLine = structuredClone(held);
    const diag = diags.get(t);
    const sink = diag.installDiagnostics();
    let work: number | null = null;
    let capped: boolean | null = null;
    sink.onWork = (w: number, c: boolean) => {
      work = Math.round(w);
      capped = c;
    };
    const p = t.pricing;
    const off = { plan: { ...p.plan(), turnPlanner: { ...(p.plan().turnPlanner ?? {}), corp: false } } };
    const t0 = performance.now();
    try {
      const a = look ? agent.chooseAction(structuredClone(s)) : p.withPricing(off, () => agent.chooseAction(structuredClone(s)));
      return { a, k: key(a), ms: Math.round(performance.now() - t0), work, capped, held: structuredClone(agent.memory?.heldLine ?? null) };
    } finally {
      diag.installDiagnostics();
    }
  };

  // The game played on from the board after `a`, re-dealt by r
  const cont = (f: Fire & { r: number }, s0: any, a: any, held: any) => {
    const t = arm;
    t.clear();
    if (!t.core.isLegalAction(s0, a)) return { leaf: null, err: 'not legal' };
    let s = t.core.executeAction(structuredClone(s0), a);
    if (f.r > 0) {
      s = structuredClone(s);
      s.rng = rng.createRng((f.seed * 7919 + f.step * 104729 + f.r * 15485863) >>> 0);
      rdk.shuffleRD(s);
      rng.shuffleInPlace(s.rng, s.runner.stack);
    }
    const corp = t.createAgent('corp', 'normal');
    if (corp.memory) corp.memory.heldLine = structuredClone(held);
    const g = new t.GameRunner(s, { corp, runner: t.createAgent('runner', 'normal') });
    const t0 = performance.now();
    let n = 0;
    try {
      for (; n < MAX_CONT && !g.state.winner; n++) if (!g.step()) break;
    } catch (e) {
      return { leaf: null, err: (e as Error).message.slice(0, 120) };
    }
    const w = g.state.winner;
    return { leaf: w === 'corp' ? 1 : w === 'runner' ? 0 : 0.5, winner: w ?? null, T: g.state.turnNumber, cs: g.state.corp.score, rs: g.state.runner.score, steps: n, s: Math.round((performance.now() - t0) / 1000) };
  };

  for (const u of mine) {
    try {
      const { s, held, T } = boardAt(u);
      if (s.winner || !control.core.getLegalActions(s, 'corp').length) {
        out({ kind: 'error', ...u, error: 'no Corp decision at the step' });
        continue;
      }
      const picks = { cap: pick(arm, s, held), unc: pick(control, s, held), lad: pick(arm, s, held, false) };
      const conts: Record<string, any> = {};
      const byKey = new Map<string, any>();
      for (const [name, p] of Object.entries(picks)) {
        if (!byKey.has(p.k)) byKey.set(p.k, cont(u, s, p.a, p.held));
        conts[name] = byKey.get(p.k);
      }
      out({
        kind: 'pair',
        ...u,
        T,
        cs0: s.corp.score,
        rs0: s.runner.score,
        picks: Object.fromEntries(Object.entries(picks).map(([n, p]) => [n, { a: label(arm, s, p.a), ms: p.ms, work: p.work, capped: p.capped }])),
        same: { capUnc: picks.cap.k === picks.unc.k, capLad: picks.cap.k === picks.lad.k },
        conts,
      });
    } catch (e) {
      out({ kind: 'error', ...u, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
