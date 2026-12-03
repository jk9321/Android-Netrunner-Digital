/**
 * R-C1 W2 bar 6, plan then play (brief rc1-w2-readers-move.md bar 6; plan Part W2, finding 17; Rev 1 M5): on a run
 * whose server's ice the Runner all knew at the run's start, the step taken at each of its decisions is the planned
 * line's, unless the board changed in a way the plan could not know. Measurement only: src is read, never patched.
 *
 * Unit: a run of the deciding Normal Runner at the top level of a game (the pools' deals played by the Normal agents on
 * this checkout's src). The plan is the walk asked at the run's first decision, with the options the agent reads
 * (runner/inRun.ts inRunOptions, its memory and wary); the line's steps are played off as the engine judge plays them
 * (tests/helpers/walkJudge.ts: a break step stays until its subroutines are broken). At each Runner decision of the
 * run, the planned step (the translator on the line left) against the step the agent took:
 *   same       the planned step
 *   excused    a difference after the board changed since the plan, by class: `rez` (a card rezzed on the server),
 *              `corp` (the Corp's credits moved: a paid ability), `corpChoice` (the Corp answered a prompt: its branch
 *              may differ from the walk's worst, M5), `root` (an unknown root card met). The plan is read again from
 *              this board and counted from there (a re-plan)
 *   tie        a difference with no change, the step taken worth the planned one within 1e-9 (each step's board
 *              asked again: the walk's worth from it, reader 3's run term)
 *   better     a difference with no change, the step taken worth more than the planned one by more than 1e-9 (the
 *              plan was not the walk's best from this board)
 *   departure  a difference with no change, the step taken worth less than the planned one by more than 1e-9 (bar 6:
 *              0 unexplained)
 *   gap        the translator has no action for the plan's step
 *   (worth: the step's board terms plus the run term from the board it leaves, as reader 3 prices an answer; RUN_TERM_ONLY=1
 *   reads the run term alone, the first reading)
 * Unrezzed ice met, then rezzed (the second class): the run is counted from the re-plan after the rez.
 * runBegin (the Runner rework ruling 2026-11-30 02:11Z): the answer at a run-begin trash prompt (a firstRunTrashForCost
 * card: Knickknack O'Brian) against the run's line at its click (the walk asked before the run, its trashForCost step):
 * `runBegin:same`, `runBegin:differs` (sampled), `runBegin:noStep` (the line had no step for it). The plan above is asked
 * at the run's first decision the walk answers, after this prompt, so it never saw this step (bar 6 hid 1001 and 1471).
 * Also: reader 3's run term past its bound (inRunStats.deep, "today's" 0.8 term) and the in-run readers' refusals and
 * gaps, per pool.
 *
 *   SHARD=0/64 npx vite-node scripts/archive/runner-rework/w2-plan-play.ts -- POOL=batch,nrdb
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/archive/runner-rework/w2-plan-play.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { actingSide, activePrompt, createInitialGameState, getLegalActions, type GameAction, type GameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { clearHandCaches } from '../../../src/ai/handValues';
import { clearDamageThreats } from '../../../src/ai/effectValues';
import { tuning } from '../../../src/ai/synergy';
import { inRunOptions, inRunStats, runRest } from '../../../src/ai/runner/inRun';
import { runLine } from '../../../src/ai/runner/runLine';
import { gatherRun } from '../../../src/ai/runner/walkView';
import { translate, type LineAt } from '../../../src/ai/runner/walkTranslate';
import { simulate, walkStepTerms } from '../../../src/ai/prompts';
import { CARDS } from '../../../src/ai/cards';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const SAMPLES = Number(process.env.SAMPLES ?? 20);
const EPS = 1e-9;
/** The first reading's measure (the run term alone), kept to read the two side by side. */
const RUN_TERM_ONLY = process.env.RUN_TERM_ONLY === '1';
/** `T:server`: every Runner decision of that run printed (a departure's board read). */
const TRACE = process.env.TRACE ?? '';
const DUMP = process.env.DUMP ?? '';
const dumped: Record<string, GameState> = {};
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

/** What the plan could not know: the server's cards' rez state, the Corp's credits, the Corp's prompt answers. */
const signature = (s: GameState, server: string) => {
  const sv = s.corp.servers[server];
  return { rez: JSON.stringify([...(sv?.ice ?? []), ...(sv?.root ?? [])].map(c => `${c.instanceId}${c.isRezzed ? '+' : '-'}`)), corp: s.corp.credits };
};
const allKnown = (s: GameState, server: string) => (s.corp.servers[server]?.ice ?? []).every(c => c.isRezzed);

interface Plan {
  key: string;
  server: string;
  at: LineAt;
  sig: { rez: string; corp: number };
  /** The Runner's pool and clicks at the plan (a departure's board read: the walk asked again with them). */
  at0: { credits: number; clicks: number };
  corpChoice: boolean;
  /** Counted: every ice known at the plan (the run's start, or the re-plan after a rez). */
  counted: boolean;
  /** A departure or tie was taken: read again at the next decision (not a new run). */
  stale?: boolean;
}

const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];

function sameAction(a: GameAction | undefined, b: GameAction | null | undefined) {
  return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A step's worth as reader 3 prices an answer (prompts.ts walkAnswers, inRun.ts rest): the board terms the step itself
 * moves (walkStepTerms: what it pays, loses, takes; a card lost by chance priced in the run term, the walk's damage mark) plus the walk's worth from the board it leaves (the run term; the
 * run over: 0). The run term alone leaves out the step's own price (a click, a Botulus counter, the damage let through),
 * so it ranks a step that pays now below one that pays inside the board it leaves (bar 6's first reading, 22:10Z).
 */
function worthSplit(s: GameState, a: GameAction, memory: any, wary: boolean): [number, number] {
  const next = simulate(s, a);
  if (!next) return [-Infinity, 0];
  const step = walkStepTerms(s, next);
  return [step.terms, runRest(next, memory, wary, step.lost) ?? 0];
}
function worthAfter(s: GameState, a: GameAction, memory: any, wary: boolean): number {
  const [terms, rest] = worthSplit(s, a, memory, wary);
  return RUN_TERM_ONLY ? rest : terms + rest;
}

/** A departure's board read (each departure is read with its sample board): the walk asked again here, the cards, the prompt. */
function detail(s: GameState, took: GameAction, planned: GameAction, plan: Plan, memory: any, wary: boolean) {
  const code = (a: any) => {
    const id = a?.cardInstanceId ?? a?.breakerInstanceId;
    if (!id) return undefined;
    const all = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])];
    return all.find((c: any) => c.instanceId === id)?.cardCode;
  };
  const p: any = activePrompt(s);
  const now = runLine(s, plan.server, inRunOptions(s, memory, wary));
  const t = now.refused ? null : translate(s, getLegalActions(s, 'runner'), { line: [...now.line], rig: now.rig, plans: now.plans });
  const short = (x: unknown) => JSON.stringify(x)?.slice(0, 400);
  // The walk asked here again with the plan's pool and clicks: a step that moves back to the plan's names the price read at the ask
  const asAt0 = { ...s, runner: { ...s.runner, credits: plan.at0.credits, clicks: plan.at0.clicks } };
  const then = runLine(asAt0, plan.server, inRunOptions(asAt0, memory, wary));
  const thenStep = then.refused ? then.refused : short(then.line[0]);
  return {
    tookCard: code(took),
    plannedCard: code(planned),
    prompt: p ? { source: p.source, options: (p.options ?? []).map((o: any) => o.id ?? o.optionId ?? o.label) } : null,
    fresh: now.refused ? { refused: now.refused } : { worth: now.worth, action: t?.action, step: short(t?.step), line: short(now.line) },
    planLine: short(plan.at.line),
    at0: plan.at0,
    freshAtPlanPool: thenStep,
    // The walk's purse and parts as asked here and with the plan's pool (a departure's price, read field by field)
    purse: [s, asAt0].map(b => {
      const q = gatherRun(b, plan.server, inRunOptions(b, memory, wary));
      return typeof q === 'string' ? q : { pool: q.pool, hosted: q.first.hosted, stealth: q.first.stealth, clicks: q.first.clicks };
    }),
    parts: [now.parts, then.parts],
    rig: [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => `${c.cardCode}${Object.keys(c.tokens ?? {}).length ? JSON.stringify(c.tokens) : ''}`),
    encounter: s.activeRun?.encounter ? { boosts: s.activeRun.encounter.boosts, broken: (s.activeRun.encounter as any).brokenSubroutines } : null,
    split: { took: worthSplit(s, took, memory, wary), planned: worthSplit(s, planned, memory, wary) },
    credits: s.runner.credits,
    clicks: s.runner.clicks,
    grip: s.runner.grip.length,
  };
}

function playDeal(pool: string, d: Deal) {
  clearHandCaches();
  clearDamageThreats();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const runner: any = createAgent('runner', 'normal');
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { runner, corp: createAgent('corp', 'normal') });
  let plan: Plan | null = null;
  // The run's line at its click: its run-begin trash step (the card's instance id, null for none; undefined: no step)
  let begin: { key: string; card: string | null | undefined } | null = null;
  const before = { ...rows };
  inRunStats.on = true;
  const stats0 = { ...inRunStats };
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const run = s.activeRun;
    const prompt = activePrompt(s);
    const side = actingSide(s);
    const inRun = !!run && !run.breached && !run.isSuccessful && run.phase !== 'access' && side === 'runner';
    let expected: { action: GameAction; step: any } | undefined;
    const memory = runner.memory;
    const wary = !!runner.synergy && tuning.wary;
    if (inRun) {
      const key = `${s.turnNumber}|${s.runsThisTurn.length}|${run.server}`;
      const replan = (why: string | null) => {
        const a = runLine(s, run.server, inRunOptions(s, memory, wary));
        if (a.refused) return null;
        if (why) bump(`replan:${why}`);
        return { key, server: run.server, at: { line: [...a.line], rig: a.rig, plans: a.plans }, sig: signature(s, run.server), at0: { credits: s.runner.credits, clicks: s.runner.clicks }, corpChoice: false, counted: allKnown(s, run.server) } as Plan;
      };
      if (!plan || plan.key !== key) {
        plan = replan(null);
        if (plan) bump(plan.counted ? 'runs:known' : 'runs:unknownIce');
      } else {
        const now = signature(s, run.server);
        const why = plan.stale ? 'afterDifference' : now.rez !== plan.sig.rez ? 'rez' : now.corp !== plan.sig.corp ? 'corp' : plan.corpChoice ? 'corpChoice' : null;
        if (why) {
          const was = plan;
          plan = replan(why) ?? was;
          if (plan !== was && !was.counted && plan.counted) bump('runs:knownAfterRez');
        }
      }
      if (plan) {
        const legal = getLegalActions(s, 'runner');
        const t = translate(s, legal, plan.at);
        expected = t ? { action: t.action, step: t.step } : undefined;
        if (plan.counted && !t) {
          bump('gap');
          // A gap's board (the translator found no step of the plan's line for it), kept as a sample to be read
          if (samples.length < SAMPLES) samples.push({ gap: true, pool, seed: d.seed, T: s.turnNumber, server: plan.server, prompt: (prompt as any)?.source ?? null, legal: [...new Set(legal.map(a => a.type))], line: JSON.stringify(plan.at.line).slice(0, 300), credits: s.runner.credits, clicks: s.runner.clicks, grip: s.runner.grip.length });
        }
      }
    }
    const corpPrompt = !!prompt && prompt.side === 'corp' && !!run;
    const src: any = prompt && 'source' in prompt ? prompt.source : null;
    const beginPrompt = !!run && !!prompt && prompt.side === 'runner' && src?.step === 'trash' && !!CARDS[src.cardCode]?.holdFacts?.firstRunTrashForCost && begin?.key === `${s.turnNumber}|${s.runsThisTurn.length}|${run.server}`;
    const logAt = s.log.length;
    if (!g.step()) break;
    const took = g.last;
    // DUMP=file with TRACE: each traced board kept, by its trace index (a pin's fixture)
    if (DUMP && TRACE && inRun && TRACE === `${s.turnNumber}:${run.server}`) dumped[String(Object.keys(dumped).length)] = s;
    if (TRACE && inRun && TRACE === `${s.turnNumber}:${run.server}`)
      out({ kind: 'trace', credits: s.runner.credits, clicks: s.runner.clicks, grip: s.runner.grip.length, prompt: (prompt as any)?.source, took, expected: expected?.action, step: JSON.stringify(expected?.step ?? null).slice(0, 200), line: JSON.stringify(plan?.at.line ?? null).slice(0, 300), log: g.state.log.slice(logAt).map(l => l.message) });
    if (took?.type === 'INITIATE_RUN' && took.player === 'runner') {
      const a = runLine(s, took.targetServerId, { memory: runner.memory, wary: !!runner.synergy && tuning.wary });
      const st: any = a.refused ? undefined : a.line.find(x => x.kind === 'trashForCost');
      begin = { key: `${s.turnNumber}|${s.runsThisTurn.length + 1}|${took.targetServerId}`, card: st ? (st.card === null ? null : a.rig[st.card]) : undefined };
    }
    if (beginPrompt && took?.type === 'RESOLVE_PROMPT' && begin) {
      const ids: string[] = (took.choice as any)?.cardInstanceIds ?? [];
      const want = begin.card;
      const cls = want === undefined ? 'noStep' : (want === null ? ids.length === 0 : ids.length === 1 && ids[0] === want) ? 'same' : 'differs';
      bump(`runBegin:${cls}`);
      if (cls === 'differs' && samples.length < SAMPLES) samples.push({ runBegin: true, pool, seed: d.seed, T: s.turnNumber, server: run!.server, card: src.cardCode, took: ids, line: want, credits: s.runner.credits });
      begin = null;
    }
    if (corpPrompt && plan) plan.corpChoice = true;
    if (inRun && plan && expected && took) {
      if (sameAction(took, expected.action)) {
        if (plan.counted) bump('same');
        const k = expected.step ? plan.at.line.indexOf(expected.step) : -1;
        if (k >= 0 && (expected.step.kind !== 'break' || expected.action.type === 'CONTINUE_RUN')) plan.at.line.splice(k, 1);
      } else if (plan.counted) {
        const wt = worthAfter(s, took, memory, wary);
        const we = worthAfter(s, expected.action, memory, wary);
        const cls = wt < we - EPS ? 'departure' : wt > we + EPS ? 'better' : 'tie';
        bump(cls);
        if (cls === 'departure' && samples.length < SAMPLES)
          samples.push({ pool, seed: d.seed, T: s.turnNumber, server: plan.server, took, planned: expected.action, step: expected.step, wt, we, ice: s.corp.servers[plan.server]?.ice.map(c => `${c.cardCode}${c.isRezzed ? '' : '*'}`), ...detail(s, took, expected.action, plan, memory, wary) });
        // read again at the next decision (the agent re-asks; so does the plan)
        plan.stale = true;
      }
    }
  }
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => v));
  const stats = Object.fromEntries((['asked', 'refused', 'gaps', 'deep'] as const).map(k => [k, inRunStats[k] - stats0[k]]));
  out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, rows: delta, inRun: stats });
}

function main() {
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    try {
      playDeal(pool, d);
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  if (DUMP) writeFileSync(DUMP, JSON.stringify(dumped));
  out({ kind: 'done', shard, rows, samples });
}
main();
