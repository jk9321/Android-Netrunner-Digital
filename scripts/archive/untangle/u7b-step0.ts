/**
 * Untangle U7b step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u7b-step0-rest-of-run.md, rev 0): the
 * rez decision's rest-of-run reading, today's against the walk's, judged by the engine-played rest of the run. Scripts only.
 *
 * The source games are played by this checkout's src (never asked or cleared by the count, RULE-SCRIPT-RULES); every
 * question goes to a patched copy (u7b-lib.ts makeTree: nothing changes while its switch is 'old' and its count is off).
 *   play     at each of the game's Corp rez windows, the copy's fresh Normal Corp asked on a copy of the state with the
 *            count on: decideRez answered today (old) and with the walk's reading (w2, the bar's; w1, the Runner's view
 *            only), the old answer kept (U7B.both). Per approach-ice window: countedRez and modelRezGain each way, the
 *            picks, the readings' branches, the time; and the judge (u7b-lib.ts judge): the engine-played rest of the
 *            run from the real state with the ice rezzed and passed.
 *   corpMain at each Corp main-phase decision, the copy's fresh Normal Corp asked with the count on: every rez window of
 *            its look-ahead (the reply's Corp, planner off) answered the same way; recorded in full only where a pick
 *            or a gain's sign differs (`w`), the rest as totals in the source's stats.
 * Sources (POOL): batch (the 221 deals of g1 45444888753), nrdb (the 110 of NRDB g1 45458221138), human (the recorded
 * games replayed). SHARD=k/n takes every n-th source. JSON lines on stdout: `w` (a window), `src` (a source's totals), `err`.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u7b-step0.ts
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/archive/untangle/u7b-step0.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, actingSide, createInitialGameState, executeAction, wantsStop } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { Agent } from '../../../src/ai/agent';
import { GameRunner } from '../../../src/ai/playout';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { Tree, WindowRec, installBoth, installWalk, judge, loadTree, makeTree } from './u7b-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const REPLY = process.env.REPLY !== '0';
const MAX_MS = Number(process.env.MAX_MS ?? 100 * 60_000);
const started = Date.now();
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
function dealState(d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return createInitialGameState(deckGameSetup(d.seed, c, r));
}

const sign = (g: number | string | null) => (typeof g === 'number' ? g > 0 : g === 'inf');

async function main() {
  const t: Tree = await loadTree(makeTree(join(process.env.TROOT ?? '.u7b-tree', String(shard))));
  const ask = { asks: 0, ms: 0, fallback: 0 };
  installWalk(t, ask);
  let scope = 'play';
  let cur: { src: string; T: number } = { src: '', T: 0 };
  let recs: WindowRec[] = [];
  const stats: Record<string, number> = {};
  const add = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);
  installBoth(t, () => scope, r => recs.push(r), stats);

  /** The copy asked at a Corp rez window of the game (scope play), with the judge for every approach-ice window. */
  const atRez = (s: GameState) => {
    const w = s.priority!;
    const copy = structuredClone(s);
    t.clear();
    recs = [];
    scope = 'play';
    t.U7B.count = true;
    try {
      t.createAgent('corp', 'normal').chooseRez(copy, t.rezCandidates(copy, w.step));
    } finally {
      t.U7B.count = false;
    }
    for (const r of recs) {
      const ice = s.corp.servers[r.server]?.ice.find((c: CardInstance) => c.instanceId === r.ice.id);
      const at = performance.now();
      const j = ice ? judge(t, s, ice) : null;
      out({ k: 'w', ...cur, ...r, judge: j, judgeMs: Math.round(performance.now() - at) });
    }
  };

  /** A Corp main-phase decision asked of the copy with the count on: its reply's rez windows. */
  const atMain = (s: GameState) => {
    t.clear();
    recs = [];
    scope = 'corpMain';
    t.U7B.count = true;
    try {
      t.createAgent('corp', 'normal').chooseAction(structuredClone(s));
    } finally {
      t.U7B.count = false;
    }
    add('mainAsks');
    for (const r of recs) {
      add('reply:windows');
      add(`reply:inner${Math.min(r.ice.inner, 2)}`);
      for (const f of ['w2', 'w1'] as const) {
        if (r.pick[f] !== r.pick.old) add(`reply:pick:${f}:${r.pick.old ? 'rezToPass' : 'passToRez'}`);
        if (sign(r.gain[f]) !== sign(r.gain.old)) add(`reply:gainSign:${f}`);
        if (r[f] === undefined) add(`reply:noReading:${f}`);
        else if (!Number.isFinite(Number(r[f]!.rez.value)) || !Number.isFinite(Number(r[f]!.pass.value))) add(`reply:fallback:${f}`);
        add(`reply:ms:${f}`, r.ms[f]);
      }
      add('reply:ms:old', r.ms.old);
      if (r.pick.w2 !== r.pick.old || r.pick.w1 !== r.pick.old || sign(r.gain.w2) !== sign(r.gain.old)) out({ k: 'w', ...cur, ...r });
    }
  };

  const mainPhase = (s: GameState, side: 'corp' | 'runner') =>
    s.activePlayer === side && s.pendingPrompts.length === 0 && !s.activeRun && !s.winner && (!s.priority || s.priority.holder === side);

  const wrapCorp = (inner: Agent): Agent =>
    ({
      side: 'corp',
      chooseAction(state: GameState) {
        if (REPLY && mainPhase(state, 'corp')) atMain(state);
        return inner.chooseAction(state);
      },
      chooseRez(state: GameState, cards: CardInstance[]) {
        atRez(state);
        return inner.chooseRez?.(state, cards) ?? null;
      },
    }) as Agent;

  const finish = (src: string, steps: number, winner: string | null, at: number) => {
    out({ k: 'src', src, steps, winner, ms: Math.round(performance.now() - at), stats: { ...stats }, ask: { ...ask, ms: Math.round(ask.ms) } });
    for (const k of Object.keys(stats)) delete stats[k];
    ask.asks = ask.ms = ask.fallback = 0;
  };

  const deal = (pool: string, d: Deal) => {
    const src = `${pool}:${d.seed}`;
    const at = performance.now();
    const g = new GameRunner(dealState(d), { corp: wrapCorp(createAgent('corp', 'normal')), runner: createAgent('runner', 'normal') });
    let n = 0;
    for (; n < MAX_STEPS; n++) {
      cur = { src, T: g.state.turnNumber };
      if (!g.step()) break;
    }
    finish(src, n, g.state.winner ?? null, at);
  };

  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    const src = `human:${file.split('/').pop()}`;
    if (!report.moves?.length) return;
    const at = performance.now();
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    let n = 0;
    for (const move of report.moves as GameAction[]) {
      cur = { src, T: s.turnNumber };
      const side = actingSide(s);
      const w = s.priority;
      const rezWindow = s.pendingPrompts.length === 0 && w && w.holder === 'corp' && s.activePlayer === 'runner' && (w.step === 'approach_ice' || w.step === 'approach_server');
      try {
        if (side === 'corp' && !s.winner && rezWindow && wantsStop({ ...s, stops: { corp: 'ai', runner: 'ai' } }, 'corp', w)) atRez(s);
        else if (REPLY && side === 'corp' && mainPhase(s, 'corp')) atMain(s);
      } catch (e) {
        out({ k: 'err', src, T: s.turnNumber, e: (e as Error).stack?.slice(0, 300) });
      }
      try {
        s = executeAction(s, move);
        n++;
      } catch {
        break;
      }
    }
    finish(src, n, s.winner ?? null, at);
  };

  const recs0 = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Deal[];
  const pick = (r: Deal[]) => r.filter(d => !DEALS.length || DEALS.includes(String(d.seed)));
  const sources: (() => void)[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch') for (const d of pick(recs0('scripts/runner-rework/facts-deals-45444888753.json'))) sources.push(() => deal(pool, d));
    else if (pool === 'nrdb') for (const d of pick(recs0('scripts/runner-rework/facts-deals-45458221138.json'))) sources.push(() => deal(pool, d));
    else if (pool === 'human') {
      const dir = 'tests/fixtures/human-games';
      for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push(() => human(join(dir, f)));
    } else throw new Error(`unknown pool ${pool}`);
  }
  for (const [k, run] of sources.entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) {
      out({ k: 'err', src: `source ${k}`, e: 'MAX_MS: not run' });
      continue;
    }
    try {
      run();
    } catch (e) {
      out({ k: 'err', src: `source ${k}`, e: (e as Error).stack?.slice(0, 400) });
    }
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
