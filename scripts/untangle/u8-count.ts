/**
 * Untangle U8 step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u8-step0-stoppers.md, rev 0): the Corp's run
 * stoppers (LEO, Proprionegation, The Red Room, Perfect Recall, Event Horizon, B-1001; Anoetic Void's prompt), today's
 * thresholds against one stop/let-in compare, judged by engine continuations. Scripts only.
 *
 * The source games are played by this checkout's src (never asked or cleared by the count, RULE-SCRIPT-RULES). Every
 * question goes to a patched copy (u8-lib.ts: hooks only, no value changed):
 *   play   at each Corp window of the game at approach_server where a stopper ability is legal, and at each Anoetic Void
 *          prompt, the copy's fresh Normal Corp is asked on a copy of the state; the hook records today's answer and what
 *          decided it, and the compare (u8-lib.ts) per legal stopper and reader. Then the judge: engine continuations from
 *          the real state, the stopper used and not (Anoetic Void: yes and no), each to the end of the Runner's turn.
 *   reply  at each Corp main-phase decision, the copy's fresh Normal Corp asked: every stopper window and Anoetic Void
 *          prompt its look-ahead meets, recorded the same way (no judge).
 * Pools (POOL): batch (the 221 deals of g1 45444888753), nrdb (the 110 of NRDB g1 45458221138), human (the recorded
 * games replayed), stopper (u8-decks.ts: each Corp deck holding a stopper against every Runner deck once). SHARD=k/n takes
 * every n-th source. JSON lines on stdout: `w` (a play window), `rw` (a reply window), `src` (a source's totals), `err`.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u8-count.ts
 *   ARGS="POOL=stopper DEALS=8001 MAX_STEPS=400" npx vite-node scripts/untangle/u8-count.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, actingSide, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, wantsStop } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { evaluate } from '../../src/ai/evaluate';
import { deckGameSetup } from '../../src/data/decks';
import { U8_DECKS, stopperDeals } from './u8-decks';
import { AV_MSG, READERS, STOPPERS, Tree, afterBoard, afterValue, codeOf, judgeArm, letIn, legalStoppers, loadTree, makeTree, r2 } from './u8-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human,stopper').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const REPLY = process.env.REPLY !== '0';
const JUDGE = process.env.JUDGE !== '0';
const MAX_MS = Number(process.env.MAX_MS ?? 100 * 60_000);
const started = Date.now();
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
function dealState(d: Deal): GameState {
  const c = U8_DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = U8_DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return createInitialGameState(deckGameSetup(d.seed, c, r));
}

const isStopperAction = (t: Tree, s: GameState, a: GameAction | null | undefined) => !!a && !!STOPPERS[codeOf(t, s, a)];
const name = (t: Tree, s: GameState, a: GameAction | null | undefined) => (a ? (STOPPERS[codeOf(t, s, a)] ?? a.type) : null);

/** runStopper (corp/rez.ts) replayed on the view: which stopper today's rule takes, and why (the identity check). */
function todayRule(t: Tree, view: GameState, importance: number, synergy: boolean): { pick: GameAction | null; why: string } {
  const legal = t.core.getLegalActions(view, 'corp') as GameAction[];
  const leo = legal.find(a => a.type === 'USE_ABILITY' && codeOf(t, view, a) === '35035');
  if (leo && t.leoGain(view, leo, synergy) > 0) return { pick: leo, why: 'leoGain>0' };
  if (importance < 6) return { pick: null, why: leo ? 'leoGain<=0,imp<6' : 'imp<6' };
  const archivesAgenda = view.corp.archives.faceDown.some((c: any) => t.core.cardDef(c).type_code === 'agenda');
  for (const a of legal) {
    if (a.type !== 'USE_ABILITY') continue;
    const code = codeOf(t, view, a);
    if (code === '35048' && !archivesAgenda && view.activeRun?.server !== 'archives') return { pick: a, why: 'imp>=6' };
    if (code === '36045') return { pick: a, why: 'imp>=6' };
    if (code === '36035' && t.perfectRecallTarget(view)) return { pick: a, why: 'imp>=6,prTarget' };
  }
  if (importance >= 7) {
    const h = legal.find(a => a.type === 'USE_ABILITY' && codeOf(t, view, a) === '36058');
    if (h) return { pick: h, why: 'imp>=7' };
  }
  return { pick: null, why: 'imp>=6,none' };
}

async function main() {
  const t: Tree = await loadTree(makeTree(join(process.env.TROOT ?? '.u8-tree', String(shard))));
  let scope: 'off' | 'play' | 'reply' = 'off';
  let cur: { src: string; T: number; step: number } = { src: '', T: 0, step: 0 };
  let recs: any[] = [];
  const stats: Record<string, number> = {};
  const add = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);
  const H: any = { busy: false };
  (globalThis as any).__u8 = H;

  /** The compare at a stopper window (the view the decision read). */
  H.rez = (view: GameState, _cards: CardInstance[], synergy: boolean, today: GameAction | null, ms: number, pre: string | null, depth = 0) => {
    if (scope === 'off' || view.activeRun?.phase !== 'approach_server') return;
    H.busy = true;
    try {
      const stoppers = legalStoppers(t, view);
      if (!stoppers.length) return;
      const run = view.activeRun!;
      const dest = t.runDestination(run);
      const at = performance.now();
      const importance = t.serverImportance(view, view.corp.servers[dest], synergy);
      const rule = todayRule(t, view, importance, synergy);
      const ruleMs = performance.now() - at;
      const tc = performance.now();
      const lets: Record<string, number> = {};
      const readerMs: Record<string, number> = {};
      for (const r of READERS) {
        const a0 = performance.now();
        lets[r] = letIn(t, view, r);
        readerMs[r] = performance.now() - a0;
      }
      const each = stoppers.map(a => {
        const a0 = performance.now();
        const after = afterBoard(t, view, a, synergy);
        const afterMs = performance.now() - a0;
        const gain: Record<string, number | string> = {};
        for (const r of READERS) {
          const a1 = performance.now();
          gain[r] = after ? afterValue(t, after, r) - lets[r] : -Infinity;
          readerMs[r] += performance.now() - a1;
        }
        const code = codeOf(t, view, a);
        return {
          card: STOPPERS[code],
          id: (a as any).cardInstanceId,
          ended: after ? !after.activeRun : null,
          afterMs: Math.round(afterMs * 10) / 10,
          gain: Object.fromEntries(READERS.map(r => [r, r2(gain[r] as number)])),
          leoGain: code === '35035' ? r2(t.leoGain(view, a, synergy)) : undefined,
        };
      });
      const pick: Record<string, string | null> = {};
      for (const r of READERS) {
        let best: (typeof each)[number] | null = null;
        for (const e of each) if (Number(e.gain[r]) > 0 && (!best || Number(e.gain[r]) > Number(best.gain[r]))) best = e;
        pick[r] = best ? best.card : null;
      }
      const compareMs = performance.now() - tc;
      const archivesAgenda = view.corp.archives.faceDown.some((c: any) => t.core.cardDef(c).type_code === 'agenda');
      recs.push({
        kind: 'stop',
        depth,
        server: run.server,
        dest,
        importance: r2(importance),
        rootAgenda: (view.corp.servers[dest]?.root ?? []).some((c: any) => t.core.cardDef(c).type_code === 'agenda'),
        archivesAgenda,
        prTarget: !!t.perfectRecallTarget(view),
        runnerCredits: view.runner.credits,
        runnerClicks: view.runner.clicks,
        runnerScore: view.runner.score,
        corpScore: view.corp.score,
        corpCredits: view.corp.credits,
        stoppers: each,
        today: name(t, view, today),
        todayStop: isStopperAction(t, view, today) ? name(t, view, today) : null,
        pre: pre ? t.core.cardDef(findCardAnywhere(view, pre) ?? { cardCode: '' })?.title ?? pre : null,
        rule: name(t, view, rule.pick),
        why: rule.why,
        lets: Object.fromEntries(READERS.map(r => [r, r2(lets[r])])),
        pick,
        ms: { today: r2(ms), rule: r2(ruleMs), compare: r2(compareMs), ...Object.fromEntries(READERS.map(r => [r, r2(readerMs[r])])) },
      });
    } catch (e) {
      add('hookErr');
      out({ k: 'err', ...cur, scope, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      H.busy = false;
    }
  };

  /** Anoetic Void's prompt: today's answer (runAnswer, else the fallback) and the compare of yes against no. */
  H.prompt = (view: GameState, answer: GameAction, synergy: boolean, ms: number, depth = 0) => {
    if (scope === 'off') return;
    const p: any = t.core.activePrompt(view);
    if (!p || !String(p.message ?? '').startsWith(AV_MSG)) return;
    H.busy = true;
    try {
      const tc = performance.now();
      const act = (optionId: string): GameAction => ({ type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId } }) as any;
      const yesLegal = t.core.isLegalAction(view, act('yes'));
      const yes = yesLegal ? afterBoard(t, view, act('yes'), synergy) : null;
      const no = afterBoard(t, view, act('no'), synergy);
      const gain: Record<string, number | string> = {};
      for (const r of READERS) gain[r] = yes && no ? r2(afterValue(t, yes, r) - afterValue(t, no, r)) : 'n/a';
      const pick: Record<string, string> = {};
      for (const r of READERS) pick[r] = Number(gain[r]) > 0 ? 'yes' : 'no';
      const run = view.activeRun;
      const breached = run ? { ...view, activeRun: { ...run, server: t.runDestination(run), redirectToHq: false } } : view;
      recs.push({
        kind: 'av',
        depth,
        server: run?.server,
        rootAgenda: run ? (view.corp.servers[t.runDestination(run)]?.root ?? []).some((c: any) => t.core.cardDef(c).type_code === 'agenda') : false,
        runLoss: r2(run ? t.runLoss(breached) : 0),
        yesLegal,
        yesEnded: yes ? !yes.activeRun : null,
        runnerCredits: view.runner.credits,
        runnerScore: view.runner.score,
        corpCredits: view.corp.credits,
        hq: view.corp.hq.length,
        today: (answer as any)?.choice?.optionId ?? answer?.type,
        gain,
        pick,
        ms: { today: r2(ms), compare: r2(performance.now() - tc) },
      });
    } catch (e) {
      add('hookErr');
      out({ k: 'err', ...cur, scope, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      H.busy = false;
    }
  };

  const ask = (fn: () => void) => {
    t.clear();
    recs = [];
    try {
      fn();
    } catch (e) {
      out({ k: 'err', ...cur, scope, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      scope = 'off';
    }
    return recs;
  };

  /** Judge arms from the real state (the checkout's src). */
  const judge = (s: GameState, rec: any) => {
    if (!JUDGE) return undefined;
    const arms: any[] = [];
    if (rec.kind === 'stop') {
      arms.push(judgeArm({ executeAction, findCardAnywhere }, GameRunner, createAgent, evaluate, s, { type: 'PASS', player: 'corp' }, 'pass'));
      for (const a of getLegalActions(s, 'corp')) {
        const code = a.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId)?.cardCode : undefined;
        if (code && STOPPERS[code]) arms.push(judgeArm({ executeAction, findCardAnywhere }, GameRunner, createAgent, evaluate, s, a, `use:${STOPPERS[code]}`, (a as any).cardInstanceId));
      }
    } else {
      const p: any = s.pendingPrompts[0];
      for (const optionId of ['yes', 'no']) {
        const a = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId } } as any;
        arms.push(judgeArm({ executeAction, findCardAnywhere }, GameRunner, createAgent, evaluate, s, a, optionId));
      }
    }
    return arms;
  };

  /** A play window: the copy asked on a copy of the real state, then the judge. */
  const atPlay = (s: GameState, real: GameAction | null, how: 'rez' | 'prompt') => {
    const got = ask(() => {
      scope = 'play';
      const copy = structuredClone(s);
      const agent = t.createAgent('corp', 'normal');
      if (how === 'rez') agent.chooseRez(copy, t.rezCandidates(copy, 'approach_server'));
      else agent.chooseAction(copy);
    });
    // The window's own record is the top-level call's (depth 0); deeper ones are the decision's look-ahead, if any
    const rec = got.find(r => r.depth === 0);
    if (!rec) {
      add(`play:${how}:noRec`);
      return;
    }
    add(`play:${how}:nested`, got.length - 1);
    const at = performance.now();
    let arms;
    try {
      arms = judge(s, rec);
    } catch (e) {
      out({ k: 'err', ...cur, scope: 'judge', e: (e as Error).stack?.slice(0, 300) });
    }
    const realName = real ? (real.type === 'USE_ABILITY' ? (STOPPERS[findCardAnywhere(s, real.cardInstanceId)?.cardCode ?? ''] ?? 'ability') : real.type === 'RESOLVE_PROMPT' ? ((real as any).choice?.optionId ?? 'prompt') : real.type) : 'PASS';
    out({ k: 'w', ...cur, ...rec, real: realName, judge: arms, judgeMs: Math.round(performance.now() - at) });
  };

  /** A Corp main-phase decision asked of the copy: its look-ahead's stopper windows and Anoetic Void prompts. */
  const atMain = (s: GameState) => {
    const got = ask(() => {
      scope = 'reply';
      t.createAgent('corp', 'normal').chooseAction(structuredClone(s));
    });
    add('mainAsks');
    const seen = new Map<string, number>();
    for (const r of got) {
      const k = JSON.stringify([r.kind, r.today, r.todayStop, r.pick, r.stoppers?.map((x: any) => [x.card, x.gain]), r.gain, r.importance]);
      seen.set(k, (seen.get(k) ?? 0) + 1);
      if (seen.get(k) === 1) out({ k: 'rw', ...cur, ...r });
      add(`reply:${r.kind}`);
    }
    add('reply:distinct', seen.size);
  };

  const mainPhase = (s: GameState, side: 'corp' | 'runner') =>
    s.activePlayer === side && s.pendingPrompts.length === 0 && !s.activeRun && !s.winner && (!s.priority || s.priority.holder === side);
  const avPrompt = (s: GameState) => {
    const p: any = s.pendingPrompts[0];
    return !!p && p.side === 'corp' && String(p.message ?? '').startsWith(AV_MSG);
  };
  const stopWindow = (s: GameState) =>
    s.activeRun?.phase === 'approach_server' && s.priority?.holder === 'corp' && s.activePlayer === 'runner' && s.pendingPrompts.length === 0 && getLegalActions(s, 'corp').some(a => a.type === 'USE_ABILITY' && STOPPERS[findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? '']);

  const uses: { step: number; T: number; id: string; card: string }[] = [];
  const noteUse = (s: GameState, a: GameAction | null) => {
    if (a?.type !== 'USE_ABILITY' || a.player !== 'corp') return;
    const code = findCardAnywhere(s, a.cardInstanceId)?.cardCode;
    if (code && STOPPERS[code]) uses.push({ step: cur.step, T: s.turnNumber, id: a.cardInstanceId, card: STOPPERS[code] });
  };

  /** A game whose Corp holds no stopper and no Anoetic Void has no window: its main decisions are not asked (time only). */
  let holds = true;
  const corpHolds = (s: GameState) => [s.corp.identity, ...s.corp.hq, ...s.corp.rd].some(c => !!STOPPERS[c.cardCode] || c.cardCode === '30050');

  const wrapCorp = (inner: Agent): Agent =>
    ({
      side: 'corp',
      chooseAction(state: GameState) {
        if (avPrompt(state)) {
          const a = inner.chooseAction(state);
          atPlay(state, a, 'prompt');
          return a;
        }
        if (REPLY && holds && mainPhase(state, 'corp')) atMain(state);
        const a = inner.chooseAction(state);
        noteUse(state, a);
        return a;
      },
      chooseRez(state: GameState, cards: CardInstance[]) {
        const a = inner.chooseRez?.(state, cards) ?? null;
        if (stopWindow(state)) atPlay(state, a, 'rez');
        noteUse(state, a);
        return a;
      },
    }) as Agent;

  const finish = (src: string, steps: number, winner: string | null, at: number) => {
    out({ k: 'src', src, steps, winner, holds, ms: Math.round(performance.now() - at), stats: { ...stats }, uses: uses.splice(0) });
    for (const k of Object.keys(stats)) delete stats[k];
  };

  const deal = (pool: string, d: Deal) => {
    const src = `${pool}:${d.seed}`;
    const at = performance.now();
    const s0 = dealState(d);
    holds = corpHolds(s0);
    const g = new GameRunner(s0, { corp: wrapCorp(createAgent('corp', 'normal')), runner: createAgent('runner', 'normal') });
    let n = 0;
    for (; n < MAX_STEPS; n++) {
      cur = { src, T: g.state.turnNumber, step: n };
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
    holds = corpHolds(s);
    let n = 0;
    for (const move of report.moves as GameAction[]) {
      cur = { src, T: s.turnNumber, step: n };
      const side = actingSide(s);
      try {
        if (side === 'corp' && !s.winner && avPrompt(s)) atPlay(s, move, 'prompt');
        else if (side === 'corp' && !s.winner && stopWindow(s) && s.priority && wantsStop({ ...s, stops: { corp: 'ai', runner: 'ai' } }, 'corp', s.priority)) atPlay(s, move, 'rez');
        else if (REPLY && holds && side === 'corp' && mainPhase(s, 'corp')) atMain(s);
        if (side === 'corp') noteUse(s, move);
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
    else if (pool === 'stopper') for (const d of pick(stopperDeals())) sources.push(() => deal(pool, d));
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
