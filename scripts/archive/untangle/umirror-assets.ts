/**
 * Untangle U-M build, commit 3's reads (coordinator 2026-12-01 09:40Z: "bare econ assets installed and trashed per game"):
 * whole games on two trees, `tip` (this checkout's src: B7, the asset line, deleted) and `debt` (DEBT=<full sha>, git
 * archive: commit 3 reverted and gated on plan.corpDebts.assetCover, on), each played by GameRunner, Normal v Normal, on
 * the same deals (paired by deal, the deal the unit of every SE). Measurement only; nothing in src.
 *
 * Per game and tree:
 *  - econ assets installed (a Corp INSTALL_CARD of an asset whose AI entry gives econ), and of those the bare ones (no ice
 *    on the server right after the install);
 *  - econ assets trashed by the Runner (an installed econ asset gone from the board in a Runner step or during a run), and
 *    of those the ones on a bare server at the time;
 *  - the deciding Corp's asset lines begun (its memory's heldLine of kind 'asset'; the tip should hold none);
 *  - winner, points, turns.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/umirror-assets.ts -- DEBT=<full sha> POOL=batch,nrdb GAMES=3
 *   ARGS="DEBT=<sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/untangle/umirror-assets.ts
 * Summed by scripts/archive/untangle/umirror-assets-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs, type Deal } from '../../untangle/trees';

readArgs();
const DEBT = process.env.DEBT ?? '';
if (!/^[0-9a-f]{40}$/.test(DEBT)) throw new Error('DEBT=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean);
const GAMES = Number(process.env.GAMES ?? 1);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror-assets', String(shard));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Name = 'tip' | 'debt';
const NAMES: Name[] = ['tip', 'debt'];

function makeTrees(): Record<Name, string> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${DEBT}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${DEBT}`, { stdio: 'ignore' });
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
    if (name === 'tip') cpSync('src', join(dir, 'src'), { recursive: true });
    else execSync(`git archive ${DEBT} src | tar -x -C ${dir}`);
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

/** Every installed econ asset: its id, its server, and whether that server has ice. */
function econAssets(core: any, econ: (code: any) => boolean, s: GameState): Map<string, { server: string; bare: boolean; code: string }> {
  const m = new Map<string, { server: string; bare: boolean; code: string }>();
  for (const v of Object.values(s.corp.servers))
    for (const c of v.root) {
      const def = core.cardDef(c);
      if (def.type_code === 'asset' && econ(def)) m.set(c.instanceId, { server: v.id, bare: v.ice.length === 0, code: def.title });
    }
  return m;
}

function play(t: Tree, econ: (def: any) => boolean, d: Deal) {
  t.clear();
  const corp = t.createAgent('corp', 'normal');
  const g = new t.GameRunner(dealStateOf(t, d), { corp, runner: t.createAgent('runner', 'normal') });
  const r = { installed: 0, installedBare: 0, trashed: 0, trashedBare: 0, selfGone: 0, assetLines: 0 };
  const titles: Record<string, number> = {};
  let lineId: string | null = null;
  for (let n = 0; n < 4000; n++) {
    const s: GameState = g.state;
    const before = econAssets(t.core, econ, s);
    if (!g.step()) break;
    const a: GameAction | null = g.last ?? null;
    const after = econAssets(t.core, econ, g.state);
    for (const [id, x] of after)
      if (!before.has(id) && a?.type === 'INSTALL_CARD' && (a as any).cardInstanceId === id) {
        r.installed++;
        if (x.bare) r.installedBare++;
      }
    for (const [id, x] of before)
      if (!after.has(id)) {
        // The Runner's step or a run in progress: the Runner trashed it (a self-trash such as an empty Nico Campaign is the Corp's)
        if ((a as any)?.player === 'runner' || s.run || g.state.run) {
          r.trashed++;
          if (x.bare) r.trashedBare++;
          titles[x.code] = (titles[x.code] ?? 0) + 1;
        } else r.selfGone++;
      }
    const h = corp.memory?.heldLine ?? null;
    const id: string | null = h && h.line.kind === 'asset' ? h.line.agendaId : null;
    if (id && id !== lineId) r.assetLines++;
    lineId = id;
  }
  const st = g.state as GameState;
  return { winner: st.winner ?? null, T: st.turnNumber, cs: st.corp.score, rs: st.runner.score, ...r, titles };
}

async function main() {
  const dirs = makeTrees();
  const T = {} as Record<Name, Tree>;
  const econOf = {} as Record<Name, (def: any) => boolean>;
  for (const n of NAMES) {
    T[n] = await loadTree(n, dirs[n]);
    const syn = await import(/* @vite-ignore */ join(dirs[n], 'src', 'ai/synergyTags.ts'));
    econOf[n] = def => (syn.cardSynergy(def).gives?.econ ?? 0) > 0;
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
