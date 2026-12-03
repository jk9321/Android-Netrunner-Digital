/**
 * R-C1 CP2 V8 bar 3 (brief runner-rework/briefs/rc1-cp2-v8-known-ice.md rev 1, S3): the walk's fold against the
 * playing Corp. The games are BASE's (git archive of BASE's src, played by the Normal agents: the games of v8.md's
 * count), so the runs are the ones that count met. At each run that begins on a server with an unrezzed ice the Runner
 * knows (runnerKnows, rules 1.12.5 / 7.1.2), this checkout's walk (V8's runLine, the eval tree) is asked the run as
 * the ranking asks it, and its best line's Corp steps at each known ice (`{ kind: 'corp', what: 'rez' }`) are read: the
 * fold's choice, rez or pass. The game then goes on, and at each approach of a known unrezzed ice (rule 6.9.2c, the
 * Corp's rez window) the Corp's money and the ice's rez cost (the engine's, rezCostOf) are read: could it pay, and did
 * the ice end the run rezzed (the playing Corp's choice).
 *
 * Rows: `pay` the approaches of a known ice the Corp could pay; `play:rez` of those the playing Corp rezzed; `fold:rez`
 * and `fold:pass` of those the walk's line names a choice at; `fold:none` the line names none (it ends before the ice, or
 * the walk's Corp could not pay there). Also the line's choices on every run (`line:rez`, `line:pass`). Bar 3: the
 * fold's rate (rez / (rez + pass)) against the play's (play:rez / pay); more than 25 points above goes to the coordinator.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/cp2/v8-rez-rate.ts -- POOL=batch,nrdb BASE=<full sha>
 *   sum: node scripts/archive/runner-rework/cp2/v8-rez-rate-sum.mjs <dir of shard .txt files>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { armSource } from '../../../tag-owner/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const BASE = process.env.BASE ?? '';
const SAMPLES = Number(process.env.SAMPLES ?? 12);
const root = process.env.TROOT ?? join(tmpdir(), `v8-rez-rate-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

let S: any; // the game's tree (BASE)
let E: any; // the walk's tree (this checkout)

const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];
const kept: Record<string, number> = {};
function sample(cls: string, x: Record<string, unknown>) {
  const n = (kept[cls] = (kept[cls] ?? 0) + 1);
  if (n <= SAMPLES) samples.push({ cls, ...x });
}

async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of files) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  return mods;
}
const clearOf = (hv: any, ev: any, vm: any, iv: any) => () => {
  hv.clearHandCaches();
  ev.clearDamageThreats();
  vm.clearBuildTargets?.();
  iv.clearDeckShares?.();
  vm.valueLoops?.clear();
};
const isMain = (s: any) => !s.winner && S.core.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !S.core.activePrompt(s) && (!s.priority || s.priority.holder === s.activePlayer);
const asRunner = <T>(board: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(board, 'runner', fn));

interface Origin {
  state: any;
  action: any;
  memory: Map<string, string>;
  synergy: boolean;
}
/** The board and options the ranking asks a run from `o` on (runnerAI.ts rankMainActions / scoreMain; cp2/counts.ts). */
function askBoard(o: Origin, server: string): { board: any; options: any } {
  const view = E.tp.runnerDecisionView(o.state, o.memory);
  const base = { memory: o.memory, wary: o.synergy && E.synergy.tuning.wary };
  const a = o.action;
  if (a?.type === 'INITIATE_RUN') return { board: view, options: { ...base, successBonus: E.runs.chainReactionBonus(view, server) } };
  const card = 'cardInstanceId' in (a ?? {}) ? [...o.state.runner.grip, ...o.state.runner.rig.resources, ...o.state.runner.rig.programs, ...o.state.runner.rig.hardware].find((c: any) => c.instanceId === a.cardInstanceId) : undefined;
  const code = card?.cardCode ?? '';
  const after = a ? E.prompts.simulate(view, a) : null;
  const board = after && (a.type === 'PLAY_OPERATION_OR_EVENT' || after.runner.credits < view.runner.credits) ? E.runnerAI.paidBoard(view, after) : view;
  return { board, options: { ...E.prompts.runEventOptions(code, o.state), ...base } };
}

/** One known ice of a run: the fold's choice and what the game did at its approach. */
interface Met {
  code: string;
  fold: 'rez' | 'pass' | 'none';
  approached: boolean;
  pay: boolean;
  credits: number;
  cost: number;
  rezzed: boolean;
}

function playDeal(pool: string, d: Deal) {
  S.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, c, r)), agents);
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  P('games');
  let last: Origin | null = null;
  let run: { server: string; T: number; met: Map<string, Met> } | null = null;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const main = isMain(s);
    if (!g.step()) break;
    const after = g.state;
    if (main) last = { state: s, action: g.last, memory: new Map(agents.runner.memory ?? agents.runner.knownCards?.() ?? []), synergy: !!agents.runner.synergy };
    // A run begins on a server with a known unrezzed ice
    if (!s.activeRun && after.activeRun && !after.activeRun.accessOnly) {
      const server = after.activeRun.server;
      const known = (after.corp.servers[server]?.ice ?? []).filter((x: any) => !x.isRezzed && x.runnerKnows);
      const o = last && last.state.turnNumber === s.turnNumber ? last : null;
      last = null;
      if (known.length) {
        P('runs');
        const met = new Map<string, Met>(known.map((x: any) => [x.instanceId, { code: x.cardCode, fold: 'none', approached: false, pay: false, credits: 0, cost: 0, rezzed: false }]));
        if (o) {
          try {
            E.clear();
            const ask = asRunner(o.state, () => {
              const b = askBoard(o, server);
              return E.runLine.runLine(b.board, server, b.options);
            });
            P('asked');
            for (const step of ask.line ?? []) {
              if (step.kind !== 'corp' || step.what !== 'rez' || !met.has(step.ice)) continue;
              met.get(step.ice)!.fold = step.choice === 'rez' ? 'rez' : 'pass';
              P(`line:${step.choice === 'rez' ? 'rez' : 'pass'}`);
            }
          } catch (e) {
            P('askError');
            if ((kept.askError = (kept.askError ?? 0) + 1) <= 3) out({ kind: 'askError', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
          }
        } else P('noOrigin');
        run = { server, T: s.turnNumber, met };
      }
    }
    if (run && after.activeRun && after.activeRun.server === run.server) {
      const sv = after.corp.servers[run.server];
      const p = after.activeRun.icePosition;
      const at = after.activeRun.phase === 'approach_ice' && p !== null && !after.activeRun.positionEmpty ? sv?.ice[p] : undefined;
      const m = at && run.met.get(at.instanceId);
      if (m && !m.approached && !at.isRezzed) {
        m.approached = true;
        m.cost = S.core.rezCostOf(after, at);
        const def = S.core.getCardDefinition(at.cardCode);
        m.credits = S.core.availableCredits(after, 'corp', def ? { kind: 'rez', card: def } : undefined);
        m.pay = m.credits >= m.cost;
      }
      for (const x of sv?.ice ?? []) if (x.isRezzed && run.met.get(x.instanceId)?.approached) run.met.get(x.instanceId)!.rezzed = true;
    }
    // The run ends
    if (run && (!after.activeRun || after.winner)) {
      for (const [id, m] of run.met) {
        if (!m.approached) {
          P(`unapproached:fold:${m.fold}`);
          continue;
        }
        P('approached');
        if (!m.pay) {
          P(`noPay:fold:${m.fold}`);
          continue;
        }
        P('pay');
        if (m.rezzed) P('play:rez');
        P(`fold:${m.fold}`);
        P(`pair:${m.fold}:${m.rezzed ? 'rez' : 'pass'}`);
        if (m.fold !== 'none' && (m.fold === 'rez') !== m.rezzed) sample(`differ:${m.fold}`, { pool, seed: d.seed, T: run.T, server: run.server, ice: id, code: m.code, credits: m.credits, cost: m.cost, play: m.rezzed ? 'rez' : 'pass' });
        bump(`code:${m.code}:pay`);
        if (m.rezzed) bump(`code:${m.code}:play`);
        if (m.fold === 'rez') bump(`code:${m.code}:fold`);
      }
      run = null;
    }
  }
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  // The game's tree: BASE's src (git archive), or this checkout's when BASE is unset
  const srcDir = BASE ? ((process.env.ARM_BASE = BASE), dirname(armSource(root, shard))) : process.cwd();
  {
    const [ai, po, core, decks, hv, ev, vm, iv] = await load(srcDir, ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const edir = join(root, 'eval');
    mkdirSync(edir, { recursive: true });
    cpSync(resolve('src'), join(edir, 'src'), { recursive: true });
    const files = ['ai/runs.ts', 'ai/runner/runLine.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'ai/synergy.ts', 'ai/runnerAI.ts'];
    const [runs, runLine, tp, hv, prompts, vm, pricing, ev, iv, synergy, runnerAI] = await load(edir, files);
    E = { runs, runLine, tp, hv, prompts, pricing, synergy, runnerAI, clear: clearOf(hv, ev, vm, iv) };
  }
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE || null });
  for (const src of mine) {
    try {
      playDeal(src.pool, src.d);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, rows, samples, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `v8-rez-rate-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
