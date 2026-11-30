/**
 * R-C1 CP2 speed, F144 (i)'s count (ruling on rev 2, 2026-11-30 17:10Z): a scratch tree with patches.ts I_PROTO. A prompt
 * at the top of its chain with N or more distinct answers, answered inside a ranking (never the real game's prompt), is
 * scored at one step, then the top K and every answer waiting on its own follow-up step (Muse's trojans) in full.
 * Measurement only; nothing here is on src.
 *
 * Tasks: each deal of DEALS (pool:seed list) gives two, `time` (the game today, then with (i) on, twice, in one process:
 * every agent call over 2 s, both sides, the real Muse answers and whether each fetched a trojan) and `count` (the game
 * today; at every prompt (i) reaches, both pickings: whether the pick moved, the evaluate calls and ms of each, and for a
 * Muse install prompt whether each pick is a trojan). Task i runs on shard i (SHARD=k/n; tasks past n wrap).
 *
 *   ARGS="DEALS=nrdb:1271,batch:1241 N=30 K=3" SHARD=0/4 npx vite-node scripts/runner-rework/cp2-speed/icount.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { I_PROTO, MUSE, makeTree } from './patches';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const DEALS = (process.env.DEALS ?? 'nrdb:1271').split(',').filter(Boolean);
const N = Number(process.env.N ?? 30);
const K = Number(process.env.K ?? 3);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MUSE_CODE = '34091';
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const G = globalThis as any;

async function main() {
  const root = resolve(process.env.TROOT ?? 'node_modules/.cache/cp2-icount', String(shard));
  // MUSE's first patch (the top-of-chain wrap) is left out: only its evaluate counter is used
  const t = await loadTree('icount', makeTree(root, [MUSE[1], ...I_PROTO]));
  const tasks = DEALS.flatMap(pd => ['time', 'count'].map(task => ({ pd, task })));
  out({ kind: 'start', shard, shards, tasks: tasks.length });
  for (let i = shard; i < tasks.length; i += shards) {
    const [pool, seed] = tasks[i].pd.split(':');
    try {
      // Twice each, interleaved: the first game of a process runs cold, so the pair read is the second
      if (tasks[i].task === 'time') for (const arm of ['base', 'play', 'base', 'play'] as const) game(t, pool, Number(seed), arm);
      else game(t, pool, Number(seed), 'count');
    } catch (e) {
      out({ kind: 'error', pool, seed: Number(seed), task: tasks[i].task, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard });
}

function game(t: any, pool: string, seed: number, arm: 'base' | 'play' | 'count') {
  const [{ d }] = dealsOf([pool], [String(seed)]);
  const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  t.clear();
  const core = t.core;
  const trojan = (s: any, action: any): boolean | null => {
    const id = action?.choice?.cardInstanceIds?.[0];
    if (!id) return null;
    const card = core.findCardAnywhere(s, id);
    return card ? /\btrojan\b/i.test(core.cardDef(card).keywords ?? '') : null;
  };
  const isMuse = (p: any) => p && 'source' in p && p.source.cardCode === MUSE_CODE && p.source.step === 'install';
  let ev = 0;
  G.__f144 = { ev: () => void ev++ };
  let real: { id: string; side: string } | null = null;
  let depth = 0;
  let step = 0;
  const slow: any[] = [];
  const realMuse = { n: 0, trojan: 0, none: 0 };
  const sum: Record<string, any> = {};
  let rows = { n: 0, waits: 0 };
  G.__f144i =
    arm === 'base'
      ? undefined
      : {
          N,
          K,
          real: (p: any, side: string) => !!real && p.id === real.id && side === real.side,
          rows: (n: number, waits: number) => {
            rows.n += n;
            rows.waits += waits;
          },
          decide: (full: () => any, cut: () => any, s: any, p: any, side: string, at: any) => {
            if (arm === 'play') return cut();
            const src = `${side}|${'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : p.kind}`;
            const a = (sum[src] ??= { n: 0, moved: 0, evFull: 0, evCut: 0, msFull: 0, msCut: 0, opts: 0, waits: 0, trojanFull: 0, trojanCut: 0 });
            rows = { n: 0, waits: 0 };
            // The cut pass starts from the budget the prompt had before today's pass (and leaves today's as today's spent
            // it): it must not run short on what today's pass used, nor spend today's (a ChainBudgetOut replays at one step)
            const before = { left: at.work.left, used: at.work.used };
            let e0 = ev;
            let t0 = now();
            const f = full();
            a.evFull += ev - e0;
            a.msFull += now() - t0;
            const after = { left: at.work.left, used: at.work.used };
            at.work.left = before.left;
            at.work.used = before.used;
            e0 = ev;
            t0 = now();
            let k: any;
            try {
              k = cut();
            } catch (e) {
              if ((e as Error)?.constructor?.name !== 'ChainBudgetOut') throw e;
              a.budget = (a.budget ?? 0) + 1;
              k = f;
            } finally {
              at.work.left = after.left;
              at.work.used = after.used;
            }
            a.evCut += ev - e0;
            a.msCut += now() - t0;
            a.n++;
            a.opts += rows.n;
            a.waits += rows.waits;
            if (JSON.stringify(f) !== JSON.stringify(k)) a.moved++;
            if (isMuse(p)) {
              if (trojan(s, f)) a.trojanFull++;
              if (trojan(s, k)) a.trojanCut++;
            }
            return f;
          },
        };
  const timed = (agent: any, side: string) =>
    new Proxy(agent, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function' || prop === 'constructor') return v;
        return (...args: unknown[]) => {
          if (depth > 0) return v.apply(target, args);
          const s: any = args[0];
          const p = s && typeof s === 'object' && 'turnNumber' in s ? core.activePrompt(s) : null;
          real = p ? { id: p.id, side: p.side } : null;
          depth++;
          const t0 = now();
          try {
            const res = v.apply(target, args);
            const ms = now() - t0;
            if (ms > 2000) slow.push({ T: s?.turnNumber, step, side, call: String(prop), ms: Math.round(ms), muse: isMuse(p) || undefined });
            if (isMuse(p) && p.side === side && res?.type === 'RESOLVE_PROMPT') {
              realMuse.n++;
              const tr = trojan(s, res);
              if (tr) realMuse.trojan++;
              if (tr === null) realMuse.none++;
            }
            return res;
          } finally {
            depth--;
            real = null;
          }
        };
      },
    });
  const agents = { corp: timed(t.createAgent('corp', 'normal'), 'corp'), runner: timed(t.createAgent('runner', 'normal'), 'runner') };
  const g = new t.GameRunner(core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
  const t0 = now();
  for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
  const ms = Math.round(now() - t0);
  G.__f144 = undefined;
  G.__f144i = undefined;
  for (const a of Object.values(sum)) for (const k of ['msFull', 'msCut']) a[k] = Math.round(a[k]);
  out({ kind: 'deal', arm, pool, seed, N, K, steps: step, T: g.state.turnNumber, winner: g.state.winner ?? null, ms, ev, slow, realMuse, ...(arm === 'count' ? { sum } : {}) });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
