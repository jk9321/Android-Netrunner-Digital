/**
 * R-C1 CP2 R-146 step 1 (brief netrunner-ai/runner-rework/briefs/rc1-cp2-r146-card-credits.md rev 0): the trace before
 * the fix. Measurement only. Plays the counts' deals (scripts/runner-rework/cp2/counts.ts, the same records and agents)
 * and, on each run in which credits on the Runner's rig cards fall, writes every fall as it happens: the card, its kind
 * for the walk (walk/runCredits.ts runCreditKind: hosted, stealth or neither), the step's action, the run's phase and
 * encounter, and the engine's log lines of that step ("paid from"). Beside it the walk's line at the run's start (the
 * counts' ask: runLine on the ranking's board) with its first board's hosted and stealth credits and the line's end.
 *
 * Two trees as counts.ts: the source plays and is never asked; the eval copy answers the line.
 *
 *   ARGS="POOL=batch DEALS=1001,1002" npx vite-node scripts/archive/runner-rework/cp2/r146-trace.ts
 *   SHARD=0/8 npx vite-node scripts/archive/runner-rework/cp2/r146-trace.ts -- POOL=batch,nrdb
 * Bar 2 (ruling 15:10Z): each shard's `done` line carries `tally` (pay:<where>:same|split, host:<title>:kept|vanish);
 * sum with scripts/archive/runner-rework/cp2/r146-trace-sum.mjs <dir of shard .txt or .jsonl files>.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const root = process.env.TROOT ?? join(tmpdir(), `r146-trace-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

let S: any;
let E: any;

async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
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
const rigCards = (s: any): any[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const creditMap = (s: any): Map<string, { code: string; title: string; n: number }> =>
  new Map(rigCards(s).filter((c: any) => S.effects.counters(c, 'credit') > 0).map((c: any) => [c.instanceId, { code: c.cardCode, title: S.core.cardDef(c).title, n: S.effects.counters(c, 'credit') }]));
const asRunner = <T>(board: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(board, 'runner', fn));

interface Origin {
  state: any;
  action: any;
  memory: Map<string, string>;
  synergy: boolean;
}
/** counts.ts askBoard: the board and options the ranking asks a run from `o` on. */
function askBoard(o: Origin, server: string): { view: any; board: any; options: any } {
  const view = E.tp.runnerDecisionView(o.state, o.memory);
  const base = { memory: o.memory, wary: o.synergy && E.synergy.tuning.wary };
  const a = o.action;
  if (a?.type === 'INITIATE_RUN') return { view, board: view, options: { ...base, successBonus: E.runs.chainReactionBonus(view, server) } };
  const card = 'cardInstanceId' in (a ?? {}) ? [...rigCards(o.state), ...o.state.runner.grip].find((c: any) => c.instanceId === a.cardInstanceId) : undefined;
  const code = card?.cardCode ?? null;
  const after = a ? E.prompts.simulate(view, a) : null;
  const board = after && (a.type === 'PLAY_OPERATION_OR_EVENT' || after.runner.credits < view.runner.credits) ? E.runnerAI.paidBoard(view, after) : view;
  return { view, board, options: { ...E.prompts.runEventOptions(code ?? '', o.state), ...base } };
}

function playDeal(pool: string, d: Deal) {
  S.clear();
  E.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, c, r)), agents);
  let last: Origin | null = null;
  let run: any = null;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const main = isMain(s);
    const before = run ? creditMap(s) : null;
    const purse0 = s.activeRun && !s.activeRun.accessOnly ? purse(s) : null;
    const logLen = s.log.length;
    if (!g.step()) break;
    const a: any = g.last;
    const after = g.state;
    if (main && s.activePlayer === 'runner') last = { state: s, action: a, memory: new Map(agents.runner.memory ?? []), synergy: !!agents.runner.synergy };
    if (!s.activeRun && after.activeRun && !after.activeRun.accessOnly) {
      const server = after.activeRun.server;
      const o = last && last.state.turnNumber === s.turnNumber ? last : null;
      run = { server, T: after.turnNumber, start: creditMap(after), falls: [] as any[], rises: [] as any[], origin: o, plan: null as any };
      if (o) {
        try {
          E.clear();
          const ask = asRunner(o.state, () => {
            const b = askBoard(o, server);
            return E.runLine.runLine(b.board, server, b.options);
          });
          run.plan = {
            reaches: ask.reaches,
            startCards: ask.startCards ?? null,
            end: ask.end ? { kind: ask.end.kind, hosted: ask.end.hosted, stealth: ask.end.stealth, pool: ask.end.pool, fund: ask.end.fund } : null,
            line: (ask.line ?? []).map((x: any) => JSON.stringify(x)).slice(0, 12),
          };
        } catch (e) {
          run.plan = { error: (e as Error).message.slice(0, 200) };
        }
      }
      last = null;
      continue;
    }
    if (run && before) {
      const now = creditMap(after);
      const logs = after.log.slice(logLen).map((x: any) => x.message ?? x.text ?? JSON.stringify(x)).slice(0, 8);
      for (const [id, b] of before) {
        const n = now.get(id)?.n ?? 0;
        const card = rigCards(s).find((x: any) => x.instanceId === id);
        const kind = card ? E.runCredits.runCreditKind(card) ?? 'neither' : '?';
        if (n < b.n) {
          const ar = s.activeRun;
          run.falls.push({ card: b.title, code: b.code, kind, n: b.n - n, action: a?.type, actor: a?.player, phase: ar?.phase, ice: ar?.encounter ? S.core.cardDef(S.core.findCardAnywhere(s, ar.encounter.iceId) ?? { cardCode: '' })?.title ?? ar.encounter.iceId : null, breached: !!ar?.breached, pool: [s.runner.credits, after.runner.credits], logs });
        }
      }
      for (const [id, x] of now) if ((before.get(id)?.n ?? 0) < x.n) run.rises.push({ card: x.title, n: x.n - (before.get(id)?.n ?? 0), action: a?.type });
    }
    if (purse0 && run) payStep(pool, d.seed, s, after, purse0, a, agents);
    if (run && s.activeRun && (!after.activeRun || after.winner)) {
      if (run.falls.length) {
        const spent = run.falls.reduce((n: number, f: any) => n + f.n, 0);
        const ps = run.plan?.startCards && run.plan?.end ? run.plan.startCards.hosted + run.plan.startCards.stealth - (run.plan.end.hosted + run.plan.end.stealth) : null;
        out({ kind: 'run', pool, seed: d.seed, T: run.T, server: run.server, spent, planCardSpend: ps, start: [...run.start.values()], plan: run.plan, falls: run.falls, rises: run.rises, got: !!after.runsThisTurn?.[after.runsThisTurn.length - 1]?.successful });
      }
      run = null;
    }
  }
}

/**
 * Rev 1 S2: each payment inside a run, its split by source as the engine paid it, against the split the walk's order
 * (traversal.ts pay: fund, hosted, stealth, pool) and V3's purse at the access (runs.ts purseSpend: the cost's own
 * restricted credits, the fund, the kept run credits, the pool) give for the same amount from the same sources.
 */
type Src = { id: string; title: string; kind: string; n: number };
function purse(s: any): { pool: number; fund: number; cards: Src[] } {
  const run = s.activeRun;
  const ids = new Set<string>();
  const cards: Src[] = [];
  const add = (c: any, kind: string) => {
    if (!c || ids.has(c.instanceId) || S.effects.counters(c, 'credit') <= 0) return;
    ids.add(c.instanceId);
    cards.push({ id: c.instanceId, title: S.core.cardDef(c).title, kind, n: S.effects.counters(c, 'credit') });
  };
  for (const id of run.creditHosts ?? []) add(S.core.findCardAnywhere(s, id), 'creditHost');
  for (const c of rigCards(s)) add(c, E.runCredits.runCreditKind(c) ?? 'neither');
  return { pool: s.runner.credits, fund: (run.bonusCredits ?? 0) + (run.badPublicityCredits ?? 0), cards };
}
const tally: Record<string, number> = {};
const T = (k: string, n = 1) => void (tally[k] = (tally[k] ?? 0) + n);
let shown = 0;
function payStep(pool: string, seed: number, s: any, after: any, p0: any, a: any, agents: any) {
  const runAfter = after.activeRun;
  const fundAfter = runAfter ? (runAfter.bonusCredits ?? 0) + (runAfter.badPublicityCredits ?? 0) : p0.fund;
  const logs: string[] = after.log.slice(s.log.length).map((x: any) => x.message);
  const paidLog = logs.filter(m => /^(Runner paid \d+|\d+ \[credit\] paid from)/.test(m));
  if (!paidLog.some(m => /^Runner paid \d+/.test(m)) && !paidLog.length) return;
  const byCard: Record<string, number> = {};
  for (const m of logs) {
    const x = /^(\d+) \[credit\] paid from (.+)\.$/.exec(m);
    if (x) byCard[x[2]] = (byCard[x[2]] ?? 0) + Number(x[1]);
  }
  const amount = logs.reduce((n, m) => n + Number(/^Runner paid (\d+) \[credit\]/.exec(m)?.[1] ?? 0), 0);
  if (amount <= 0) return;
  const fromCards = Object.values(byCard).reduce((n, v) => n + v, 0);
  // The pool's fall is read directly (a step that ends the run takes the fund's record with it: the fund is the rest)
  const fromPool = Math.max(0, p0.pool - after.runner.credits);
  const fromFund = runAfter ? Math.max(0, p0.fund - fundAfter) : Math.max(0, amount - fromCards - fromPool);
  const access = !!s.activeRun?.breached || s.activeRun?.phase === 'access';
  const sum = (k: string[]) => p0.cards.filter((c: Src) => k.includes(c.kind)).reduce((n: number, c: Src) => n + c.n, 0);
  const could = sum(['hosted', 'stealth', 'creditHost']) + p0.fund + (access ? sum(['neither']) : 0);
  if (!could) return;
  // The engine's split by the walk's kinds
  const kindOf = (title: string) => p0.cards.find((c: Src) => c.title === title)?.kind ?? '?';
  const eng: Record<string, number> = { fund: fromFund, pool: fromPool };
  for (const [t, n] of Object.entries(byCard)) eng[kindOf(t)] = (eng[kindOf(t)] ?? 0) + n;
  // The walk's order for the same amount (hosted = creditHost + hosted, as the in-run first state sums them)
  let left = amount;
  const take = (have: number) => {
    const x = Math.min(have, left);
    left -= x;
    return x;
  };
  const restricted = access ? Math.min(eng.neither ?? 0, amount) : 0; // a cost's own credits (Azimat): purseSpend's only
  left -= restricted;
  const walk: Record<string, number> = { neither: restricted, fund: take(p0.fund), hosted: take(sum(['hosted', 'creditHost'])), stealth: take(sum(['stealth'])) };
  walk.pool = left;
  const engNorm: Record<string, number> = { neither: eng.neither ?? 0, fund: eng.fund, hosted: (eng.hosted ?? 0) + (eng.creditHost ?? 0), stealth: eng.stealth ?? 0, pool: eng.pool };
  const same = Object.keys(engNorm).every(k => Math.abs((engNorm[k] ?? 0) - (walk[k] ?? 0)) < 1e-9);
  const where = access ? 'access' : s.activeRun?.encounter ? 'encounter' : s.activeRun?.phase ?? '?';
  const label = paidLog.find(m => /^Runner paid/.test(m))?.replace(/^Runner paid \d+ \[credit\] to /, '').replace(/ on .*| with .*/, '').slice(0, 30) ?? '?';
  // Bar 2's bucket half (ruling 15:10Z): a run credit host's credits in the price's bucket on the live run (cardCredits.ts
  // runPayers: an event's vanish, as the fund they are in planning; an installed host's stay). Branch trees only.
  if (E.cardCredits) {
    for (const p of E.cardCredits.runPayers(s) as any[]) if ((s.activeRun.creditHosts ?? []).includes(p.card.instanceId)) T(`host:${S.core.cardDef(p.card).title}:${p.kept ? 'kept' : 'vanish'}`);
  }
  T(`pay:${where}`);
  T(`pay:${where}:${same ? 'same' : 'split'}`);
  if (!same) T(`split:${where}:${label.split(' ')[0]}:${Object.keys(byCard).join('+') || 'pool'}`);
  // The line asked at this decision (reader 2's ask), for a Runner action with no prompt open: its rest-of-run card spend
  let line: any = null;
  if (a?.player === 'runner' && !S.core.activePrompt(s) && !access) {
    try {
      E.clear();
      const memory = new Map(agents.runner.memory ?? []);
      line = asRunner(s, () => {
        const v = E.tp.runnerDecisionView(s, memory);
        const x = E.runLine.runLine(v, s.activeRun.server, E.inRun.inRunOptions(v, memory, false));
        return x.refused ? { refused: x.refused } : { first: x.line[0] ?? null, start: x.startCards, end: x.end && { hosted: x.end.hosted, stealth: x.end.stealth, fund: x.end.fund, pool: x.end.pool } };
      });
    } catch (e) {
      line = { error: (e as Error).message.slice(0, 120) };
    }
  }
  if (!same || shown < 40) {
    shown++;
    out({ kind: 'pay', pool, seed, T: s.turnNumber, server: s.activeRun.server, where, action: a?.type, actor: a?.player, amount, same, eng: engNorm, walk, sources: p0.cards, fund: p0.fund, logs: paidLog.slice(0, 4), line });
  }
}

async function main() {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  {
    const [ai, po, core, decks, hv, ev, vm, iv, effects] = await load(process.cwd(), ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'core/engine/cardEffects.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, effects, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const edir = join(root, 'eval');
    mkdirSync(edir, { recursive: true });
    cpSync(resolve('src'), join(edir, 'src'), { recursive: true });
    const files = ['core/index.ts', 'ai/runs.ts', 'ai/runner/runLine.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'ai/synergy.ts', 'ai/runnerAI.ts', 'ai/walk/runCredits.ts', 'ai/runner/inRun.ts'];
    const [core, runs, runLine, tp, hv, prompts, vm, pricing, ev, iv, synergy, runnerAI, runCredits, inRun] = await load(edir, files);
    const cardCredits = existsSync(join(edir, 'src/ai/runner/cardCredits.ts')) ? (await load(edir, ['ai/runner/cardCredits.ts']))[0] : null;
    E = { core, runs, runLine, tp, hv, prompts, vm, pricing, synergy, runnerAI, runCredits, inRun, cardCredits, clear: clearOf(hv, ev, vm, iv) };
  }
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  for (const src of mine) {
    try {
      playDeal(src.pool, src.d);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, tally });
  rmSync(root, { recursive: true, force: true });
}
main();
