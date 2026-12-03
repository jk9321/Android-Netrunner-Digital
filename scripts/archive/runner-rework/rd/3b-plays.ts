/**
 * R-D 3b reads (brief runner-rework/briefs/rd-2f-which-credits.md, 3b rev 1 bar; coordinator 2026-12-03 00:21Z): plays the
 * self-play deals Normal v Normal on two trees, BASE's src and TIP's src (full shas, from git), and counts per game the
 * Runner's plays of Jailbreak (30028) and Chain Reaction (36001), Jailbreak runs that succeed, and the time per decision
 * on each side. Each tree plays its own games (not lockstep): the reads are rates, compared tree to tree.
 *
 *   ARGS="BASE=<sha> TIP=<sha> POOL=nrdb DEALS=1611" npx vite-node scripts/archive/runner-rework/rd/3b-plays.ts
 *   SHARD=0/64 npx vite-node scripts/archive/runner-rework/rd/3b-plays.ts -- BASE=<sha> TIP=<sha> POOL=batch,nrdb
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { dealsOf, readArgs } from '../../../untangle/trees';

readArgs();
const SHAS = { base: process.env.BASE ?? '', tip: process.env.TIP ?? '' };
for (const v of Object.values(SHAS)) if (!/^[0-9a-f]{40}$/.test(v)) throw new Error('BASE and TIP: full shas');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const JAILBREAK = '30028';
const CHAIN_REACTION = '36001';
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

async function main() {
  const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rd-3b-plays', String(shard));
  rmSync(root, { recursive: true, force: true });
  const T: Record<string, any> = {};
  for (const [name, sha] of Object.entries(SHAS)) {
    // Four processes a runner fetch at once: retry with a stagger, as the lockstep does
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
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    execSync(`git archive ${sha} src | tar -x -C ${dir}`);
    const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
    T[name] = { core: await m('core/index.ts'), ai: await m('ai/index.ts'), playout: await m('ai/playout.ts'), decks: await m('data/decks.ts') };
  }
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  for (const { pool, d } of mine) {
    for (const name of ['base', 'tip'] as const) {
      try {
        const t = T[name];
        const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
        const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
        if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
        const ms = { corp: 0, runner: 0 };
        const n = { corp: 0, runner: 0 };
        const agents: Record<string, any> = {};
        for (const side of ['corp', 'runner'] as const) {
          const a = t.ai.createAgent(side, 'normal');
          const f = a.chooseAction.bind(a);
          a.chooseAction = (s: any) => {
            const t0 = performance.now();
            const x = f(s);
            ms[side] += performance.now() - t0;
            n[side]++;
            return x;
          };
          agents[side] = a;
        }
        const g = new t.playout.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
        const k = { jbPlays: 0, jbRunsWon: 0, crPlays: 0 };
        let step = 0;
        for (; step < MAX_STEPS && !g.state.winner; step++) {
          const s = g.state;
          if (!g.step()) break;
          const a: any = g.last;
          if (a?.type === 'PLAY_OPERATION_OR_EVENT' && a.player === 'runner') {
            const code = t.core.findCardAnywhere(s, a.cardInstanceId)?.cardCode;
            if (code === JAILBREAK) k.jbPlays++;
            if (code === CHAIN_REACTION) k.crPlays++;
          }
          const runs = g.state.runsThisTurn ?? [];
          if (s.activeRun?.eventCode === JAILBREAK && !g.state.activeRun && runs[runs.length - 1]?.successful) k.jbRunsWon++;
        }
        out({ kind: 'game', tree: name, pool, seed: d.seed, runner: d.runnerDeck, winner: g.state.winner ?? null, steps: step, ...k, ms: { corp: Math.round(ms.corp), runner: Math.round(ms.runner) }, n });
      } catch (e) {
        out({ kind: 'error', tree: name, pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 500) });
      }
    }
  }
  out({ kind: 'end', shard });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
