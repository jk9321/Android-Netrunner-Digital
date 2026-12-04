/**
 * Learned round 1, part 0: how often each numeric literal in src/ai is read, by side, on a g1 of the batch decks
 * (NRDB=1 adds the NetrunnerDB test decks), the same deals as scripts/corp-losses.ts at games=1.
 *
 * It builds a copy of src/ under .fc-variants/learn-inv-<shard>/ with every literal's reads wrapped (literals.ts), and
 * plays its deals with that copy's AIs. A read is counted under two sides: the side whose move the game asked for
 * (outer: corp, runner) and the side of the pricing frame at the read (inner: pricing().side, null outside a decision).
 * So a Runner number read while the Corp models the Runner's reply is outer corp / inner runner.
 *
 *   SHARD=0/64 OUT_DIR=out npx vite-node scripts/learn/inventory/count.ts
 *   (ai-script: script learn/inventory/count, split 256, env NRDB=1 through ARGS is not possible: pass `nrdb` in ARGS)
 *
 * Writes OUT_DIR/counts-<shard>.json; sum with scripts/learn/inventory/sum.ts.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyEdits, buildInventory } from './literals';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const args = process.argv.slice(2).filter(a => a !== '--');
const nrdb = args.includes('nrdb') || !!process.env.NRDB;
// parhelion: adds the two Parhelion Corp decks from the beta picker (Thule, Issuaq), to enter round 1's pool (Jeff 2026-12-04)
const parhelion = args.includes('parhelion');
const PARHELION_DECKS = ['nrdb-hb-sg-ph', 'nrdb-initialize-deck'];
const maxDeals = Number(args.find(a => /^\d+$/.test(a)) ?? Infinity); // a local start-up check plays a few
const outDir = process.env.OUT_DIR ?? '.quiet/learn-inventory';
const repo = resolve('.');
const root = resolve('.fc-variants', `learn-inv-${shard}`);

const SIDES = ['none', 'corp', 'runner'] as const;
type Side = (typeof SIDES)[number];
const sideIndex = (s: string | null | undefined) => (s === 'corp' ? 1 : s === 'runner' ? 2 : 0);

async function main() {
  const t0 = Date.now();
  const inv = buildInventory(repo);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(join(repo, 'src'), join(root, 'src'), { recursive: true });
  const header = 'const __L = (globalThis as any).__L, __LA = (globalThis as any).__LA, __LF = (globalThis as any).__LF;\n';
  for (const [file, edits] of inv.edits) {
    const path = join(root, file);
    writeFileSync(path, header + applyEdits(readFileSync(path, 'utf8'), edits));
  }
  const pricingPath = join(root, 'src/ai/pricing.ts');
  writeFileSync(pricingPath, readFileSync(pricingPath, 'utf8') + '\n(globalThis as any).__pricingNow = pricing;\n');
  const buildSecs = (Date.now() - t0) / 1000;

  const n = inv.literals.length;
  const total = new Float64Array(n * 9);
  const game = new Float64Array(n * 9);
  const gamesFired = new Float64Array(n * 3); // games in which the literal was read under each outer side
  const nf = inv.fields.length;
  const fieldTotal = new Float64Array(nf * 9);
  const g = globalThis as unknown as {
    __L: (id: number) => void;
    __LA: (ids: number[]) => void;
    __LF: (id: number) => void;
    __pricingNow?: () => { side: string | null };
  };
  let outer = 0;
  g.__L = id => {
    game[id * 9 + outer * 3 + sideIndex(g.__pricingNow?.().side)]++;
  };
  g.__LF = id => {
    fieldTotal[id * 9 + outer * 3 + sideIndex(g.__pricingNow?.().side)]++;
  };
  g.__LA = ids => {
    const k = outer * 3 + sideIndex(g.__pricingNow?.().side);
    for (const id of ids) game[id * 9 + k]++;
  };

  const m = (p: string) => import(/* @vite-ignore */ join(root, 'src', p));
  const { createAgent } = await m('ai/index.ts');
  const { GameRunner } = await m('ai/playout.ts');
  const { createInitialGameState } = await m('core/index.ts');
  const { deckGameSetup, STARTER_DECKS } = await m('data/decks.ts');
  const { NSG_SAMPLE_DECKS } = await m('data/testDecks/nsgSamples.ts');
  const { NRDB_TEST_DECKS } = await m('data/testDecks/nrdb.ts');
  const { valueLoops } = await m('ai/valueModel.ts');
  const { IDENTITY_TEST_DECKS } = parhelion ? await m('data/testDecks/identityDecks.ts') : { IDENTITY_TEST_DECKS: [] };
  type Deck = { id: string; name: string; side: 'corp' | 'runner' };
  const extra = (IDENTITY_TEST_DECKS as Deck[]).filter(d => PARHELION_DECKS.includes(d.id));
  if (parhelion && extra.length !== PARHELION_DECKS.length) throw new Error('Parhelion decks not found');
  const decks: Deck[] = [...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...(nrdb ? NRDB_TEST_DECKS : []), ...extra];
  const corpDecks = decks.filter(d => d.side === 'corp');
  const runnerDecks = decks.filter(d => d.side === 'runner');

  const games: Record<string, unknown>[] = [];
  let pairing = 0;
  let deal = 0;
  let played = 0;
  for (const c of corpDecks) {
    for (const r of runnerDecks) {
      pairing++;
      const seed = 1000 + (pairing - 1) * 10 + 1; // corp-losses.ts at games=1
      if (deal++ % shards !== shard) continue;
      if (played++ >= maxDeals) continue;
      game.fill(0);
      valueLoops.clear();
      const started = Date.now();
      const decisions = { corp: 0, runner: 0 };
      const wrapAgent = (side: 'corp' | 'runner') => {
        const a = createAgent(side, 'normal', {});
        const around =
          <A extends unknown[], R>(f: ((...x: A) => R) | undefined) =>
          (...x: A): R => {
            const before = outer;
            outer = sideIndex(side);
            decisions[side]++;
            try {
              return f!.apply(a, x);
            } finally {
              outer = before;
            }
          };
        return {
          side,
          chooseAction: around(a.chooseAction),
          ...(a.chooseRez ? { chooseRez: around(a.chooseRez) } : {}),
          ...(a.chooseOffTurn ? { chooseOffTurn: around(a.chooseOffTurn) } : {}),
        };
      };
      let record: Record<string, unknown> = { seed, corp: c.name, runner: r.name };
      try {
        const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: wrapAgent('corp'), runner: wrapAgent('runner') });
        for (let steps = 0; steps < 4000 && gr.state.turnNumber <= 80; steps++) if (!gr.step()) break;
        record = { ...record, winner: gr.state.winner ?? null, turns: gr.state.turnNumber };
      } catch (err) {
        record = { ...record, crashed: String((err as Error).message).slice(0, 200) };
      }
      record = { ...record, secs: Math.round((Date.now() - started) / 100) / 10, decisions };
      games.push(record);
      for (let id = 0; id < n; id++) {
        for (let o = 0; o < 3; o++) {
          const k = id * 9 + o * 3;
          if (game[k] + game[k + 1] + game[k + 2] > 0) gamesFired[id * 3 + o]++;
          for (let i = k; i < k + 3; i++) total[i] += game[i];
        }
      }
      console.error(`deal ${seed} ${c.name} vs ${r.name}: ${record.secs} s`);
    }
  }
  const counts: Record<number, number[]> = {};
  const fired: Record<number, number[]> = {};
  for (let id = 0; id < n; id++) {
    const row = Array.from(total.subarray(id * 9, id * 9 + 9));
    if (row.some(Boolean)) {
      counts[id] = row;
      fired[id] = Array.from(gamesFired.subarray(id * 3, id * 3 + 3));
    }
  }
  const fieldCounts: Record<number, number[]> = {};
  for (let id = 0; id < nf; id++) {
    const row = Array.from(fieldTotal.subarray(id * 9, id * 9 + 9));
    if (row.some(Boolean)) fieldCounts[id] = row;
  }
  mkdirSync(outDir, { recursive: true });
  const out = { shard: `${shard}/${shards}`, literals: n, sides: SIDES satisfies readonly Side[], buildSecs, games, counts, fired, fieldCounts };
  writeFileSync(join(outDir, `counts-${shard}.json`), JSON.stringify(out));
  rmSync(root, { recursive: true, force: true });
  console.log(JSON.stringify({ shard, games: games.length, literals: n, read: Object.keys(counts).length, buildSecs }));
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
