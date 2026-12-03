/**
 * Untangle U-M fail split (brief u-mirror-count.md, "Fail split bar", coordinator 2026-12-01 10:17Z): each split arm's
 * time against the tip (the time split the brief asks for: D12 is in arm 5, the placement form in arm 2). Measurement only.
 *
 * Trees, each its own module graph (runner-rework/facts-trees.ts loadTree): `play` (this checkout's src: plays the game,
 * Normal v Normal, so every board is the tip's own game), `tip` (this checkout's src again) and one tree per arm
 * (ARMS=name:<full sha>,..., git archive). At every Corp decision of the played game (chooseAction: main phase, prompts,
 * the rest; chooseRez), the tip and every arm are asked on a copy of the board with the playing agent's own fields
 * copied, in a seeded order per board, so all are timed alike and warm. Per deal and tree: decisions and ms by kind, and
 * each arm's picks that differ from the tip's (a prompt's card list compared as a set).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/umirror-armtime.ts -- ARMS=a2:<sha>,a3:<sha> POOL=batch,nrdb
 *   ARGS="ARMS=a2:<sha> POOL=batch DEALS=1001 MAX_STEPS=200" npx vite-node scripts/archive/untangle/umirror-armtime.ts
 * Summed by scripts/archive/untangle/umirror-armtime-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { corpMain, dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const ARMS = (process.env.ARMS ?? '').split(',').filter(Boolean).map(x => x.split(':') as [string, string]);
if (!ARMS.length || ARMS.some(([n, sha]) => !n || !/^[0-9a-f]{40}$/.test(sha ?? ''))) throw new Error('ARMS=name:<full sha>,... is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror-armtime', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const ASKED = ['tip', ...ARMS.map(([n]) => n)];

/** A pick as text, a prompt's card list sorted. */
const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};
type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}
const allCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
type Asked = { entry: 'act' | 'rez'; s: GameState; fields: Fields; rezIds: string[] | null };

function trees(): Record<string, string> {
  rmSync(root, { recursive: true, force: true });
  const dirs: Record<string, string> = {};
  for (const n of ['play', ...ASKED]) mkdirSync((dirs[n] = join(root, n)), { recursive: true });
  cpSync('src', join(dirs.play, 'src'), { recursive: true });
  cpSync('src', join(dirs.tip, 'src'), { recursive: true });
  for (const [n, sha] of ARMS) {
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
    execSync(`git archive ${sha} src | tar -x -C ${dirs[n]}`);
  }
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<string, Tree> = {};
  for (const n of ['play', ...ASKED]) T[n] = await loadTree(n, dirs[n]);
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, arms: ARMS, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      const play = T.play;
      play.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents: Record<'corp' | 'runner', any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
      const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(d.seed, c, r)), agents);
      // dec[kind][tree] = [n, ms]; diff[kind][arm] = picks unlike the tip's
      const dec: Record<string, Record<string, [number, number]>> = {};
      const diff: Record<string, Record<string, number>> = {};
      let step = 0;
      let late = false;
      let asked: Asked[] = [];
      const ask = (n: string, x: Asked): { pick: string; ms: number } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(x.fields, t.createAgent('corp', 'normal'));
        const s2 = structuredClone(x.s);
        const t0 = performance.now();
        const a: GameAction | null = x.entry === 'rez' ? (agent.chooseRez ? agent.chooseRez(s2, x.rezIds!.map(id => allCards(s2).find(y => y.instanceId === id)!).filter(Boolean)) : null) : agent.chooseAction(s2);
        return { pick: pickKey(a), ms: performance.now() - t0 };
      };
      const decision = (x: Asked) => {
        if (late || (Date.now() - started) / 60000 > MAX_MIN) {
          late = true;
          return;
        }
        const kind = x.entry === 'rez' ? 'rez' : play.core.activePrompt(x.s) ? 'prompt' : corpMain(play.core, x.s) ? 'main' : 'other';
        const rot = (d.seed * 31 + step * 131) % ASKED.length;
        const order = [...ASKED.slice(rot), ...ASKED.slice(0, rot)];
        const res: Record<string, { pick: string; ms: number }> = {};
        for (const n of order) res[n] = ask(n, x);
        const D = (dec[kind] ??= {});
        for (const n of ASKED) {
          const e = (D[n] ??= [0, 0]);
          e[0]++;
          e[1] += res[n].ms;
        }
        for (const [n] of ARMS) if (res[n].pick !== res.tip.pick) (diff[kind] ??= {})[n] = (diff[kind]?.[n] ?? 0) + 1;
      };
      const ag = agents.corp;
      const act = ag.chooseAction.bind(ag);
      ag.chooseAction = (s: GameState) => {
        const at: Asked = { entry: 'act', s: structuredClone(s), fields: snapshot(ag), rezIds: null };
        const a = act(s);
        asked.push(at);
        return a;
      };
      if (ag.chooseRez) {
        const rez = ag.chooseRez.bind(ag);
        ag.chooseRez = (s: GameState, cards: any[]) => {
          const at: Asked = { entry: 'rez', s: structuredClone(s), fields: snapshot(ag), rezIds: cards.map((y: any) => y.instanceId) };
          const a = rez(s, cards);
          asked.push(at);
          return a;
        };
      }
      for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
        const more = g.step();
        const now = asked;
        asked = [];
        for (const x of now) decision(x);
        if (!more) break;
      }
      const round = (v: number) => Math.round(v);
      out({ kind: 'deal', pool, seed: d.seed, steps: step, T: g.state.turnNumber, late, dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, [c, ms]]) => [n, [c, round(ms)]]))])), diff });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
