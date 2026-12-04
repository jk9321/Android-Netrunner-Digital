/**
 * Untangle U3-del bar 3 (brief u3-quiet-overrides-deleted.md rev 1 items 4 and 7): the named reads beside the strength
 * pair, from whole games on two trees: `base` (BASE from git, the branch's parent) and `branch` (this checkout's src),
 * each played by GameRunner, Normal v Normal, on the same deals (paired by deal, the deal the unit of every SE). Both
 * trees carry untangle/u3-hooks.ts, so the base's deciding Corp reports where moneyPick, tagFirst or the post-pick veto
 * changed its click (and the turn). Measurement only; nothing in src.
 *
 * MID=<full sha> adds a third tree, `mid` (git archive), so one run also reads the last commit alone (branch - mid: the
 * veto's commit, brief item 7's held-line gate) beside the whole branch (branch - base).
 *
 * Per game and tree:
 *  - econ operations played (a Corp PLAY_OPERATION_OR_EVENT of a card whose AI entry gives econ), per Corp turn, and on
 *    the turns where the base's moneyPick fired (the branch read on the same turn numbers);
 *  - resource trashes with the Runner tagged, and the alarms (scripts/alarms.ts: tag not used, payable tag not used,
 *    went broke, stayed broke);
 *  - the deciding Corp's held two-turn agenda lines (its memory's heldLine, read after every step; asset lines apart):
 *    begun, finished (the agenda in the Corp's score area when the line ends), stolen (in the Runner's), dropped (else);
 *  - winner, points, the base's fires by kind.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u3-reads.ts -- BASE=<full sha> [MID=<full sha>] POOL=batch,nrdb GAMES=3
 *   ARGS="BASE=<sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/untangle/u3-reads.ts
 * Summed by scripts/archive/untangle/u3-reads-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
// The checkout's whole AI, so the alarms' own reads find corpPorts filled (the trees load their own copies)
import '../../../src/ai';
import { AlarmTracker } from '../../alarms';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { applyPatches } from '../../runner-rework/core-hooks';
import { U3_HOOKS } from '../../untangle/u3-hooks';
import { dealsOf, readArgs, type Deal } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const MID = process.env.MID ?? '';
if (MID && !/^[0-9a-f]{40}$/.test(MID)) throw new Error('MID must be a full sha');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean);
const GAMES = Number(process.env.GAMES ?? 1);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u3-reads', String(shard));
const G = globalThis as any;
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Name = 'base' | 'branch' | 'mid';
const NAMES: Name[] = MID ? ['base', 'mid', 'branch'] : ['base', 'branch'];
const SHA: Partial<Record<Name, string>> = { base: BASE, mid: MID };

function makeTrees(): Record<Name, string> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const sha of [BASE, MID].filter(Boolean))
    for (let tries = 0; ; tries++) {
      try {
        execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
        break;
      } catch {
        try {
          execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
        } catch (e) {
          if (tries >= 8) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
        }
      }
    }
  const dirs = {} as Record<Name, string>;
  for (const name of NAMES) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    if (name === 'branch') cpSync('src', join(dir, 'src'), { recursive: true });
    else execSync(`git archive ${SHA[name]} src | tar -x -C ${dir}`);
    applyPatches(dir, U3_HOOKS, `fires ${name}`, p => readFileSync(p, 'utf8'), (p, t) => writeFileSync(p, t));
    dirs[name] = dir;
  }
  return dirs;
}

const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
function dealStateOf(t: Tree, d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r));
}

type Line = { agendaId: string; kind: string; turn: number };
function play(t: Tree, econ: (s: GameState, id: string) => boolean, d: Deal) {
  t.clear();
  const corp = t.createAgent('corp', 'normal');
  const g = new t.GameRunner(dealStateOf(t, d), { corp, runner: t.createAgent('runner', 'normal') });
  const fires: Record<string, number> = {};
  const fireTurns: Record<string, number[]> = {};
  let turnNow = 0;
  G.__lkFire = (counted: boolean, kind: string, a: unknown, b: unknown) => {
    if (!counted || !a || JSON.stringify(a) === JSON.stringify(b)) return;
    fires[kind] = (fires[kind] ?? 0) + 1;
    (fireTurns[kind] ??= []).push(turnNow);
  };
  const alarms = new AlarmTracker();
  const econByTurn: Record<number, number> = {};
  let corpTurns = 0;
  let lastCorpTurn = -1;
  let tagTrash = 0;
  const held = { begun: 0, finished: 0, stolen: 0, dropped: 0, asset: 0 };
  let line: Line | null = null;
  const close = (s: GameState) => {
    if (!line) return;
    if (line.kind === 'asset') return void (line = null);
    if (s.corp.scoreArea.some(c => c.instanceId === line!.agendaId)) held.finished++;
    else if (s.runner.scoreArea.some(c => c.instanceId === line!.agendaId)) held.stolen++;
    else held.dropped++;
    line = null;
  };
  try {
    for (let n = 0; n < 4000; n++) {
      const s: GameState = g.state;
      turnNow = s.turnNumber;
      if (s.activePlayer === 'corp' && s.turnNumber !== lastCorpTurn) {
        corpTurns++;
        lastCorpTurn = s.turnNumber;
      }
      if (!g.step()) break;
      alarms.step(s, g.state, g.last ?? undefined);
      const a: GameAction | null = g.last ?? null;
      const corpActed = !!a && (a as any).player === 'corp';
      if (corpActed && a!.type === 'PLAY_OPERATION_OR_EVENT' && econ(s, (a as any).cardInstanceId)) econByTurn[s.turnNumber] = (econByTurn[s.turnNumber] ?? 0) + 1;
      if (corpActed && a!.type === 'TRASH_RESOURCE' && s.runner.tags > 0) tagTrash++;
      const h = corp.memory?.heldLine ?? null;
      // agendaId names the asset on an asset line (corp/lines.ts TwoTurnLine)
      const id: string | null = h ? h.line.agendaId : null;
      if (line && id !== line.agendaId) close(g.state);
      if (id && !line) {
        line = { agendaId: id, kind: h.line.kind ?? 'agenda', turn: g.state.turnNumber };
        if (line.kind === 'asset') held.asset++;
        else held.begun++;
      }
    }
    close(g.state);
  } finally {
    G.__lkFire = undefined;
  }
  (alarms as any).done?.(g.state);
  const al: Record<string, number> = {};
  for (const x of alarms.alarms) al[x.kind] = (al[x.kind] ?? 0) + 1;
  const st = g.state as GameState;
  return {
    winner: st.winner ?? null,
    T: st.turnNumber,
    cs: st.corp.score,
    rs: st.runner.score,
    corpTurns,
    econ: Object.values(econByTurn).reduce((x, y) => x + y, 0),
    econByTurn,
    tagTrash,
    tagTurns: alarms.tagTurns,
    alarms: al,
    held,
    fires,
    fireTurns,
  };
}

async function main() {
  const dirs = makeTrees();
  const T = {} as Record<Name, Tree>;
  const econOf = {} as Record<Name, (s: GameState, id: string) => boolean>;
  for (const n of NAMES) {
    T[n] = await loadTree(n, dirs[n]);
    const syn = await import(/* @vite-ignore */ join(dirs[n], 'src', 'ai/synergyTags.ts'));
    const core = T[n].core;
    econOf[n] = (s, id) => {
      const c = s.corp.hq.find(x => x.instanceId === id);
      return !!c && (syn.cardSynergy(core.cardDef(c)).gives?.econ ?? 0) > 0;
    };
  }
  const base = dealsOf(POOLS, []);
  const deals = base.flatMap(x => Array.from({ length: GAMES }, (_, k) => ({ pool: x.pool, d: { ...x.d, seed: x.d.seed + k } }))).filter(x => !ONLY.length || ONLY.includes(String(x.d.seed)));
  for (const [k, { pool, d }] of deals.entries()) {
    if (k % shards !== shard) continue;
    const t0 = performance.now();
    const res = {} as Record<Name, unknown>;
    // Order rotated, so no tree is always first
    for (const n of k % 2 ? [...NAMES].reverse() : NAMES) {
      try {
        res[n] = play(T[n], econOf[n], d);
      } catch (e) {
        res[n] = { err: String(e).slice(0, 200) };
      }
    }
    out({ kind: 'deal', pool, seed: d.seed, decks: `${d.corpDeck} v ${d.runnerDeck}`, ...res, ms: Math.round(performance.now() - t0) });
  }
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
