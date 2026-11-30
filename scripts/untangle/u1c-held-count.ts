/**
 * Untangle U1c commit 3, the count before its bar (brief u1c-reply-reads-walk.md, "Count first": the reply's in-run asks
 * per sample, and what a held line would keep). Measurement only: one tree, this checkout's src (commit 2), with a
 * passive hook in runner/inRun.ts walkRunAction by text patch; no switch in src.
 *
 * At every walkRunAction ask made inside a reply sample (pricing().caller.kind 'reply'), recorded: the ask's ms, refused
 * or not, and against the line the same Runner asked last in this run (its holder, before the fresh ask overwrites it):
 *   held    the held line's action on this board (runner/walkTranslate.ts translate with the held line), against the
 *           fresh ask's action: same, differs, or a gap (no held step fits)
 *   corp    whether the Corp side moved since the held ask: a rez on the run's server, the Corp's credits
 *   suffix  the fresh line equals a tail of the held line (the walk's own prediction kept)
 * Per deal: the AI catches' swallowed throws (stepCounts.ts; R-164's lesson: a probe hook's throw must not pass unseen).
 * Per Corp decision: its ms, the reply samples, and the ms inside reply walkRunAction asks (the most a held line saves).
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/untangle/u1c-held-count.ts
 *   SHARD=0/4 npx vite-node scripts/untangle/u1c-held-count.ts -- POOL=batch,nrdb EVERY=4
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1c-held', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const EVERY = Number(process.env.EVERY ?? 4);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const RECORDS: Record<string, string> = { batch: '45794820047', nrdb: '45800011213' };
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const key = (a: unknown) => JSON.stringify(a ?? null);
const G = globalThis as any;
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
type Patch = [file: string, at: string, to: string];

const HOOKS: Patch[] = [
  [
    'ai/runner/inRun.ts',
    "  note('asked');\n  const a = runLine(state, run.server, inRunOptions(state, memory, wary));",
    "  note('asked');\n  const __prev = holder?.last;\n  const __t0 = performance.now();\n  const a = runLine(state, run.server, inRunOptions(state, memory, wary));\n  const __ms = performance.now() - __t0;\n  if (a.refused) (globalThis as any).__held?.(state, legal, a, undefined, __prev, __ms);",
  ],
  ['ai/runner/inRun.ts', '  if (!t) note(\'gaps\');\n  return t?.action;', "  if (!t) note('gaps');\n  (globalThis as any).__held?.(state, legal, a, t, __prev, __ms, holder?.last?.at);\n  return t?.action;"],
  ['ai/runnerReply.ts', '      let runnerTurn = false;', '      let runnerTurn = false;\n      (globalThis as any).__heldSample?.();'],
];

function makeTree(): string {
  const dir = join(root, 'C');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const [f, at, to] of HOOKS) {
    const path = join(dir, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`a hook does not match once in ${f}: ${at}`);
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}

const runKey = (s: GameState) => `${s.turnNumber}|${s.runsThisTurn.length}|${s.activeRun?.server}`;
const rezSet = (s: GameState) =>
  (s.corp.servers[s.activeRun?.server ?? '']?.ice ?? [])
    .map(c => (c.isRezzed ? 1 : 0))
    .join('');

async function main() {
  const dir = makeTree();
  const t = await loadTree('C', dir);
  const tr = await import(/* @vite-ignore */ join(dir, 'src', 'ai/runner/walkTranslate.ts'));
  // R-164's lesson: a hook that throws inside an AI catch is swallowed and can change a pick; count them
  const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src', 'ai/stepCounts.ts'));
  swallowed.on = true;
  // The board each held line was asked on (its Corp side), by holder object
  const askedOn = new WeakMap<object, { rez: string; corp: number; credits: number; clicks: number }>();
  const dec = { on: false, samples: 0, asks: 0, askMs: 0 };
  let cur: Record<string, number> = {};
  const bump = (k: string, n = 1) => (cur[k] = (cur[k] ?? 0) + n);
  G.__heldSample = () => {
    if (dec.on) dec.samples++;
  };
  G.__held = (state: GameState, legal: any[], a: any, fresh: any, prev: any, ms: number, newAt?: object) => {
    if (newAt) askedOn.set(newAt, { rez: rezSet(state), corp: state.corp.credits, credits: state.runner.credits, clicks: state.runner.clicks });
    if (!dec.on || t.pricing.pricing().caller?.kind !== 'reply') return;
    dec.asks++;
    dec.askMs += ms;
    bump('asks');
    bump('ms', ms);
    if (a.refused) bump(`refused:${a.refused}`);
    const same = prev && prev.key === runKey(state) ? prev : undefined;
    if (!same) {
      bump('first');
    } else {
      bump('again');
      const was = askedOn.get(same.at);
      const corpMoved = !was || was.rez !== rezSet(state) || was.corp !== state.corp.credits;
      const runnerMoved = !was || was.credits !== state.runner.credits || was.clicks !== state.runner.clicks;
      const tag = `${corpMoved ? 'corp' : 'still'}`;
      bump(`again:${tag}`);
      if (!runnerMoved) bump(`again:${tag}:runnerStill`);
      let held: any;
      try {
        held = tr.translate(state, legal, same.at);
      } catch (e) {
        held = { action: { thrown: String(e).slice(0, 80) } };
      }
      const hk = key(held?.action);
      const fk = key(fresh?.action);
      const cls = a.refused ? 'freshRefused' : !held ? 'heldGap' : !fresh ? 'freshGap' : hk === fk ? 'same' : 'differs';
      bump(`again:${tag}:${cls}`);
      bump(`again:${tag}:${cls}:ms`, ms);
      const fl = key(a.line);
      const tail = same.at.line.some((_: unknown, k: number) => key(same.at.line.slice(k)) === fl) || (fl === '[]' && true);
      if (!a.refused) bump(`again:${tag}:suffix:${tail ? 'yes' : 'no'}`);
      if (cls === 'differs' && (cur.shown ?? 0) < 3) {
        bump('shown');
        out({ kind: 'differs', turn: state.turnNumber, corpMoved, held: held?.action, fresh: fresh?.action, step: held?.step, freshFirst: a.first });
      }
    }
  };

  const pools: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) pools.push({ pool, d });
  }
  const mine = pools.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      t.clear();
      const c = DECK_POOL.find(z => z.side === 'corp' && z.name === d.corpDeck);
      const r = DECK_POOL.find(z => z.side === 'runner' && z.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s: GameState = g.state;
        const measured = t.core.actingSide(s) === 'corp' && (d.seed * 31 + i) % EVERY === 0;
        dec.on = measured;
        dec.samples = dec.asks = dec.askMs = 0;
        cur = {};
        const t0 = performance.now();
        const ok = g.step();
        const ms = performance.now() - t0;
        dec.on = false;
        if (measured && dec.samples) out({ kind: 'dec', pool, seed: d.seed, step: i, turn: s.turnNumber, ms: Math.round(ms), samples: dec.samples, askMs: Math.round(dec.askMs), c: cur });
        if (!ok) break;
      }
      out({ kind: 'deal', pool, seed: d.seed, winner: g.state.winner, turns: g.state.turnNumber, swallowed: swallowed.failures.length, firstSwallowed: swallowed.failures.slice(0, 3) });
      swallowed.failures.length = 0;
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
