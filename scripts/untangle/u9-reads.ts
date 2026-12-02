/**
 * Untangle U9 step 0, ruling read (b) (untangle/u9/ruling-step0.md item 1b): arm A's moved Runner picks by the formula
 * that read runSuccess, and on the human files the pick agreement with the person on the moved boards. Scripts only.
 *
 * Trees as u9-lockstep.ts: `src` plays (never asked), `ctl` (READS hooks), `A` (ai-untangle-u9-arm-a's src from git,
 * ARM_A). Self-play (POOL batch, nrdb): at every Runner chooseAction of the source game, ctl and A are asked (the playing
 * agent's fields copied) in a seeded order. A moved pick is asked of ctl again with the stack read at every runSuccess
 * call: each caller (the first frame outside effectValues.ts) is named by its file and the card entry it sits in. One in
 * SAMPLE of the unmoved decisions that read runSuccess is named the same way (the base rate of each caller).
 * Human files (POOL human, the person playing the Runner, config.ai 'corp'): at each of the person's Runner decisions,
 * fresh ctl and A Runners (no memory) are asked; a moved board records both picks and the person's move.
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=200 ARM_A=<sha>" npx vite-node scripts/untangle/u9-reads.ts
 * Summed by scripts/untangle/u9-reads-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { dealsOf, key, readArgs } from './trees';
import { READS, copyFields, makeTree } from './u9-lib';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u9-reads', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const SAMPLE = Number(process.env.SAMPLE ?? 10);
const ARM_A = process.env.ARM_A ?? '9e0e3c343966c12a368c08ccbee2dbf42df8a0dc';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

function fetchSha(sha: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

async function main() {
  const src = await loadTree('src', makeTree(root, 'src', []).dir);
  const ctlDir = makeTree(root, 'ctl', READS).dir;
  const ctl = await loadTree('ctl', ctlDir);
  fetchSha(ARM_A);
  const from = join(root, 'git-A');
  rmSync(from, { recursive: true, force: true });
  mkdirSync(from, { recursive: true });
  execSync(`git archive ${ARM_A} src | tar -x -C ${from}`);
  const A = await loadTree('A', makeTree(root, 'A', READS, from).dir);
  const trees: Record<string, any> = { ctl, A };

  /** A caller frame "file:line" -> the file and the card entry it sits in. */
  const files = new Map<string, string[]>();
  const nameOf = (frame: string) => {
    const m = frame.match(/src\/(ai\/[^:]+\.ts):(\d+)/);
    if (!m) return frame.slice(0, 60);
    const [, file, lineS] = m;
    if (!files.has(file)) files.set(file, readFileSync(join(ctlDir, 'src', file), 'utf8').split('\n'));
    const lines = files.get(file)!;
    if (file.startsWith('ai/cards/'))
      for (let i = Number(lineS) - 1; i >= 0; i--) {
        const c = lines[i]?.match(/^ {2}'(\d{5})': \{/);
        if (c) return `${file.slice(9)}:${ctl.core.cardDef({ cardCode: c[1] })?.title ?? c[1]}`;
      }
    for (let i = Number(lineS) - 1; i >= 0; i--) {
      const f = lines[i]?.match(/^(?:export )?(?:function|const) (\w+)/);
      if (f) return `${file.slice(3)}:${f[1]}`;
    }
    return `${file}:${lineS}`;
  };
  /** Ask ctl with the callers of runSuccess named. */
  const callers = (fn: () => unknown): Record<string, number> => {
    const got: Record<string, number> = {};
    const lim = Error.stackTraceLimit;
    Error.stackTraceLimit = 14;
    G.__u9read = (x: string) => {
      if (x !== 'rs') return;
      const frames = (new Error().stack ?? '').split('\n').slice(2);
      const f = frames.find(l => /src\/ai\//.test(l) && !/effectValues\.ts/.test(l));
      const n = f ? nameOf(f) : 'unknown';
      got[n] = (got[n] ?? 0) + 1;
    };
    try {
      fn();
    } finally {
      G.__u9read = undefined;
      Error.stackTraceLimit = lim;
    }
    return got;
  };

  const deal = (pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) => {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    src.clear();
    const agents: any = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
    let step = 0;
    let dec = 0;
    let readN = 0;
    const moved: any[] = [];
    const base: Record<string, number> = {};
    let baseN = 0;
    const f = agents.runner.chooseAction.bind(agents.runner);
    agents.runner.chooseAction = (s: GameState) => {
      if ((Date.now() - started) / 60000 < MAX_MIN) {
        const order = (d.seed + step) % 2 ? ['ctl', 'A'] : ['A', 'ctl'];
        const picks: Record<string, string> = {};
        let read = 0;
        for (const n of order) {
          const t = trees[n];
          t.clear();
          const agent = copyFields(agents.runner, t.createAgent('runner', 'normal'));
          if (n === 'ctl') G.__u9read = (x: string) => x === 'rs' && read++;
          try {
            picks[n] = key(agent.chooseAction(structuredClone(s)));
          } finally {
            G.__u9read = undefined;
          }
        }
        dec++;
        if (read) readN++;
        const main = !s.activeRun && !s.pendingPrompts.length;
        if (picks.A !== picks.ctl) {
          ctl.clear();
          const who = callers(() => copyFields(agents.runner, ctl.createAgent('runner', 'normal')).chooseAction(structuredClone(s)));
          moved.push({ step, T: s.turnNumber, main, ctl: picks.ctl.slice(0, 120), A: picks.A.slice(0, 120), who });
        } else if (read && (d.seed + step) % SAMPLE === 0) {
          ctl.clear();
          const who = callers(() => copyFields(agents.runner, ctl.createAgent('runner', 'normal')).chooseAction(structuredClone(s)));
          baseN++;
          for (const k of Object.keys(who)) base[k] = (base[k] ?? 0) + 1;
        }
      }
      return f(s);
    };
    const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), agents);
    for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
    out({ k: 'deal', src: `${pool}:${d.seed}`, decisions: dec, read: readN, moved, base, baseN });
  };

  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (!report.moves?.length || report.config.ai !== 'corp') return;
    let s: GameState = src.core.createInitialGameState(src.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    const boards: any[] = [];
    let dec = 0;
    let agreeCtl = 0;
    let agreeA = 0;
    let i = 0;
    for (const move of report.moves as GameAction[]) {
      if (!s.winner && src.core.actingSide(s) === 'runner' && s.activePlayer === 'runner') {
        const picks: Record<string, string> = {};
        for (const n of ['ctl', 'A']) {
          trees[n].clear();
          try {
            picks[n] = key(trees[n].createAgent('runner', 'normal').chooseAction(structuredClone(s)));
          } catch (e) {
            picks[n] = `error ${(e as Error).message.slice(0, 60)}`;
          }
        }
        const p = key(move);
        dec++;
        if (picks.ctl === p) agreeCtl++;
        if (picks.A === p) agreeA++;
        if (picks.A !== picks.ctl) {
          ctl.clear();
          const who = callers(() => ctl.createAgent('runner', 'normal').chooseAction(structuredClone(s)));
          boards.push({ step: i, T: s.turnNumber, main: !s.activeRun && !s.pendingPrompts.length, person: p.slice(0, 120), ctl: picks.ctl.slice(0, 120), A: picks.A.slice(0, 120), who });
        }
      }
      try {
        s = src.core.executeAction(s, move);
        i++;
      } catch {
        break;
      }
    }
    out({ k: 'human', src: `human:${file.split('/').pop()}`, decisions: dec, agreeCtl, agreeA, moved: boards });
  };

  const sources: { name: string; run: () => void }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ name: `${pool}:${d.seed}`, run: () => deal(pool, d) });
  if (POOLS.includes('human')) {
    const dir = 'tests/fixtures/human-games';
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push({ name: `human:${f}`, run: () => human(join(dir, f)) });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ k: 'start', shard, shards, sources: mine.length });
  for (const x of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ k: 'cut', src: x.name });
      continue;
    }
    try {
      x.run();
    } catch (e) {
      out({ k: 'err', src: x.name, e: (e as Error).stack?.slice(0, 500) });
    }
  }
  out({ k: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
