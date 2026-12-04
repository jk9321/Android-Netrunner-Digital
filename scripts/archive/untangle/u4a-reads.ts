/**
 * Untangle U4a named reads (brief netrunner-ai/untangle/briefs/u4a-placement-debt-split.md rev 1, "Named reads" and the
 * rev 1 additions; red team adversarial/2026-12-01-u4a M4, M6, M8), from whole games on three trees: `base` (BASE from
 * git, the parent beta), `mid` (MID, commit 1) and `branch` (this checkout's src), each played by GameRunner, Normal v
 * Normal, on the same deals (paired by deal, the deal the unit of every SE). Measurement only; nothing in src.
 *
 * Per game and tree, read from the states before and after each step (rules 8.5.6a, 8.5.7, 7.3.2):
 *  - Corp installs from HQ into a remote root that holds a card: an agenda over an asset (rezzed or not), an agenda or
 *    an asset over an agenda (advanced or not); the agendas the Corp's own installs sent to Archives (bar: 0 on mid and
 *    branch, B9a) and the assets they sent there;
 *  - asset installs: econ (assetCover's test) and non-econ, each bare (no ice on the server after the install) or iced;
 *  - Corp assets trashed by the Runner (an installed asset to Archives on a step that is not a Corp install);
 *  - steals: from a remote, from Archives (a facedown agenda, and all), from HQ and R&D; remote steals within two Runner
 *    turns of an agenda installed over an asset (M6);
 *  - deck-outs (winReason) with the agendas the Corp held in HQ and in its remotes at the end (F157's read);
 *  - the playing Corp's diagnostics: playoutLine (assetFromPick, M8), assetCover's counts.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u4a-reads.ts -- BASE=<full sha> MID=<full sha> POOL=batch,nrdb GAMES=3
 *   ARGS="BASE=<sha> MID=<sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/untangle/u4a-reads.ts
 * Summed by scripts/archive/untangle/u4a-reads-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs, type Deal } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const MID = process.env.MID ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE) || !/^[0-9a-f]{40}$/.test(MID)) throw new Error('BASE=<full sha> and MID=<full sha> are required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean);
const GAMES = Number(process.env.GAMES ?? 1);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u4a-reads', String(shard));
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Name = 'base' | 'mid' | 'branch';
const NAMES: Name[] = ['base', 'mid', 'branch'];
const SHA: Partial<Record<Name, string>> = { base: BASE, mid: MID };

function makeTrees(): Record<Name, string> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const sha of [BASE, MID])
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

type Ext = { tree: Tree; diag: { installDiagnostics: () => any }; profileOf: (code: string) => any };
function play(x: Ext, d: Deal) {
  const t = x.tree;
  t.clear();
  const core = t.core;
  const diag = x.diag.installDiagnostics();
  const typeOf = (c: any) => core.cardDef(c).type_code as string;
  const isEcon = (c: any) => {
    const p = typeOf(c) === 'asset' ? x.profileOf(c.cardCode) : undefined;
    return !!p && p.pay > 0 && p.load > (core.cardDef(c).cost ?? 0);
  };
  const g = new t.GameRunner(dealStateOf(t, d), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
  const r: Record<string, number> = {};
  const inc = (k: string, by = 1) => void (r[k] = (r[k] ?? 0) + by);
  const where = (s: GameState) => {
    const m = new Map<string, { server: string; remote: boolean; c: any }>();
    for (const v of Object.values(s.corp.servers)) for (const c of v.root) m.set(c.instanceId, { server: v.id, remote: v.isRemote, c });
    return m;
  };
  /** Agendas installed over an asset: id and the Runner turn count at the install (M6). */
  const overAsset = new Map<string, number>();
  let runnerTurns = 0;
  let lastRunnerTurn = -1;
  for (let n = 0; n < 4000; n++) {
    const s: GameState = g.state;
    if (s.activePlayer === 'runner' && s.turnNumber !== lastRunnerTurn) {
      runnerTurns++;
      lastRunnerTurn = s.turnNumber;
    }
    const before = where(s);
    const fdArchives = new Set(s.corp.archives.faceDown.map(c => c.instanceId));
    const archivesAll = new Set([...s.corp.archives.faceDown, ...s.corp.archives.faceUp].map(c => c.instanceId));
    const hq = new Set(s.corp.hq.map(c => c.instanceId));
    const rd = new Set(s.corp.rd.map(c => c.instanceId));
    const stolen0 = new Set(s.runner.scoreArea.map(c => c.instanceId));
    if (!g.step()) break;
    const a: any = g.last ?? null;
    const s2: GameState = g.state;
    const after = where(s2);
    const inArchives2 = new Set([...s2.corp.archives.faceDown, ...s2.corp.archives.faceUp].map(c => c.instanceId));
    const corpInstall = a?.type === 'INSTALL_CARD' && a.player === 'corp' && hq.has(a.cardInstanceId);
    if (corpInstall) {
      const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId)!;
      const ct = typeOf(card);
      const server = !a.asNewRemote && a.targetServerId ? s.corp.servers[a.targetServerId] : null;
      const rootCards = server && (ct === 'agenda' || ct === 'asset') ? server.root.filter(c => ['agenda', 'asset'].includes(typeOf(c))) : [];
      for (const c of rootCards) {
        const what = `${ct}Over${typeOf(c) === 'agenda' ? ((c.advancementCounters ?? 0) > 0 ? 'AdvAgenda' : 'Agenda') : c.isRezzed ? 'RezzedAsset' : 'Asset'}`;
        inc(what);
        if (ct === 'agenda' && typeOf(c) === 'asset') overAsset.set(card.instanceId, runnerTurns);
      }
      if (ct === 'asset') {
        const placed = after.get(card.instanceId);
        const iced = placed ? (s2.corp.servers[placed.server]?.ice.length ?? 0) > 0 : false;
        inc(`asset${isEcon(card) ? 'Econ' : 'Other'}${iced ? 'Iced' : 'Bare'}`);
      }
    }
    // Installed cards gone to Archives on this step: by the Corp's own install (8.5.6a) or else (a Runner trash, mostly)
    for (const [id, b] of before) {
      if (after.has(id) || !inArchives2.has(id) || archivesAll.has(id)) continue;
      const tc = typeOf(b.c);
      if (corpInstall) inc(tc === 'agenda' ? 'ownInstallTrashedAgenda' : tc === 'asset' ? 'ownInstallTrashedAsset' : 'ownInstallTrashedOther');
      else if (tc === 'asset' && (a?.player === 'runner' || s.activeRun || s2.activeRun)) inc('assetTrashedByRunner');
      else if (tc === 'asset') inc('assetToArchivesOther');
    }
    // Steals by where the agenda was
    for (const c of s2.runner.scoreArea) {
      if (stolen0.has(c.instanceId) || typeOf(c) !== 'agenda') continue;
      const b = before.get(c.instanceId);
      if (b?.remote) {
        inc('stealRemote');
        const at = overAsset.get(c.instanceId);
        if (at !== undefined && runnerTurns - at <= 2) inc('stealRemoteOverAsset2');
      } else if (b) inc('stealCentralRoot');
      else if (fdArchives.has(c.instanceId)) inc('stealArchivesFacedown');
      else if (archivesAll.has(c.instanceId)) inc('stealArchivesFaceup');
      else if (hq.has(c.instanceId)) inc('stealHq');
      else if (rd.has(c.instanceId)) inc('stealRd');
      else inc('stealOther');
    }
  }
  const st = g.state as GameState;
  const decked = /decked/i.test(st.winReason ?? '');
  const heldAgendas = decked ? st.corp.hq.filter(c => typeOf(c) === 'agenda').length + Object.values(st.corp.servers).flatMap(v => v.root).filter(c => typeOf(c) === 'agenda').length : 0;
  return {
    winner: st.winner ?? null,
    why: st.winReason ?? null,
    T: st.turnNumber,
    cs: st.corp.score,
    rs: st.runner.score,
    decked,
    heldAgendas,
    reads: r,
    playoutLine: { ...diag.playoutLine },
    assetCover: { ...diag.assetCover },
  };
}

async function main() {
  const dirs = makeTrees();
  const X = {} as Record<Name, Ext>;
  for (const n of NAMES) {
    const tree = await loadTree(n, dirs[n]);
    const diag = await import(/* @vite-ignore */ join(dirs[n], 'src/ai/diagnostics.ts'));
    const { profileOf } = await import(/* @vite-ignore */ join(dirs[n], 'src/ai/cardProfiles.ts'));
    X[n] = { tree, diag, profileOf };
  }
  const base = dealsOf(POOLS, []);
  const deals = base.flatMap(x => Array.from({ length: GAMES }, (_, k) => ({ pool: x.pool, d: { ...x.d, seed: x.d.seed + k } }))).filter(x => !ONLY.length || ONLY.includes(String(x.d.seed)));
  out({ kind: 'start', shard, shards, base: BASE, mid: MID, deals: deals.filter((_, k) => k % shards === shard).length });
  for (const [k, { pool, d }] of deals.entries()) {
    if (k % shards !== shard) continue;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    const t0 = performance.now();
    const res = {} as Record<Name, unknown>;
    const order = k % 3 === 0 ? NAMES : k % 3 === 1 ? ['mid', 'branch', 'base'] : ['branch', 'base', 'mid'];
    for (const n of order as Name[]) {
      try {
        res[n] = play(X[n], d);
      } catch (e) {
        res[n] = { err: String((e as Error)?.stack ?? e).slice(0, 300) };
      }
    }
    out({ kind: 'deal', pool, seed: d.seed, decks: `${d.corpDeck} v ${d.runnerDeck}`, ...res, ms: Math.round(performance.now() - t0) });
  }
  out({ kind: 'end', shard, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
