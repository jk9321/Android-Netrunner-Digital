/**
 * Untangle U7a step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u7a-rez-reads-walk-bypass.md, rev 1 wins):
 * F133 re-counted at the Corp's rez windows, in play and in the reply, on beta 9133d873. Scripts only.
 *
 * The source games are played by this checkout's src (never asked or cleared by the count, RULE-SCRIPT-RULES); every
 * question goes to a patched copy (u7a-lib.ts makeTree: nothing changes while its switch is 'old' and its count is off).
 *   play       at each of the game's Corp rez windows, the copy's fresh Normal Corp asked on a copy of the state with the
 *              count on: decideRez answered with today's runBypassed and with the walk's answer (U7A.both), the old
 *              answer kept. Per recorded window: today's answer on both boards (countedRez's hand-flipped view, `after`),
 *              the walk's in the Corp's form (class free / paid / encounter / refused / none, its price), countedRez and
 *              modelRezGain each way, the two picks; and (iii) what the copy's Runner then plays after the rez on the
 *              real state (u7a-lib.ts playedAfterRez).
 *   corpMain   at each Corp main-phase decision, the copy's fresh Normal Corp asked with the count on: every rez window
 *              of its look-ahead (the reply's Corp, planner off) recorded the same way. Where a reply window changed,
 *              the decision asked again clean both ways (count off; switch old, then new): `mainChanged`.
 *   runnerMain (RUNNER=1, default) each Runner main-phase decision with no run under way, asked the same way (the
 *              Runner's look-ahead plays the Corp's rez windows too); reply windows only.
 * Sources (POOL): batch (the 221 deals of g1 45444888753), nrdb (the 110 of NRDB g1 45458221138), human (the recorded
 * games replayed). SHARD=k/n takes every n-th source. JSON lines on stdout: `w` (a recorded window), `m` (a main
 * decision with a changed reply window), `src` (a source's totals), `err`.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u7a-step0.ts
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/untangle/u7a-step0.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, actingSide, createInitialGameState, executeAction, wantsStop } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner, rezCandidates } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { Tree, WindowRec, heldLine, installAsk, installBoth, key, loadTree, makeTree, playedAfterRez } from './u7a-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const RUNNER = process.env.RUNNER !== '0';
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

async function main() {
  const t: Tree = await loadTree(makeTree(join(process.env.TROOT ?? '.u7a-tree', String(shard))));
  const ask = { asks: 0, gated: 0, ms: 0 };
  installAsk(t, ask);
  let scope = 'play';
  let cur: { src: string; T: number } = { src: '', T: 0 };
  let recs: WindowRec[] = [];
  const stats: Record<string, number> = {};
  installBoth(t, () => scope, r => recs.push(r), stats);

  /** The copy asked at a Corp rez window of the game (scope play), with (iii) for every recorded window. */
  // The game's own Runner (read only, never asked: its held line at a rez window, for the held / not held split)
  let gameRunner: Agent | null = null;
  const atRez = (s: GameState) => {
    const w = s.priority!;
    const copy = structuredClone(s);
    t.clear();
    recs = [];
    scope = 'play';
    t.U7A.count = true;
    try {
      t.createAgent('corp', 'normal').chooseRez(copy, t.rezCandidates(copy, w.step));
    } finally {
      t.U7A.count = false;
    }
    for (const r of recs) {
      const ice = s.corp.servers[r.server]?.ice.find((c: CardInstance) => c.instanceId === r.ice.id);
      const played = ice ? playedAfterRez(t, s, ice) : null;
      const inPlay = gameRunner ? heldLine(gameRunner, s, r.ice.id) : null;
      out({ k: 'w', ...cur, ...r, played, inPlay });
    }
  };

  /** A main-phase decision of `side` asked of the copy with the count on; a changed reply window asks it clean both ways. */
  const atMain = (s: GameState, side: 'corp' | 'runner') => {
    t.clear();
    recs = [];
    scope = side === 'corp' ? 'corpMain' : 'runnerMain';
    t.U7A.count = true;
    const at = performance.now();
    let pick: GameAction | null;
    try {
      pick = t.createAgent(side, 'normal').chooseAction(structuredClone(s));
    } finally {
      t.U7A.count = false;
    }
    const ms = performance.now() - at;
    stats[`mainAsks:${side}`] = (stats[`mainAsks:${side}`] ?? 0) + 1;
    for (const r of recs) out({ k: 'w', ...cur, ...r });
    const changed = recs.filter(r => r.changed);
    if (!changed.length) return;
    t.clear();
    const clean = t.createAgent(side, 'normal').chooseAction(structuredClone(s));
    t.clear();
    t.U7A.mode = 'new';
    let neu: GameAction | null;
    try {
      neu = t.createAgent(side, 'normal').chooseAction(structuredClone(s));
    } finally {
      t.U7A.mode = 'old';
    }
    out({ k: 'm', ...cur, side, windows: recs.length, changedWindows: changed.length, counted: key(pick), clean: key(clean), new: key(neu), mainChanged: key(clean) !== key(neu), ms: Math.round(ms) });
  };

  const mainPhase = (s: GameState, side: 'corp' | 'runner') =>
    s.activePlayer === side && s.pendingPrompts.length === 0 && !s.activeRun && !s.winner && (!s.priority || s.priority.holder === side);

  const wrapCorp = (inner: Agent): Agent =>
    ({
      side: 'corp',
      chooseAction(state: GameState) {
        if (mainPhase(state, 'corp')) atMain(state, 'corp');
        return inner.chooseAction(state);
      },
      chooseRez(state: GameState, cards: CardInstance[]) {
        atRez(state);
        return inner.chooseRez?.(state, cards) ?? null;
      },
    }) as Agent;
  const wrapRunner = (inner: Agent): Agent =>
    ({
      side: 'runner',
      chooseAction(state: GameState) {
        if (RUNNER && mainPhase(state, 'runner')) atMain(state, 'runner');
        return inner.chooseAction(state);
      },
      chooseOffTurn(state: GameState) {
        return inner.chooseOffTurn?.(state) ?? null;
      },
    }) as Agent;

  const finish = (src: string, steps: number, winner: string | null, at: number) => {
    out({ k: 'src', src, steps, winner, ms: Math.round(performance.now() - at), stats: { ...stats }, ask: { ...ask, ms: Math.round(ask.ms) } });
    for (const k of Object.keys(stats)) delete stats[k];
    ask.asks = ask.gated = ask.ms = 0;
  };

  const deal = (pool: string, d: Deal) => {
    const src = `${pool}:${d.seed}`;
    const at = performance.now();
    gameRunner = createAgent('runner', 'normal');
    const g = new GameRunner(dealState(d), { corp: wrapCorp(createAgent('corp', 'normal')), runner: wrapRunner(gameRunner) });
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
    gameRunner = null;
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
        else if (side === 'corp' && mainPhase(s, 'corp')) atMain(s, 'corp');
        else if (RUNNER && side === 'runner' && mainPhase(s, 'runner')) atMain(s, 'runner');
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
    void rezCandidates;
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
