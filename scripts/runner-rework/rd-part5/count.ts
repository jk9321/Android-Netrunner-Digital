/**
 * R-D Part 5 (tracker R-193, second half; coordinator relay 2026-12-03 12:48Z): a count, no build. A money run event (a
 * run card whose run facts carry `successCredits`: Clean Getaway 35014, Transfer of Wealth 35017, and Red Team 30018's
 * run ability, counted apart) is priced at the walk's success riders (walkWorth.ts successRiders: the payoff in W1, on the
 * slide), while its row's board B1 (runnerAI.ts onBoard: the paid board less the line's n clicks) is the board before the
 * payoff. So B1's poor-pool and tagged-and-poor terms charge a state the run itself repairs (report-35, d_rest -5.8).
 *
 * The counterfactual read here, "the payoff read on the board" (override-check.md condition 1's fix, no hand-set offset):
 *   row' = row - p * rider + p * (evaluate(B1 + c) - evaluate(B1))
 * with c the run facts' successCredits, rider = c * payoutSlide (successRiders' credit part), and p the line's chance of a
 * successful end (dW1 / dsuccessBonus, a small step: successRiders adds successBonus on every successful end alone).
 *
 * Measurement only: src is never patched. Each tree is a copy of a src (this checkout's, or BASE's by git archive) loaded
 * twice: `play` plays the self-play games and is never asked; `ask` ranks a clone of each board where a money run event is
 * legal (a fresh Normal Runner with the playing Runner's memory), so asking never touches the played game's caches.
 *
 *   POOL=human (the six named boards, BOARDS=src:j,... or the default set): per board the rows' top 6, the person's move's
 *     rank today and under row', the event row's B1 - B0 by term and the payoff's B1' - B1 by term (kind 'board')
 *   POOL=batch,nrdb (the combined pair's deals, RECORDS): per tree (TREES=tip,base) and game, run events played by card,
 *     money run events legal (Runner main boards and turns), played, held; and per legal-not-played board the flip test
 *     (kind 'game', 'miss'); the game's winner against the batch's (copy check)
 *
 *   ARGS="POOL=human" npx vite-node scripts/runner-rework/rd-part5/count.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rd-part5/count.ts -- POOL=batch,nrdb TREES=tip,base BASE=<full sha>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { type Tree, loadTree, makeTree } from '../rc2/trees';
import { armSource } from '../../tag-owner/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'human').split(',');
const TREES = (process.env.TREES ?? 'tip').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const EPS = 0.01;
/** The combined pair's deal records: tip (beta 0176074) and base (84e894d2) per pool. */
const RECORDS: Record<string, Record<string, string>> = {
  batch: { tip: '47094422255', base: '46977405512' },
  nrdb: { tip: '47094427639', base: '46977409628' },
};
const NAMED = ['report-35:95', 'report-43:15', 'report-47:231', 'report-52:110', 'rc2/report-81:39', 'rc2/report-81:97'];
const BOARDS = new Set((process.env.BOARDS ?? NAMED.join(',')).split(',').filter(Boolean));
const root = process.env.TROOT ?? join(tmpdir(), `rdp5-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : String(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string; winner?: string };
type Pair = { play: Tree; ask: Tree };

const isMainBoard = (t: Tree, s: any): boolean => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && t.core.actingSide(s) === 'runner' && (!s.priority || s.priority.holder === s.activePlayer) && s.runner.clicks > 0;
const isServerPrompt = (t: Tree, s: any) => {
  const p = t.core.activePrompt(s);
  return p?.kind === 'effect_choice' && p.side === 'runner' && p.options.length > 0 && p.options.every((o: any) => s.corp.servers[o.id]);
};
const codeOf = (t: Tree, s: any, a: any): string => (a && 'cardInstanceId' in a ? (t.core.findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? '') : '');
const sameAction = (x: any, y: any) => x && y && x.type === y.type && (x.cardInstanceId ?? '') === (y.cardInstanceId ?? '') && (x.targetServerId ?? '') === (y.targetServerId ?? '') && (x.abilityIndex ?? '') === (y.abilityIndex ?? '') && (x.hostInstanceId ?? '') === (y.hostInstanceId ?? '') && JSON.stringify(x.trashFirst ?? []) === JSON.stringify(y.trashFirst ?? []);
const label = (t: Tree, s: any, a: any) => `${a.type}${a.targetServerId ? ':' + a.targetServerId : ''}${a.cardInstanceId ? ':' + (codeOf(t, s, a) || a.cardInstanceId) : ''}`;

/** The run facts' payoff of a card (successCredits), 0 when it has none: a money run event when above 0. */
function payoff(t: Tree, code: string, s: any): number {
  if (!code) return 0;
  try {
    const o = t.m['ai/prompts.ts'].runEventOptions(code, s);
    // Transfer of Wealth's gain is successTake's once Part 5 is built (sized at the end's Corp credits; here at today's)
    return (o.successCredits ?? 0) + (o.successTake ? o.successTake.per * Math.min(o.successTake.upTo, s.corp.credits) : 0);
  } catch {
    return 0;
  }
}
/** Cards in reach that could be a money run event (grip events, rig resources and programs with a run ability). */
function moneyInReach(t: Tree, s: any): boolean {
  return [...s.runner.grip, ...s.runner.rig.resources, ...s.runner.rig.programs, ...s.runner.rig.hardware].some((c: any) => payoff(t, c.cardCode, s) > 0);
}

/** Evaluate's Runner-side terms (bar 4's split, the clock and tags apart) and the Corp's side. */
function terms(t: Tree, b: any): Record<string, number> {
  const ev = t.m['ai/evaluate.ts'];
  const vm = t.m['ai/valueModel.ts'];
  const fx = t.m['ai/effectValues.ts'];
  const hc = ev.handAndClicks(b, 'runner', 'runner');
  const rig = ev.runnerRigValue(b);
  const mine = ev.sideStrength(b, 'runner', 'runner');
  const credits = vm.sideCreditValue(b, 'runner', 'runner');
  const clock = vm.flatlineWorth(b) * fx.flatlineOdds(b, fx.lifeGrip(b), true);
  const tags = -ev.tagsWorth(b, 'runner');
  return { handClicks: hc, rig, credits, clock: -clock, tags, rest: mine - hc - rig - credits + clock - tags, corp: -ev.sideStrength(b, 'corp', 'runner') };
}
const diff = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.keys(a).map(k => [k, b[k] - a[k]]));

interface Money {
  line?: string[];
  dest?: string;
  parts?: Record<string, unknown>;
  i: number;
  code: string;
  c: number;
  server: string;
  row: number;
  check: number;
  w1: number;
  p: number;
  rider: number;
  shift: number;
  rowP: number;
  d: Record<string, number>;
  dPay: Record<string, number>;
}

/**
 * One board asked on the ask tree: the rows (rankMainActions, as the playing Runner ranks them), and for each money run
 * event row its row rebuilt (check), p, the rider, the payoff's shift and the two term splits.
 */
function askBoard(t: Tree, s0: any, memory: Map<string, string>, all = false): { rows: any[]; money: Money[]; s: any } {
  t.clear();
  const s = structuredClone(s0);
  const agent = t.createAgent('runner', 'normal');
  for (const [k, v] of memory) agent.knownCards().set(k, v);
  const rows: any[] = agent.rankMainActions(s).slice();
  const M = t.m;
  const hv = M['ai/handValues.ts'];
  const ev = M['ai/evaluate.ts'];
  const pr = M['ai/prompts.ts'];
  const rai = M['ai/runnerAI.ts'];
  const read = M['ai/runner/read.ts'];
  const tp = M['ai/turnPlanner.ts'];
  const syn = M['ai/synergy.ts'];
  const money: Money[] = [];
  hv.inDecision(s, 'runner', () => {
    const mem = agent.knownCards();
    const view = tp.runnerDecisionView(s, mem);
    const e0 = ev.evaluate(view, 'runner');
    const t0 = terms(t, view);
    const less = (b: any, n: number) => ({ ...b, runner: { ...b.runner, clicks: Math.max(0, b.runner.clicks - n) } });
    rows.forEach((row, i) => {
      const a = row.action;
      if ((a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') || !Number.isFinite(row.score)) return;
      const code = codeOf(t, s, a);
      const c = payoff(t, code, s);
      if (c <= 0 && !all) return;
      const after = pr.simulate(view, a);
      if (!after) return;
      const begun = !view.activeRun && after.activeRun;
      if (!begun && !isServerPrompt(t, after)) return;
      const paidView = rai.paidBoard(view, after);
      const opts = { ...pr.runEventOptions(code, s), memory: mem, wary: agent.synergy && syn.tuning.wary };
      const server = begun ? after.activeRun.server : read.bestLine(paidView, t.core.activePrompt(after).options.map((o: any) => o.id), () => opts).server;
      if (!server) return;
      const r = read.runRow(paidView, server, opts);
      if (!Number.isFinite(r.worth) || r.n === 0) return;
      const up = read.runRow(paidView, server, { ...opts, successBonus: (opts.successBonus ?? 0) + EPS });
      const p = Math.max(0, Math.min(1, (up.worth - r.worth) / EPS));
      const b1 = less(paidView, r.n);
      const e1 = ev.evaluate(b1, 'runner');
      const b1p = { ...b1, runner: { ...b1.runner, credits: b1.runner.credits + c } };
      const e1p = ev.evaluate(b1p, 'runner');
      // A tree with Part 5 built (RunRow carries the gain) already reads the payoff on the board: its row is the row, no shift.
      // Before it the rider was flat (plan.runCreditsSlide was off on every tree this reads)
      const built = r.gain !== undefined;
      const rider = built ? 0 : c;
      const shift = built ? 0 : p * (e1p - e1) - p * rider;
      const t1 = terms(t, b1);
      const line = all ? M['ai/runner/runLine.ts'].runLine(paidView, server, opts) : null;
      money.push({ ...(line ? { line: (line.line ?? []).slice(0, 12).map((x: any) => x.kind + (x.answer ? ':' + x.answer : '') + (x.server !== undefined ? ':' + x.server : '')), dest: line.end?.dest, parts: line.parts && Object.fromEntries(Object.entries(line.parts).map(([k, v]) => [k, r3(v as number)])) } : {}), i, code, c, server, row: row.score, check: built ? r.worth - (r.payoff ?? 0) + r.clicks + e1p - e0 : r.worth + r.clicks + e1 - e0, w1: r.worth, p, rider, shift, rowP: row.score + shift, d: diff(t0, t1), dPay: diff(t1, terms(t, b1p)) });
    });
  });
  return { rows, money, s };
}

/** The best finite row other than row i (END_TURN in: it is a row like any). */
const topOther = (rows: any[], i: number) => rows.reduce((best: number, r: any, k: number) => (k !== i && Number.isFinite(r.score) && r.score > best ? r.score : best), -Infinity);
/** The payoff's shift split by term: what each term of B1' - B1 adds at p (the rider's -p * rider apart). */
const shiftBy = (m: Money) => Object.fromEntries(Object.entries(m.dPay).map(([k, v]) => [k, m.p * v]));

function humanBoards(t: Tree) {
  for (const key of BOARDS) {
    const [name, js] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))];
    const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${name}.json`, 'utf8'));
    t.clear();
    let s: any = r.startsAt === 'state' ? structuredClone(r.state) : t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
    const obs = t.createAgent('runner', 'normal');
    for (const [j, move] of (r.moves as any[]).entries()) {
      obs.observe?.(s);
      if (j === js) {
        if (!isMainBoard(t, s) || move.player !== 'runner') {
          out({ kind: 'err', src: key, error: 'not a Runner main board' });
          break;
        }
        const b = askBoard(t, s, new Map(obs.knownCards()), true);
        const finite = b.rows.map((x, i) => ({ i, sc: x.score })).filter(x => Number.isFinite(x.sc)).sort((x, y) => y.sc - x.sc);
        const rank = finite.findIndex(x => sameAction(b.rows[x.i].action, move));
        const ev = b.money.find(m => sameAction(b.rows[m.i].action, move));
        const scoresP = b.rows.map((x, i) => b.money.find(m => m.i === i)?.rowP ?? x.score);
        const finiteP = b.rows.map((x, i) => ({ i, sc: scoresP[i] })).filter(x => Number.isFinite(x.sc)).sort((x, y) => y.sc - x.sc);
        out({
          kind: 'board',
          src: key,
          T: s.turnNumber,
          clicks: s.runner.clicks,
          credits: s.runner.credits,
          tags: s.runner.tags,
          move: label(t, s, move),
          rank,
          rankP: finiteP.findIndex(x => sameAction(b.rows[x.i].action, move)),
          top: finite.slice(0, 6).map(x => `${label(t, s, b.rows[x.i].action)}=${r3(x.sc)}`),
          topP: finiteP.slice(0, 6).map(x => `${label(t, s, b.rows[x.i].action)}=${r3(x.sc)}`),
          event: ev ? { ...Object.fromEntries(Object.entries(ev).map(([k, v]) => [k, typeof v === 'number' ? r3(v) : v])), d: Object.fromEntries(Object.entries(ev.d).map(([k, v]) => [k, r3(v)])), dPay: Object.fromEntries(Object.entries(ev.dPay).map(([k, v]) => [k, r3(v)])), gap: r3(topOther(b.rows, ev.i) - ev.row) } : null,
        });
        break;
      }
      try {
        s = t.core.executeAction(s, move);
      } catch {
        out({ kind: 'err', src: key, error: `move ${j} refused` });
        break;
      }
    }
  }
}

/**
 * SCAN=1 (with POOL=human): every person-as-Runner main board in the human files with a money run event legal, asked as
 * the named boards are (kind 'scan'): the person's move, the event's row, row', the gap, and whether row' puts it first.
 * The brief's rich-pool control is picked from these.
 */
function humanScan(t: Tree) {
  for (const dir of ['tests/fixtures/human-games', 'tests/fixtures/human-games/rc2'])
    for (const f of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
      const r = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (!r.moves?.length || r.config?.ai !== 'corp') continue;
      const name = join(dir, f).replace(/^tests\/fixtures\/human-games\//, '').replace(/\.json$/, '');
      t.clear();
      let s: any = r.startsAt === 'state' ? structuredClone(r.state) : t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
      if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
      const obs = t.createAgent('runner', 'normal');
      for (const [j, move] of (r.moves as any[]).entries()) {
        obs.observe?.(s);
        if (isMainBoard(t, s) && move.player === 'runner' && moneyInReach(t, s)) {
          try {
            const b = askBoard(t, s, new Map(obs.knownCards()));
            for (const m of b.money) {
              const top = topOther(b.rows, m.i);
              const best = b.rows.findIndex((x: any, k: number) => k !== m.i && x.score === top);
              const moveTop = best >= 0 && sameAction(b.rows[best].action, move);
              out({ kind: 'scan', moveTop, src: `${name}:${j}`, T: s.turnNumber, clicks: s.runner.clicks, credits: s.runner.credits, tags: s.runner.tags, code: m.code, server: m.server, played: sameAction(b.rows[m.i].action, move), move: label(t, s, move), row: r3(m.row), rowP: r3(m.rowP), top: r3(top), first: m.row >= top, firstP: m.rowP >= top, p: r3(m.p), shift: r3(m.shift) });
            }
          } catch (e) {
            out({ kind: 'err', src: `${name}:${j}`, error: (e as Error).message.slice(0, 200) });
          }
        }
        try {
          s = t.core.executeAction(s, move);
        } catch {
          break;
        }
      }
    }
}

const bump = (c: Record<string, number>, k: string, n = 1) => void (c[k] = (c[k] ?? 0) + n);

function playDeal(name: string, pair: Pair, pool: string, d: Deal) {
  const { play: P, ask: A } = pair;
  P.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const runner = P.createAgent('runner', 'normal');
  const g = new P.GameRunner(P.core.createInitialGameState(P.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), { runner, corp: P.createAgent('corp', 'normal') });
  const n: Record<string, number> = {};
  const held = new Set<string>();
  const legalTurns = new Set<string>();
  const decks = new Set<string>();
  for (const [title, k] of Object.entries(rd.cards as Record<string, number>)) if (k > 0) decks.add(title);
  // Bar 2's Corp reads (red team P1), alarms.ts's definitions read from the board: 'Corp went broke' (a Corp turn start from
  // turn 3 under 3 credits after the last one began at 3 or more; startCorpTurn), and a money operation stuck in HQ (a Corp
  // turn ending with an operation whose text gains, the lockstep's corpMove test, in HQ at a cost the Corp could pay)
  let corpStart = -1;
  let lastCorpCredits = 99;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const before = g.state;
    // A Runner main board with a money run event in reach: asked on the ask tree before the play tree moves
    let asked: { rows: any[]; money: Money[]; s: any } | null = null;
    if (isMainBoard(P, before) && moneyInReach(P, before)) {
      try {
        asked = askBoard(A, before, new Map(runner.knownCards()));
      } catch (e) {
        out({ kind: 'err', tree: name, pool, seed: d.seed, error: (e as Error).message.slice(0, 200) });
      }
    }
    for (const c of before.runner.grip) if (payoff(P, c.cardCode, before) > 0) held.add(c.cardCode);
    if (!g.step()) break;
    const after = g.state;
    const a: any = g.last;
    if (before.activePlayer === 'runner' && after.activePlayer === 'corp') bump(n, 'turns');
    if (after.activePlayer === 'corp' && corpStart !== after.turnNumber && !after.pendingPrompts.length) {
      corpStart = after.turnNumber;
      bump(n, 'corpStarts');
      if (after.turnNumber >= 3 && after.corp.credits < 3 && lastCorpCredits >= 3) bump(n, 'corpWentBroke');
      lastCorpCredits = after.corp.credits;
    }
    if (before.activePlayer === 'corp' && after.activePlayer === 'runner') {
      bump(n, 'corpEnds');
      const stuck = after.corp.hq.filter((c: any) => P.core.cardDef(c).type_code === 'operation' && /gain/i.test(P.core.cardDef(c).text ?? '') && (P.core.cardDef(c).cost ?? 0) <= after.corp.credits).length;
      if (stuck) bump(n, 'moneyStuckEnds');
      bump(n, 'moneyStuckCards', stuck);
    }
    // Run events and run abilities played on the Runner's own main board (a run begun, or a server prompt asked)
    if (a?.player === 'runner' && (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') && !before.activeRun && before.activePlayer === 'runner' && ((after.activeRun && !before.activeRun) || isServerPrompt(P, after))) {
      const code = codeOf(P, before, a);
      bump(n, 'runEvents');
      bump(n, `${a.type === 'USE_ABILITY' ? 'ability' : 'event'}:${code}`);
    }
    if (!asked) continue;
    // Each money run event's rows on this board (one per card code; the best row of that code)
    const byCode = new Map<string, Money>();
    for (const m of asked.money) if (!byCode.has(m.code) || m.row > byCode.get(m.code)!.row) byCode.set(m.code, m);
    for (const [code, m] of byCode) {
      bump(n, `legal:${code}`);
      legalTurns.add(`${code}:${before.turnNumber}`);
      const played = a?.player === 'runner' && codeOf(P, before, a) === code && (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY');
      if (Math.abs(m.check - m.row) > 1e-6) bump(n, `checkOff:${code}`);
      const top = topOther(asked.rows, m.i);
      const first = m.row >= top;
      if (played) bump(n, `played:${code}`);
      if (first) bump(n, `first:${code}`);
      if (played && !first) bump(n, `playedNotFirst:${code}`);
      if (!played && first) bump(n, `firstNotPlayed:${code}`);
      if (played) continue;
      // Legal and not played: does the payoff read on the board flip the ranking's pick (row' above the best other row)?
      const gap = top - m.row;
      const sb = shiftBy(m);
      const flip = !first && m.rowP > top;
      const credOnly = sb.credits - m.p * m.rider > gap;
      const poorTagged = sb.credits + sb.tags + sb.rest - m.p * m.rider > gap;
      bump(n, `notPlayed:${code}`);
      if (flip) bump(n, `flip:${code}`);
      if (!first && credOnly) bump(n, `flipCredits:${code}`);
      if (!first && poorTagged) bump(n, `flipPoorTagged:${code}`);
      out({ kind: 'miss', tree: name, pool, seed: d.seed, T: before.turnNumber, clicks: before.runner.clicks, credits: before.runner.credits, tags: before.runner.tags, code, server: m.server, first, flip, row: r3(m.row), rowP: r3(m.rowP), top: r3(top), gap: r3(gap), p: r3(m.p), c: m.c, rider: r3(m.rider), shift: r3(m.shift), d: Object.fromEntries(Object.entries(m.d).map(([k, v]) => [k, r3(v)])), sb: Object.fromEntries(Object.entries(sb).map(([k, v]) => [k, r3(v)])), pick: a ? label(P, before, a) : null });
    }
  }
  for (const k of legalTurns) bump(n, `legalTurns:${k.split(':')[0]}`);
  for (const k of held) bump(n, `held:${k}`);
  out({ kind: 'game', tree: name, pool, seed: d.seed, n, winner: g.state.winner ?? null, recorded: d.winner ?? null, decks: [...decks].filter(x => /Clean Getaway|Transfer of Wealth|Red Team/.test(x)) });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  const human = POOLS.includes('human');
  const sources: { pool: string; d: Deal; tree: string }[] = [];
  for (const pool of POOLS.filter(p => p !== 'human'))
    for (const tree of TREES) {
      // The batch's deal records (results/<run>.deals.json on ai-batch-results), kept here with seed, decks and winner
      const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/rd-part5/deals-${RECORDS[pool][tree]}.json`, 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d, tree });
    }
  const mine = sources.filter((_, k) => k % shards === shard);
  const pairs: Record<string, Pair> = {};
  for (const tree of human ? ['tip'] : [...new Set(mine.map(x => x.tree))]) {
    if (tree === 'base') {
      if (!process.env.BASE) throw new Error('BASE=<full sha> is needed for the base tree');
      process.env.ARM_BASE = process.env.BASE;
    }
    const from = tree === 'base' ? armSource(root, shard) : 'src';
    const ask = await loadTree(`${tree}-ask`, makeTree(root, `${tree}-ask`, [], from));
    const play = human ? ask : await loadTree(`${tree}-play`, makeTree(root, `${tree}-play`, [], from));
    pairs[tree] = { play, ask };
  }
  out({ kind: 'start', shard, shards, sources: mine.length, human });
  if (human) (process.env.SCAN === '1' ? humanScan : humanBoards)(pairs.tip.ask);
  for (const src of mine) {
    try {
      playDeal(src.tree, pairs[src.tree], src.pool, src.d);
    } catch (e) {
      out({ kind: 'error', tree: src.tree, pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  rmSync(root, { recursive: true, force: true });
}
main();
