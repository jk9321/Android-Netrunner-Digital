/**
 * Untangle U3b step 0a (brief netrunner-ai/untangle/briefs/u3b-general-pass.md rev 1 item 2; red team u3b/redteam
 * S4, S5, M2, M3): the intake-only count. No playouts and no reply beyond the base's own play: each deal is played by
 * this checkout's src (copied, two passive hooks in turnPlanner.ts that change no value), and at every look-ahead
 * decision of the PLAYING Corp the hooks read the intake and the scored lines the base already built.
 *
 * Per planner call of the playing Corp (its look-ahead; rollouts and the reply have no planner on the Corp side):
 *  - Bp's intake as played (F136's swap in), and the rev-1 form's intake: the same order with a dead purge pruned
 *    (purgeLive false: rule 10.1.2) and no swap; the pass's first click (moneyClick's rule: the dominating click-money
 *    ability, else the basic credit);
 *  - (a) the basic GAIN_CREDIT in the form's first K; (b) the pass's first click already an intake entry (same JSON);
 *    (c) L, the lines Bp played, and L' with the pass added; (d) calls with one candidate or none (no look-ahead);
 *  - (e) from Bp's own scored lines: where the basic credit (or the money ability) won, whether its line holds a
 *    non-money click; and on every call, whether some entry with the pass's first click plays money (and scores) only
 *    to the end (the S4 dedupe: the pass would end where that line ends);
 *  - the call's look-ahead ms and reply ms, and the playing Corp's corp:main ms (hook time taken off).
 *
 *   SHARD=0/4 npx vite-node scripts/untangle/u3b-intake.ts > u3b-0.jsonl   (POOL=batch,nrdb  DEALS=  MAX_MIN=)
 * Summed by scripts/untangle/u3b-intake-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { type Patch, corpMain, dealsOf, makeTree, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u3b-intake', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
/** Hunt deals (adversarial/2026-12-01-rc1-cp2-hunt: NRDB pool, corp seed % n, runner (7 seed + 3) % n), e.g. HUNT=400 (tracker F154's watch board). DETAIL=1 logs each call's lines. */
const HUNT = (process.env.HUNT ?? '').split(',').filter(Boolean).map(Number);
const DETAIL = process.env.DETAIL === '1';
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 600);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

const HOOKS: Patch[] = [
  [
    'ai/turnPlanner.ts',
    '  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;',
    `  ${G}.__u3b?.intake?.(side, state, ranked, open, candidates, plannerCandidates(side, PLANNER.candidates), clicksOf(state, side), !!ai.intake, !!ai.reply);\n  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;`,
  ],
  [
    'ai/turnPlanner.ts',
    '    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };',
    `    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };\n    ${G}.__u3b?.scored?.(side, scored, best, performance.now() - started, searchClock.replyMs - replyBefore, capped);`,
  ],
];

const key = (a: unknown) => JSON.stringify(a ?? null);

async function main() {
  const dir = makeTree(root, 'src', HOOKS);
  const t = await loadTree('src', dir);
  const cand = await import(/* @vite-ignore */ join(dir, 'src/ai/corp/candidates.ts'));
  const tp = await import(/* @vite-ignore */ join(dir, 'src/ai/turnPlanner.ts'));
  const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
  swallowed.on = true;

  /** The pass's first click (candidates.ts moneyClick, copied: not exported): the dominating click-money ability, else the basic credit. */
  const moneyClick = (state: GameState, ranked: any[]): GameAction | null => {
    const credit = ranked.find(r => r.score > -Infinity && r.action.type === 'GAIN_CREDIT');
    const ability = credit && ranked.find(r => r.score > -Infinity && r.action.type === 'USE_ABILITY' && tp.dominated(state, credit.action, [r]));
    return (ability ?? credit)?.action ?? null;
  };

  // The live call: set by the intake hook on a playing-Corp look-ahead, read by the scored hook
  let live = false;
  let ovh = 0;
  let cur: any = null;
  let calls: any[] = [];
  const H: any = ((globalThis as any).__u3b = {});
  H.intake = (side: string, state: GameState, ranked: any[], open: any[], candidates: any[], k: number, clicks: number, hasIntake: boolean, hasReply: boolean) => {
    cur = null;
    if (!live || side !== 'corp' || !hasIntake || !hasReply) return;
    const h0 = performance.now();
    const openSet = new Set(open);
    const bpSwap = candidates.some(c => !openSet.has(c));
    const dead = !cand.purgeLive(state);
    const deadInOpen = dead && open.some(r => r.action.type === 'PURGE_VIRUS');
    // The rev-1 form's intake: a dead purge pruned (not offered), no swap
    const formOpen = dead ? open.filter(r => r.action.type !== 'PURGE_VIRUS') : open;
    const form = cand.plannerIntake(formOpen, k).picked as any[];
    const pass = moneyClick(state, ranked);
    const slotsN = (cand.plannerIntake(open, k).slots as Map<unknown, unknown>).size;
    const pk = pass ? key(pass) : null;
    const rec: any = {
      T: state.turnNumber,
      clicks,
      k,
      L: candidates.length,
      Lf: form.length,
      bpSwap,
      deadInOpen,
      deadInK: candidates.some(c => c.action.type === 'PURGE_VIRUS') || bpSwap,
      pass: pass ? (pass.type === 'GAIN_CREDIT' ? 'credit' : 'ability') : null,
      creditInK: form.some(c => c.action.type === 'GAIN_CREDIT'),
      sameInK: !!pk && form.some(c => key(c.action) === pk),
      sameInKBp: !!pk && candidates.some(c => openSet.has(c) && key(c.action) === pk),
      creditInOpen: open.some(r => r.action.type === 'GAIN_CREDIT'),
      kinds: candidates.map(c => (openSet.has(c) ? c.action.type : 'PASS')),
      slotsN,
    };
    if (candidates.length <= 1 || clicks <= 0) {
      rec.few = true;
      calls.push(rec);
    } else cur = { rec, pass, pk, openSet, candidates };
    ovh += performance.now() - h0;
  };
  H.scored = (side: string, scored: any[], best: any, ms: number, replyMs: number, capped: boolean) => {
    if (!cur || side !== 'corp') return;
    const h0 = performance.now();
    const { rec, pass, pk, openSet, candidates } = cur;
    cur = null;
    const isMoney = (a: GameAction) => a.type === 'GAIN_CREDIT' || (a.type === 'USE_ABILITY' && pass?.type === 'USE_ABILITY' && a.cardInstanceId === (pass as any).cardInstanceId && a.abilityIndex === (pass as any).abilityIndex);
    const cont = (x: any) => {
      const acts: GameAction[] = x.line.map((l: any) => l.action);
      const non = acts.filter(a => !isMoney(a) && a.type !== 'SCORE_AGENDA');
      return { non: non.length > 0, score: acts.some(a => a.type === 'SCORE_AGENDA'), first: non[0]?.type ?? null, n: acts.length };
    };
    rec.ms = Math.round(ms * 10) / 10;
    rec.replyMs = Math.round(replyMs * 10) / 10;
    rec.capped = capped;
    rec.nScored = scored.length;
    // The winner's class: Bp's own pass (F136, by identity: not in `open`), the basic credit, the money ability, else other
    const w = best ? scored.find(x => x.action === best.action) : null;
    const wIsPass = !!w && ![...openSet].some((r: any) => r.action === w.action);
    rec.win = !w ? null : wIsPass ? 'pass' : w.action.type === 'GAIN_CREDIT' ? 'credit' : pk && key(w.action) === pk ? 'ability' : 'other';
    // The winner's place in Bp's intake (the K-neutral form's question: how often the last first-K entry wins)
    if (DETAIL) rec.detail = scored.map((x: any) => ({ a: openSet.has(candidates.find((c: any) => c.action === x.action)) ? key(x.action).slice(0, 140) : 'PASS ' + key(x.action), v: Math.round(x.value * 100) / 100, line: x.line.map((l: any) => l.action.type + ('cardInstanceId' in l.action ? ':' + l.action.cardInstanceId : '')) }));
    rec.wIdx = w ? candidates.findIndex((c: any) => c.action === w.action) : -1;
    if (w && (rec.win === 'credit' || rec.win === 'ability')) rec.winCont = cont(w);
    // The S4 dedupe: an entry (not Bp's pass) whose first click is the pass's and whose line plays money (and scores) only
    const same = pk ? scored.filter(x => key(x.action) === pk && [...openSet].some((r: any) => r.action === x.action)) : [];
    const cs = same.map(cont);
    rec.dup = cs.some(c => !c.non);
    rec.dupStrict = cs.some(c => !c.non && !c.score);
    rec.sameN = same.length;
    if (cs.length) rec.sameNonFirst = cs.find(c => c.non)?.first ?? null;
    calls.push(rec);
    ovh += performance.now() - h0;
  };

  const huntC = NRDB_TEST_DECKS.filter((x: any) => x.side === 'corp');
  const huntR = NRDB_TEST_DECKS.filter((x: any) => x.side === 'runner');
  const hunt = HUNT.map(seed => ({ pool: 'hunt-n', d: { seed, corpDeck: huntC[seed % huntC.length].name, runnerDeck: huntR[(seed * 7 + 3) % huntR.length].name } }));
  const mine = (HUNT.length ? hunt : dealsOf(POOLS, DEALS)).filter((_, j) => j % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      t.clear();
      const sw0 = swallowed.failures.length;
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const corp = agents.corp as any;
      const choose = corp.chooseAction.bind(corp);
      let mainMs = 0;
      let mainN = 0;
      const decs: any[] = [];
      corp.chooseAction = (s: GameState) => {
        if (!corpMain(t.core, s)) return choose(s);
        calls = [];
        live = true;
        const o0 = ovh;
        const t0 = performance.now();
        let played: GameAction | null = null;
        try {
          return (played = choose(s));
        } finally {
          live = false;
          const ms = performance.now() - t0 - (ovh - o0);
          mainMs += ms;
          mainN++;
          if (calls.length) decs.push({ ms: Math.round(ms * 10) / 10, calls, ...(DETAIL ? { T: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, points: s.corp.scoreArea.length, hq: s.corp.hq.map((c: any) => t.core.getCardDefinition(c.cardCode)?.title).join('|'), played: key(played).slice(0, 160) } : {}) });
        }
      };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) if (!g.step()) break;
      out({ kind: 'deal', pool, seed: d.seed, decks: [d.corpDeck, d.runnerDeck], T: g.state.turnNumber, winner: g.state.winner ?? null, mainMs: Math.round(mainMs), mainN, decs, swallowed: swallowed.failures.length - sw0 });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
