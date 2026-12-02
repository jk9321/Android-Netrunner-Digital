/**
 * Play identity for the set-prep run/turn flags (brief netrunner-ai/set-prep/flags-brief.md rev 1, "Bars"; red team
 * flags-redteam.md B1). Measurement only.
 *
 * Two trees, each its own module graph (runner-rework/facts-trees.ts loadTree): parent = BASE's src from git, tip = this
 * checkout's src. Unlike the U8 lockstep, each tree plays with ITS OWN engine and agents, so the tip's engine resolves
 * every step and the tip's AI reads tip-shaped boards (B1a, B1b).
 *   batch, nrdb: both trees play the same deal (Normal v Normal) step by step side by side. After every step the new
 *     log lines must match; every CHECK_EVERY steps and at the end the whole state must match once the parent's is
 *     brought to today's shape by the tip's migrateState (canonical JSON, keys sorted). The first difference ends the
 *     deal and is reported. Time: each tree's g.step() time, the order of the two alternating step by step.
 *   human: the human-game files replayed move by move in each tree (the parent reads BASE's copy of the file, the tip
 *     today's rewritten one); the same log and state checks, and at every board where a side acts each tree's fresh
 *     Normal agent answers on its own tree's board (picks compared; time summed).
 * Bar: 0 differing deals (log, state or pick), both sides, every pool; time within +-1% (tip vs parent, summed).
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/set-prep/flags-identity.ts
 *   SHARD=0/64 npx vite-node scripts/set-prep/flags-identity.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/set-prep/flags-identity-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/flags-identity', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const CHECK_EVERY = Number(process.env.CHECK_EVERY ?? 25);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type T2 = Tree & { migrate?: (s: any) => any };

/** JSON with object keys sorted (the migrated parent puts runFlags where the tip's run puts it, or not). */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v as object)
      .filter(k => (v as any)[k] !== undefined)
      .sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
const pickKey = (a: unknown): string => {
  const x = a as any;
  if (x?.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x ?? null);
};
const logText = (s: GameState, from: number) => s.log.slice(from).map(l => `${l.player}|${l.message}`);

function trees(): { parent: string; tip: string } {
  rmSync(root, { recursive: true, force: true });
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
  const dirs = { parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true });
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<'parent' | 'tip', T2> = {} as any;
  for (const n of ['parent', 'tip'] as const) T[n] = await loadTree(n, dirs[n]);
  T.tip.migrate = (await import(/* @vite-ignore */ join(dirs.tip, 'src/core/migrateState.ts'))).migrateState;
  const same = (p: GameState, t: GameState) => canon(T.tip.migrate!(p)) === canon(t);

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human')) {
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
    for (const f of EXTRA_HUMAN) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: 82, file: f });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, sources: mine.length, loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const ms = { parent: 0, tip: 0 };
      let diff: Record<string, unknown> | null = null;
      let step = 0;
      let picks = 0;
      let checks = 0;
      let end: { T: number; winner: string | null } = { T: 0, winner: null };
      let illegalAt: number | null = null;

      const compare = (p: GameState, t: GameState, logFrom: number, full: boolean) => {
        const lp = logText(p, logFrom);
        const lt = logText(t, logFrom);
        if (lp.join('\n') !== lt.join('\n')) return { what: 'log', step, T: p.turnNumber, parent: lp.slice(0, 6), tip: lt.slice(0, 6) };
        if (full) {
          checks++;
          if (!same(p, t)) return { what: 'state', step, T: p.turnNumber, run: p.activeRun ? `${p.activeRun.server}/${p.activeRun.phase}` : null };
        }
        return null;
      };

      if (source.pool !== 'human') {
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        const g: Record<'parent' | 'tip', any> = {} as any;
        for (const n of ['parent', 'tip'] as const) {
          T[n].clear();
          const agents = { corp: T[n].createAgent('corp', 'normal'), runner: T[n].createAgent('runner', 'normal') };
          g[n] = new T[n].GameRunner(T[n].core.createInitialGameState(T[n].decks.deckGameSetup(source.seed, c, r)), agents);
        }
        diff = compare(g.parent.state, g.tip.state, 0, true);
        for (step = 0; !diff && step < MAX_STEPS && !g.parent.state.winner; step++) {
          if (elapsed() > MAX_MIN) break;
          const logFrom = g.parent.state.log.length;
          const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
          const more: Record<string, boolean> = {};
          for (const n of order) {
            const t0 = performance.now();
            more[n] = g[n].step();
            ms[n] += performance.now() - t0;
          }
          if (more.parent !== more.tip) diff = { what: 'step', step, parentMore: more.parent, tipMore: more.tip };
          diff ??= compare(g.parent.state, g.tip.state, logFrom, step % CHECK_EVERY === 0 || !more.parent || !!g.parent.state.winner);
          if (!more.parent) break;
        }
        if (!diff) diff = compare(g.parent.state, g.tip.state, g.parent.state.log.length, true);
        end = { T: g.parent.state.turnNumber, winner: g.parent.state.winner ?? null };
      } else {
        // The parent reads BASE's copy of the file (the old shape), the tip today's
        const tipReport = JSON.parse(readFileSync(source.file!, 'utf8'));
        let parentReport = tipReport;
        try {
          parentReport = JSON.parse(execSync(`git show ${BASE}:${source.file}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
        } catch {
          // a file added after BASE: the parent reads it as it is
        }
        const startOf = (n: 'parent' | 'tip', report: any): GameState => {
          const core = T[n].core;
          let s: GameState = core.createInitialGameState(T[n].decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
          if (report.startStops) s = { ...s, stops: report.startStops };
          if (report.startsAt === 'state') s = structuredClone(report.state);
          return s;
        };
        const s = { parent: startOf('parent', parentReport), tip: startOf('tip', tipReport) };
        diff = compare(s.parent, s.tip, 0, true);
        const moves = (tipReport.moves ?? []) as GameAction[];
        for (step = 0; !diff && step < Math.min(moves.length, MAX_STEPS); step++) {
          if (elapsed() > MAX_MIN) break;
          const side = T.parent.core.actingSide(s.parent) as Side | null;
          if (side && !s.parent.winner) {
            const pick: Record<string, string> = {};
            const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
            for (const n of order) {
              T[n].clear();
              const agent = T[n].createAgent(side, 'normal');
              const board = structuredClone(s[n]);
              const t0 = performance.now();
              pick[n] = pickKey(agent.chooseAction(board));
              ms[n] += performance.now() - t0;
            }
            picks++;
            if (pick.parent !== pick.tip) diff = { what: 'pick', step, T: s.parent.turnNumber, side, parent: pick.parent.slice(0, 200), tip: pick.tip.slice(0, 200) };
          }
          if (diff) break;
          const logFrom = s.parent.log.length;
          // A file whose last moves no longer apply (the engine changed since it was saved): both trees must refuse the
          // same move with the same message, and the replay ends there
          const run = (n: 'parent' | 'tip') => {
            try {
              s[n] = T[n].core.executeAction(s[n], moves[step]);
              return '';
            } catch (e) {
              return String((e as Error)?.message ?? e);
            }
          };
          const refused = { parent: run('parent'), tip: run('tip') };
          if (refused.parent !== refused.tip) diff = { what: 'refused', step, parent: refused.parent, tip: refused.tip };
          if (refused.parent || diff) {
            illegalAt = refused.parent ? step : null;
            break;
          }
          diff = compare(s.parent, s.tip, logFrom, step % CHECK_EVERY === 0 || step === moves.length - 1);
        }
        end = { T: s.parent.turnNumber, winner: s.parent.winner ?? null };
      }
      out({ kind: 'deal', pool: source.pool, seed: source.seed, ...(source.file ? { file: source.file } : {}), steps: step, ...end, picks, checks, ...(illegalAt !== null && { illegalAt }), parentMs: Math.round(ms.parent), tipMs: Math.round(ms.tip), late: elapsed() > MAX_MIN, diff });
    } catch (e) {
      out({ kind: 'error', pool: source.pool, seed: source.seed, file: source.file, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
