/**
 * Untangle U7b's fidelity re-read (brief netrunner-ai/untangle/briefs/u7b-rez-reads-walk.md rev 1, bars; red team S1 (ii)
 * and (iii), S2): the step 0 judge on the tip's own rez windows. Measurement only.
 *
 * Two trees:
 *   tip     this checkout's src, imported as is: plays the self-play deals (Normal v Normal) and answers every rez window.
 *   parent  BASE's src from git, patched as step 0's copy (u7b-lib.ts makeTree; its switch 'old', its count off): today's
 *           reading's pick at the same window, and the judge (u7b-lib.ts judge: the engine-played rest of the run from the
 *           real state with the ice rezzed and with it passed, the parent's fresh Normal agents, the same judge as step 0).
 * Per approach-ice window (`w`): the tip's pick (the played answer), the parent's, the judge's two branches, the ice's class
 * (damage, clickBio: click loss or a bioroid, other), the scope (inner: an unrezzed ice further in, where the tip keeps
 * today's reading), and the debts counted (labels: the tip's rez line ends with subroutine labels on the board; atServer:
 * the judge's rez branch was stopped at the server).
 * Human files (POOL human): the recorded moves are replayed. At each Corp approach-ice rez window the same picks are asked;
 * then the non-circular read (red team S1 (ii)): on the branch the game took, the walk's predicted end (the tip's rezLine
 * on the board after the recorded answer: breach, out or jack, and the credits it spends) against the human Runner's real
 * end of the run (from the log) and credits spent, beside today's reading (the parent's modelRezParts: stops, gain).
 * JSON lines on stdout: `w` (a window), `h` (a human window), `src` (a source's end), `err`.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/archive/untangle/u7b-fidelity.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u7b-fidelity.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/u7b-fidelity-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CardInstance, GameAction, GameState, actingSide, cardDef, createInitialGameState, executeAction, wantsStop } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { Agent } from '../../../src/ai/agent';
import { GameRunner, rezCandidates } from '../../../src/ai/playout';
import { asSide } from '../../../src/ai/pricing';
import { modelRezParts } from '../../../src/ai/rezModel';
import { runnerPorts } from '../../../src/ai/runnerPorts';
import { tuning } from '../../../src/ai/synergy';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { readArgs } from '../../untangle/trees';
import { Tree, judge, loadTree, makeTree } from './u7b-lib';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u7b-fidelity', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const MAX_MS = Number(process.env.MAX_MS ?? 100 * 60_000);
const started = Date.now();
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : String(x));

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
// The step 0 count's deals (u7b-step0.ts), so the bar's 1,466 of 1,847 compares like with like
const DEAL_FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };

/** BASE's src from git, patched as step 0's copy. */
async function parentTree(): Promise<Tree> {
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
  const raw = join(root, 'raw');
  mkdirSync(raw, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${raw}`);
  return loadTree(makeTree(join(root, 'parent'), join(raw, 'src')));
}

/** damage (net, meat, core or brain damage), clickBio (click loss or a bioroid), other. */
function iceClass(ice: CardInstance): string {
  const d = cardDef(ice);
  const text = d.text ?? '';
  if (/damage/i.test(text)) return 'damage';
  if (/bioroid/i.test(d.keywords ?? '') || /loses? \[click\]|lose \d+ ?\[click\]/i.test(text)) return 'clickBio';
  return 'other';
}

const approached = (s: GameState): CardInstance | undefined => {
  const run = s.activeRun;
  if (!run || run.phase !== 'approach_ice' || run.icePosition === null) return undefined;
  const ice = s.corp.servers[run.server]?.ice[run.icePosition];
  return ice && !ice.isRezzed ? ice : undefined;
};
const innerUnrezzed = (s: GameState, ice: CardInstance) => {
  const sv = s.corp.servers[s.activeRun!.server];
  return sv.ice.slice(0, sv.ice.findIndex(c => c.instanceId === ice.instanceId)).some(c => !c.isRezzed);
};
const rezzes = (a: GameAction | null | undefined, ice: CardInstance) => !!a && a.type === 'REZ_CARD' && (a as any).cardInstanceId === ice.instanceId;

/** The walk's end on a board (the tip's rezLine): its kind, the credits it spends and its label count. */
function walkEnd(s: GameState, server: string): { kind: string; spent?: number; labels?: number } {
  if (!s.activeRun || s.activeRun.server !== server) return { kind: 'out' };
  const l = runnerPorts.rezLine(s, tuning.wary);
  if (l.refused === 'past') return { kind: 'breach', spent: 0 };
  if (l.refused !== undefined) return { kind: `refused:${l.refused}` };
  return { kind: l.end.kind === 'breach' && (l.end.noSteal || l.noBreach) ? 'breachNoSteal' : l.end.kind, spent: s.runner.credits - (l.end.pool + l.kept), labels: l.end.labels.length };
}

async function main() {
  const P = await parentTree();
  let cur: { src: string; T: number } = { src: '', T: 0 };

  /** Both picks at a window; the parent's on a copy with a fresh agent. */
  const picks = (s: GameState, ice: CardInstance, tipPick?: GameAction | null) => {
    const w = s.priority?.step === 'approach_server' ? 'approach_server' : 'approach_ice';
    const t0 = performance.now();
    const tip = tipPick !== undefined ? tipPick : createAgent('corp', 'normal').chooseRez?.(structuredClone(s), rezCandidates(structuredClone(s), w)) ?? null;
    const tipMs = performance.now() - t0;
    P.clear();
    const copy = structuredClone(s);
    const t1 = performance.now();
    const parent = P.createAgent('corp', 'normal').chooseRez(copy, P.rezCandidates(copy, w)) ?? null;
    return { tip: rezzes(tip, ice), parent: rezzes(parent, ice), tipMs: tipPick !== undefined ? undefined : Math.round(tipMs), parentMs: Math.round(performance.now() - t1) };
  };

  /** A self-play window: both picks, the judge, the debts. */
  const atWindow = (s: GameState, ice: CardInstance, tipPick: GameAction | null) => {
    const p = picks(s, ice, tipPick);
    const inner = innerUnrezzed(s, ice);
    const at = performance.now();
    const j = judge(P, s, ice);
    // The debts (red team S2): labels on the tip's rez line's end board; the judge's rez branch stopped at the server
    let labels: number | undefined;
    if (!inner) {
      try {
        const up = executeAction(structuredClone(s), { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId } as GameAction);
        labels = walkEnd(up, s.activeRun!.server).labels;
      } catch {
        labels = undefined;
      }
    }
    out({
      k: 'w',
      ...cur,
      server: s.activeRun!.server,
      ice: { id: ice.instanceId, title: cardDef(ice).title, cls: iceClass(ice), pos: s.activeRun!.icePosition },
      inner,
      pick: { tip: p.tip, parent: p.parent },
      ms: { parent: p.parentMs },
      judge: { rez: { did: j.rez.did, at: j.rez.at, v: r2(j.rez.value) }, pass: { did: j.pass.did, at: j.pass.at, v: r2(j.pass.value) } },
      debts: { labels, atServer: j.rez.did === 'stopped' && j.rez.at === -1 },
      judgeMs: Math.round(performance.now() - at),
    });
  };

  const wrapCorp = (inner: Agent): Agent =>
    ({
      side: 'corp',
      chooseAction: (state: GameState) => inner.chooseAction(state),
      chooseRez(state: GameState, cards: CardInstance[]) {
        const a = inner.chooseRez?.(state, cards) ?? null;
        const ice = approached(state);
        if (ice && cards.some(c => c.instanceId === ice.instanceId))
          try {
            atWindow(state, ice, a);
          } catch (e) {
            out({ k: 'err', ...cur, e: (e as Error).stack?.slice(0, 300) });
          }
        return a;
      },
    }) as Agent;

  const deal = (pool: string, d: Deal) => {
    const src = `${pool}:${d.seed}`;
    const at = performance.now();
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: wrapCorp(createAgent('corp', 'normal')), runner: createAgent('runner', 'normal') });
    let n = 0;
    for (; n < MAX_STEPS; n++) {
      cur = { src, T: g.state.turnNumber };
      if (!g.step()) break;
    }
    out({ k: 'src', src, steps: n, winner: g.state.winner ?? null, ms: Math.round(performance.now() - at) });
  };

  /** A human file: the picks at each window, then the non-circular read on the branch the game took. */
  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    const src = `human:${file.split('/').pop()}`;
    if (!report.moves?.length) return;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    type Open = { rec: Record<string, any>; server: string; credits: number; logFrom: number };
    let open: Open | undefined;
    const close = (st: GameState) => {
      if (!open) return;
      if (st.activeRun && st.activeRun.server === open.server && !st.winner) return;
      const msgs = (st.log ?? []).slice(open.logFrom).map((e: any) => String(e.message ?? e));
      const did = msgs.some(m => m.startsWith('Run successful on') || m.includes('Breaching anyway')) ? 'access' : msgs.some(m => m.includes('Runner jacked out')) ? 'jacked' : 'stopped';
      out({ ...open.rec, actual: { did, spent: open.credits - st.runner.credits } });
      open = undefined;
    };
    let n = 0;
    for (const move of report.moves as GameAction[]) {
      cur = { src, T: s.turnNumber };
      const w = s.priority;
      const ice = approached(s);
      const window = !open && ice && actingSide(s) === 'corp' && !s.winner && s.pendingPrompts.length === 0 && w && w.holder === 'corp' && s.activePlayer === 'runner' && w.step === 'approach_ice';
      let rec: Record<string, any> | undefined;
      if (window && wantsStop({ ...s, stops: { corp: 'ai', runner: 'ai' } }, 'corp', w))
        try {
          const p = picks(s, ice, undefined);
          P.clear();
          const today = P.asSide('corp', () => P.modelRezParts(s, ice, true));
          const tipParts = asSide('corp', () => modelRezParts(s, ice, true));
          rec = {
            k: 'h',
            ...cur,
            server: s.activeRun!.server,
            ice: { id: ice.instanceId, title: cardDef(ice).title, cls: iceClass(ice), pos: s.activeRun!.icePosition },
            inner: innerUnrezzed(s, ice),
            pick: { tip: p.tip, parent: p.parent, game: rezzes(move, ice) },
            today: today ? { stops: today.stops, gain: r2(today.rez - today.pass) } : null,
            tipParts: tipParts ? { stops: tipParts.stops, gain: r2(tipParts.rez - tipParts.pass) } : null,
          };
        } catch (e) {
          out({ k: 'err', src, T: s.turnNumber, e: (e as Error).stack?.slice(0, 300) });
        }
      try {
        s = executeAction(s, move);
        n++;
      } catch {
        break;
      }
      if (rec) {
        try {
          rec.walk = walkEnd(s, rec.server);
        } catch (e) {
          rec.walk = { kind: `error:${(e as Error).message.slice(0, 60)}` };
        }
        open = { rec, server: rec.server, credits: s.runner.credits, logFrom: (s.log ?? []).length };
      }
      close(s);
    }
    if (open) out({ ...open.rec, actual: { did: 'cut' } });
    out({ k: 'src', src, steps: n, winner: s.winner ?? null });
  };

  const sources: (() => void)[] = [];
  for (const pool of POOLS) {
    if (DEAL_FILES[pool]) {
      for (const d of JSON.parse(readFileSync(DEAL_FILES[pool], 'utf8')) as Deal[]) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push(() => deal(pool, d));
    } else if (pool === 'human') {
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
