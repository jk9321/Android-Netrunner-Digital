/**
 * R-D Part 0, item 4 (plan r-d/plan-draft.md section 5): the recounts, one wide run. Measurement only: a scratch copy of
 * src (part0-lib.ts) with passive hooks (`globalThis.__RD0h`, unset: no-ops, no value changed). Self-play Normal v Normal
 * on the g1 deals (the batch and NRDB deal lists the U7b and U9 counts used), and the human files (recorded moves
 * replayed; the Runner AI asked at each of the person's in-run decisions with no prompt open, on a copy).
 *
 * Counted (JSON lines on stdout; summed by part0-count-sum.mjs):
 *   R-52   in-run decisions with no prompt (runner/core.ts decide's walkRunAction): asked, answered by the walk, and the
 *          fallback (runner/run.ts runAction) by why (the walk's refusal, or a gap: its step has no legal action) and by
 *          what it answered (action type, run phase)
 *   R-53   in-run walk lines whose end board carries the label of an "X or end the run" subroutine (L4 priced again by
 *          SUB_RULES on top of the walk's choice)
 *   R-208a the planner's run begun from a prompt answer whose runOutcome is null (turnPlanner.ts runStarted: the line
 *          stops on the board with the event played and its prompt open); and a plain run's runOutcome null
 *   R-51   Runner payments where credits on cards (hosted, stealth) paid a cost the pool alone could cover; Baker runs
 *          whose redirect did not happen after such a payment in the same run
 *   R-193  run events played (by card), Clean Getaway played against the turns it was playable
 *   R-197  fruitless central turns (scripts/alarms.ts' rule: a successful HQ or Archives run, no points and no Corp card
 *          gone) and the 'fruitless runs' alarm (3 in a row), each by cause: a declined trash, a run begun at 0 credits,
 *          a run that breaches nothing, the rest
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/rd/part0-count.ts -- POOL=batch,nrdb,human
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=600" npx vite-node scripts/archive/runner-rework/rd/part0-count.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { PATCHES as SWITCHES } from '../../../runner-rework/rd/part0-lib';

const argv = process.argv.slice(2).filter(x => x !== '--');
for (const kv of [...(process.env.ARGS ?? '').split(/\s+/), ...argv].filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));
const G = globalThis as any;
const H = '(globalThis as any).__RD0h';

type Patch = [file: string, from: string, to: string];
const HOOKS: Patch[] = [
  [
    'ai/runner/core.ts',
    '  if (state.activeRun) return walkRunAction(state, legal, ctx.memory, ctx.wary, ctx.walkLine) ?? runAction(state, legal) ?? legal[0];',
    `  if (state.activeRun) {\n    const walked = walkRunAction(state, legal, ctx.memory, ctx.wary, ctx.walkLine);\n    ${H}?.inRun?.(state, walked);\n    if (walked) return walked;\n    const fell = runAction(state, legal);\n    ${H}?.fallback?.(state, fell, legal);\n    return fell ?? legal[0];\n  }`,
  ],
  ['ai/runner/inRun.ts', "  const a = runLine(state, run.server, inRunOptions(state, memory, wary));\n  // R-C1 CP2 O", `  const a = runLine(state, run.server, inRunOptions(state, memory, wary));\n  ${H}?.line?.(state, a);\n  // R-C1 CP2 O`],
  [
    'ai/turnPlanner.ts',
    '      if (side === \'runner\' && !state.activeRun && after.activeRun) return runStarted(after);',
    `      if (side === 'runner' && !state.activeRun && after.activeRun) {\n        const wasAgain = again;\n        const r = runStarted(after);\n        if (r === null && !again && !wasAgain) ${H}?.runNull?.(state, mainCard, !!activePrompt(state), after);\n        return r;\n      }`,
  ],
  ['ai/turnPlanner.ts', '      const out = ai.runOutcome(state, action.targetServerId);\n      if (out === null) return null;', `      const out = ai.runOutcome(state, action.targetServerId);\n      if (out === null) ${H}?.runNullPlain?.(state, action.targetServerId);\n      if (out === null) return null;`],
  [
    'core/engine/cardEffects.ts',
    '  autoSpendCredits(state, side, amount, purpose);\n  if (recording && before) {',
    `  const rd0 = ${H}?.spend && side === 'runner' && amount > 0 ? { pool: spendablePool(state, side), srcs: paymentSourcesNow(state, side, purpose) } : null;\n  autoSpendCredits(state, side, amount, purpose);\n  if (rd0) ${H}.spend(state, amount, purpose, rd0.pool, rd0.srcs, paymentSourcesNow(state, side, purpose, rd0.srcs));\n  if (recording && before) {`,
  ],
];

function makeTree(dir: string): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  for (const [f, was, to] of [...SWITCHES, ...HOOKS]) {
    const path = join(root, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(was).length !== 2) throw new Error(`a patch does not match once in ${f}: ${was.slice(0, 70)}`);
    writeFileSync(path, text.replace(was, to));
  }
  return root;
}

async function main() {
  const dir = makeTree(resolve(process.env.TROOT ?? 'node_modules/.cache/rd-part0-count', String(shard)));
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const mods: Record<string, any> = {};
  for (const [k, p] of [
    ['ai', 'ai/index.ts'],
    ['playout', 'ai/playout.ts'],
    ['core', 'core/index.ts'],
    ['ice', 'core/engine/ice.ts'],
    ['runs', 'ai/runs.ts'],
    ['cards', 'ai/cards/index.ts'],
    ['decks', 'data/decks.ts'],
  ] as const)
    mods[k] = await m(p);
  const { core, ai, playout, runs, ice: iceMod } = mods;
  const { ALL_DECKS } = await import('../../../nsg-sample-decks');
  const { NRDB_TEST_DECKS } = await import('../../../nrdb-test-decks');
  const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const title = (code: string) => core.getCardDefinition(code)?.title ?? code;

  // ------------------------------------------------------------------------------------------------ per source tallies
  let src = '';
  let real: any = null; // the real decision's state: hooks count only there (not inside rollouts or replies)
  let t: Record<string, any> = {};
  const inc = (k: string, n = 1) => (t[k] = (t[k] ?? 0) + n);
  const incMap = (k: string, sub: string, n = 1) => ((t[k] ??= {}), (t[k][sub] = (t[k][sub] ?? 0) + n));
  let lastLine: any = null;
  const isOrEndLabel = (state: any, l: string): boolean => {
    const [where, kind] = l.split('|');
    if (kind && kind !== 'undefined' && l.split('|')[2]) return !!runs.subroutineFacts(l.split('|')[2])?.orEndRun;
    const [id, sub] = where.split('#');
    const c = Object.values(state.corp.servers).flatMap((s: any) => s.ice).find((x: any) => x.instanceId === id);
    const label = c ? iceMod.iceSubroutines(state, c)[Number(sub)]?.label : undefined;
    return !!(label && runs.subroutineFacts(label)?.orEndRun);
  };
  let runRec: any = null; // the run under way in self-play: its causes
  G.__RD0h = {
    inRun(state: any, walked: any) {
      if (state !== real) return;
      inc('r52.asked');
      if (walked) inc('r52.walk');
    },
    line(state: any, a: any) {
      if (state !== real) return;
      lastLine = a;
      if (!a.refused && a.end?.labels?.some((l: string) => isOrEndLabel(state, l))) inc('r53.orEndLabel');
      if (!a.refused && a.end) inc('r53.lines');
    },
    fallback(state: any, fell: any) {
      if (state !== real) return;
      const why = lastLine?.refused ? `refused:${lastLine.refused}` : 'gap';
      incMap('r52.fallbackWhy', why);
      incMap('r52.fallbackAnswer', `${state.activeRun?.phase}:${fell?.type ?? 'none'}`);
      if ((t.r52ex ??= []).length < 6) t.r52ex.push({ T: state.turnNumber, server: state.activeRun?.server, phase: state.activeRun?.phase, why, did: fell?.type });
    },
    runNull(state: any, code: string | undefined, fromPrompt: boolean) {
      if (!real || state.turnNumber !== real.turnNumber || real.activePlayer !== 'runner') return;
      const k = `${real.turnNumber}|${real.runner.clicks}|${code}|${fromPrompt}`;
      if ((t.r208seen ??= {})[k]) return;
      t.r208seen[k] = 1;
      incMap(fromPrompt ? 'r208a.fromPrompt' : 'r208a.direct', title(code ?? '?'));
      if ((t.r208ex ??= []).length < 6) t.r208ex.push({ T: state.turnNumber, clicks: real.runner.clicks, card: title(code ?? '?'), fromPrompt });
    },
    runNullPlain(state: any, server: string) {
      if (!real || state.turnNumber !== real.turnNumber || real.activePlayer !== 'runner') return;
      const k = `${real.turnNumber}|${real.runner.clicks}|${server}`;
      if ((t.r208plain ??= {})[k]) return;
      t.r208plain[k] = 1;
      incMap('r208a.plainRun', server.startsWith('remote') ? 'remote' : server);
    },
    spend(state: any, amount: number, purpose: any, pool: number, before: any[], after: any[]) {
      if (!G.__RD0h.live) return;
      const left = new Map(after.map((s: any) => [s.key, s.max]));
      let fromCards = 0;
      const which: string[] = [];
      for (const s of before) {
        if (!s.cardInstanceId) continue;
        const used = s.max - (left.get(s.key) ?? 0);
        if (used > 0) {
          fromCards += used;
          const c = core.findCardAnywhere(state, s.cardInstanceId);
          which.push(c ? title(c.cardCode) : '?');
        }
      }
      if (fromCards > 0) {
        inc('r51.cardPays');
        if (pool >= amount && purpose?.kind !== 'stealth') {
          inc('r51.cardPaysPoolCould');
          for (const w of which) incMap('r51.byCardPurpose', `${w}->${purpose?.kind ?? 'other'}${state.activeRun ? ':run' : ''}`);
          if (runRec) runRec.cardWhilePool = true;
        }
      }
    },
  };

  const newRun = (s: any) => ({ server: s.activeRun.server, credits: s.runner.credits, event: s.activeRun.eventCode, declined: 0, cardWhilePool: false, baker: (s.activeRun.runEffects ?? []).some((e: any) => title(e.cardCode) === 'Baker'), logFrom: (s.log ?? []).length });

  /** Counts per finished run in self-play: the fruitless turn's causes and R-51's Baker read. */
  let turnRuns: any[] = [];
  let turnStart: any = null;
  const fruitStreak: Record<string, number> = {};
  const corpGone = (s: any) => s.corp.archives.faceUp.length + s.corp.archives.faceDown.length + (s.runner.scoreArea?.length ?? 0);
  const endRun = (before: any, after: any) => {
    if (!runRec) return;
    const last = after.runsThisTurn?.[after.runsThisTurn.length - 1];
    runRec.successful = !!last?.successful;
    runRec.noBreach = before.activeRun?.breachInstead === 'none';
    const msgs = (after.log ?? []).slice(runRec.logFrom).map((e: any) => String(e.message ?? e));
    runRec.redirected = msgs.some((x: string) => x.includes('(Baker)'));
    if (runRec.baker) {
      inc('r51.bakerRuns');
      if (runRec.cardWhilePool && !runRec.redirected) inc('r51.bakerMissedAfterCardPay');
    }
    turnRuns.push(runRec);
    runRec = null;
  };
  const endRunnerTurn = (s: any) => {
    if (!turnStart) return;
    const gained = s.runner.score > turnStart.runner.score || corpGone(s) > corpGone(turnStart);
    for (const server of ['hq', 'archives']) {
      const mine = turnRuns.filter(r => r.server === server && r.successful);
      if (!mine.length) {
        delete fruitStreak[server];
        continue;
      }
      const n = gained ? 0 : (fruitStreak[server] ?? 0) + 1;
      fruitStreak[server] = n;
      if (gained) continue;
      const cause = mine.some(r => r.declined > 0) ? 'declinedTrash' : mine.some(r => r.credits === 0) ? 'zeroCredits' : mine.some(r => r.noBreach) ? 'noBreach' : 'rest';
      incMap('r197.fruitlessTurns', cause);
      if (n === 3) incMap('r197.alarms', cause);
    }
    turnRuns = [];
    turnStart = null;
  };

  const wrapRunner = (inner: any) => ({
    side: 'runner',
    chooseAction(s: any) {
      real = s;
      const pr = core.activePrompt(s);
      // R-193: Clean Getaway playable at a main-phase decision (each turn once)
      if (!s.activeRun && !pr) {
        const legal = core.getLegalActions(s, 'runner');
        const cg = legal.find((a: any) => a.type === 'PLAY_OPERATION_OR_EVENT' && title(core.findCardAnywhere(s, a.cardInstanceId)?.cardCode) === 'Clean Getaway');
        if (cg) ((t.cgTurns ??= {})[s.turnNumber] = 1);
      }
      G.__RD0h.live = false;
      const a = inner.chooseAction(s);
      G.__RD0h.live = true;
      real = null;
      if (pr?.kind === 'access_trash' && pr.trashCost !== null && runRec && !(a?.choice?.trash)) runRec.declined++;
      return a;
    },
    chooseRez: (s: any, c: any) => inner.chooseRez?.(s, c),
    chooseOffTurn: (s: any) => {
      real = s;
      G.__RD0h.live = false;
      const a = inner.chooseOffTurn?.(s) ?? null;
      G.__RD0h.live = true;
      real = null;
      return a;
    },
  });

  const deal = (pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) => {
    src = `${pool}:${d.seed}`;
    t = {};
    const at = performance.now();
    const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    const runner = ai.createAgent('runner', 'normal');
    const corpInner = ai.createAgent('corp', 'normal');
    const quiet = (f: () => any) => {
      G.__RD0h.live = false;
      try {
        return f();
      } finally {
        G.__RD0h.live = true;
      }
    };
    const corpAgent = { side: 'corp', chooseAction: (s: any) => quiet(() => corpInner.chooseAction(s)), chooseRez: (s: any, cs: any) => quiet(() => corpInner.chooseRez?.(s, cs) ?? null) };
    const g = new playout.GameRunner(core.createInitialGameState(mods.decks.deckGameSetup(d.seed, c, r)), { corp: corpAgent, runner: wrapRunner(runner) });
    runRec = null;
    turnRuns = [];
    turnStart = null;
    for (const k of Object.keys(fruitStreak)) delete fruitStreak[k];
    G.__RD0h.live = true;
    let n = 0;
    for (; n < MAX_STEPS && !g.state.winner; n++) {
      const before = g.state;
      if (before.activePlayer === 'runner' && !turnStart) turnStart = before;
      if (!g.step()) break;
      const after = g.state;
      if (!before.activeRun && after.activeRun) {
        runRec = newRun(after);
        // R-193: a run event played (the run's source is an event)
        if (after.activeRun.eventCode) incMap('r193.runEvents', title(after.activeRun.eventCode));
        if (after.activeRun.eventCode && title(after.activeRun.eventCode) === 'Clean Getaway') inc('r193.cgPlayed');
      }
      if (before.activeRun && !after.activeRun) endRun(before, after);
      if (before.activePlayer === 'runner' && after.activePlayer === 'corp') endRunnerTurn(before);
    }
    G.__RD0h.live = false;
    t.cgPlayable = Object.keys(t.cgTurns ?? {}).length;
    delete t.cgTurns;
    delete t.r208seen;
    delete t.r208plain;
    out({ k: 'src', src, steps: n, winner: g.state.winner ?? null, turns: g.state.turnNumber, ms: Math.round(performance.now() - at), t });
  };

  const human = (file: string) => {
    src = `human:${file.split('/').pop()}`;
    t = {};
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (!report.moves?.length) return;
    let s: any = core.createInitialGameState(mods.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    const runner = ai.createAgent('runner', 'normal');
    let n = 0;
    for (const move of report.moves) {
      if (s.activeRun && !s.winner && core.actingSide(s) === 'runner' && !core.activePrompt(s)) {
        try {
          const copy = structuredClone(s);
          real = copy;
          runner.chooseAction(copy);
        } catch (e) {
          out({ k: 'err', src, T: s.turnNumber, e: (e as Error).message.slice(0, 200) });
        } finally {
          real = null;
        }
      }
      try {
        s = core.executeAction(s, move);
        n++;
      } catch {
        break;
      }
    }
    out({ k: 'src', src, steps: n, human: true, t });
  };

  const DEAL_FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
  const sources: (() => void)[] = [];
  for (const pool of POOLS) {
    if (DEAL_FILES[pool]) {
      for (const d of JSON.parse(readFileSync(DEAL_FILES[pool], 'utf8'))) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push(() => deal(pool, d));
    } else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push(() => human(join(hd, f)));
    }
  }
  for (let i = 0; i < sources.length; i++) {
    if (i % shards !== shard) continue;
    try {
      sources[i]();
    } catch (e) {
      out({ k: 'err', src, e: (e as Error).stack?.slice(0, 400) });
    }
  }
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
