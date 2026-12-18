/* R-392 count (count-only branch ai-rd-r392-count, never merges): does the Runner miss steals it could reach after at most
   3 setup clicks ("work back from a steal")? Same deals as rd-hqp/tempo.ts (Jeff's fixtures, seed + 7919·k, k = 1..4, beta
   Corp), beta Runner (planner on) and the label Runner (planner off), plus Jeff's saved Runner games (moves replayed).
   At each Runner turn start (main phase, no prompt or run, full clicks):
   - steal servers: HQ / R&D whose Runner-view agenda odds (zoneAgendaOdds) beat the pool's (zoneAgendas.pooled); a remote
     with a known agenda (faceup or runnerKnows) or an advanced unrezzed card (odds: rootAgendaBelief);
   - setups from the real board: up to one econ play (a PLAY or USE_ABILITY that leaves more credits, no prompt), k credit
     clicks, up to one icebreaker install from grip; setup clicks <= 3 with a click left for the run = in-turn; 4 = next turn;
   - each server asked with runLine on the Runner's decision view of each setup's board: reaches and worth (the Runner's own
     run price). The smallest setup that reaches (ties: best worth).
   Taken: a successful run on that server this turn / next turn (runsThisTurn).
   Beta only, trace: the turn's first look-ahead decision (onLines): the root shortlist, the lines whose run is on that server
   (with setup steps before it or not), their values v the pick.
   Args: <beta|label|jeff> <fixture> <k> <out.jsonl>; SHARD=<k>/<n> (jeff rows ride in shard 0). */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition, getLegalActions } from '../../src/core';
import { isIcebreaker } from '../../src/core/engine/ice';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { runLine } from '../../src/ai/runner/runLine';
import { onePool, rootAgendaBelief, zoneAgendaOdds, zoneAgendas } from '../../src/ai/hiddenPool';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
type A = GameAction & { cardInstanceId?: string; targetServerId?: string };
const r3 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : x === -Infinity ? '-Inf' : String(x));
const isMain = (s: GameState) => s.activePlayer === 'runner' && !s.winner && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.runner.clicks > 0;
const lab = (s: GameState, a: A): string => {
  if (a.type === 'INITIATE_RUN') return `RUN ${a.targetServerId}`;
  const c = a.cardInstanceId ? [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(x => x.instanceId === a.cardInstanceId) : undefined;
  return a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY') + (c ? ` ${def(c)?.title}` : '');
};
const same = (x: A, y: A) => x.type === y.type && (x.cardInstanceId ?? null) === (y.cardInstanceId ?? null) && (x.targetServerId ?? null) === (y.targetServerId ?? null) && ((x as { abilityIndex?: number }).abilityIndex ?? null) === ((y as { abilityIndex?: number }).abilityIndex ?? null);
const isAgendaCode = (code: string) => getCardDefinition(code)?.type_code === 'agenda';

/** Servers with a visible steal chance, Runner view. */
function stealServers(s: GameState): { server: string; why: string; chance: number }[] {
  return inDecision(structuredClone(s), 'runner', () => {
    const v = runnerDecisionView(structuredClone(s));
    const out: { server: string; why: string; chance: number }[] = [];
    const z = zoneAgendas(v);
    const o = zoneAgendaOdds(v);
    if (o.hq > z.pooled + 1e-9) out.push({ server: 'hq', why: 'hq read', chance: o.hq });
    if (o.rd > z.pooled + 1e-9) out.push({ server: 'rd', why: 'rd read', chance: o.rd });
    const p = onePool(v, 'runner');
    for (const [id, sv] of Object.entries(s.corp.servers)) {
      if (id === 'hq' || id === 'rd' || id === 'archives') continue;
      let best = 0, why = '';
      for (const c of sv.root) {
        if ((c.faceUp || c.runnerKnows) && !c.isRezzed && isAgendaCode(c.cardCode)) { best = 1; why = 'known agenda'; break; }
        if (c.advancementCounters > 0 && !c.isRezzed) {
          const vc = v.corp.servers[id]?.root.find(x => x.instanceId === c.instanceId);
          const b = vc ? rootAgendaBelief(v, p, vc) : 0;
          if (b > best) { best = b; why = 'advanced'; }
        }
      }
      if (why) out.push({ server: id, why, chance: best });
    }
    return out;
  });
}

type Setup = { state: GameState; clicks: number; steps: string[]; acts: A[] };
/** Setups from the real board: [econ play] + k credit clicks + [breaker install], up to 4 setup clicks. */
function setups(s: GameState): { list: Setup[]; skipped: number } {
  const legal = getLegalActions(structuredClone(s), 'runner') as A[];
  const credit = legal.find(a => a.type === 'GAIN_CREDIT');
  const breakers = legal.filter(a => a.type === 'INSTALL_CARD' && s.runner.grip.some(c => c.instanceId === a.cardInstanceId && isIcebreaker(c)));
  let skipped = 0;
  const run = (from: GameState, a: A): GameState | null => {
    try {
      const n = executeAction(structuredClone(from), a);
      if (activePrompt(n) || n.pendingPrompts.length || n.activeRun || n.activePlayer !== 'runner') { skipped++; return null; }
      return n;
    } catch { return null; }
  };
  const econ: Setup[] = [];
  for (const a of legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') continue;
    const n = run(s, a);
    if (n && n.runner.credits > s.runner.credits) econ.push({ state: n, clicks: s.runner.clicks - n.runner.clicks, steps: [lab(s, a)], acts: [a] });
  }
  const list: Setup[] = [];
  for (const e of [{ state: s, clicks: 0, steps: [], acts: [] } as Setup, ...econ]) {
    let cur: Setup | null = e;
    for (let k = 0; cur && cur.clicks <= 4; k++) {
      list.push(cur);
      for (const b of breakers) {
        if (cur.clicks + 1 > 4 || !cur.state.runner.grip.some(c => c.instanceId === b.cardInstanceId)) continue;
        const n = run(cur.state, b);
        if (n) list.push({ state: n, clicks: cur.clicks + (cur.state.runner.clicks - n.runner.clicks), steps: [...cur.steps, lab(cur.state, b)], acts: [...cur.acts, b] });
      }
      if (!credit || cur.clicks + 1 > 4) break;
      const n = run(cur.state, credit);
      cur = n ? { state: n, clicks: cur.clicks + 1, steps: [...cur.steps, 'CREDIT'], acts: [...cur.acts, credit] } : null;
    }
  }
  return { list: list.filter(x => x.clicks <= 4), skipped };
}

function ask(s: GameState, server: string): { reaches: boolean; worth: number } {
  try {
    return inDecision(structuredClone(s), 'runner', () => {
      const v = runnerDecisionView(structuredClone(s));
      const a = inDecision(v, 'runner', () => runLine(v, server));
      return { reaches: a.reaches && !a.refused, worth: a.worth };
    });
  } catch { return { reaches: false, worth: NaN }; }
}

/** The turn-start rows: per steal server, the base (no setup) ask and the smallest setup that reaches. */
function turnRows(s: GameState) {
  const servers = stealServers(s);
  if (!servers.length) return { servers: 0, rows: [] as Record<string, unknown>[] };
  const { list, skipped } = setups(s);
  const rows: Record<string, unknown>[] = [];
  for (const sv of servers) {
    const base = ask(s, sv.server);
    let min: { clicks: number; steps: string[]; acts: A[]; worth: number } | null = null;
    if (!base.reaches) {
      for (const st of list) {
        if (st.clicks === 0) continue;
        if (min && st.clicks > min.clicks) continue;
        const r = ask(st.state, sv.server);
        if (r.reaches && (!min || st.clicks < min.clicks || r.worth > min.worth)) min = { clicks: st.clicks, steps: st.steps, acts: st.acts, worth: r.worth };
      }
    }
    // A run that gets in but reads as not worth it: the smallest setup after which it reads worth it (worth > 0)
    let paid: { clicks: number; steps: string[]; acts: A[]; worth: number } | null = null;
    if (base.reaches && !(base.worth > 0)) {
      for (const st of list) {
        if (st.clicks === 0 || (paid && st.clicks > paid.clicks)) continue;
        const r = ask(st.state, sv.server);
        if (r.reaches && r.worth > 0 && (!paid || st.clicks < paid.clicks || r.worth > paid.worth)) paid = { clicks: st.clicks, steps: st.steps, acts: st.acts, worth: r.worth };
      }
    }
    const setupClicks = base.reaches ? 0 : min ? min.clicks : null;
    rows.push({ server: sv.server, why: sv.why, chance: r3(sv.chance), base: { reaches: base.reaches, worth: r3(base.worth) },
      setup: min ? { clicks: min.clicks, steps: min.steps, worth: r3(min.worth) } : null,
      paid: paid ? { clicks: paid.clicks, steps: paid.steps, worth: r3(paid.worth) } : null,
      kind: setupClicks === null ? 'none' : setupClicks === 0 ? 'direct' : setupClicks + 1 <= s.runner.clicks && setupClicks <= 3 ? 'inTurn' : 'nextTurn',
      _acts: min?.acts ?? paid?.acts ?? [] });
  }
  return { servers: servers.length, rows, variants: list.length, skipped };
}

type TurnRec = { turn: number; clicks: number; credits: number; rows: Record<string, unknown>[]; ran: { server: string; successful: boolean }[]; trace?: unknown };
function finish(turns: TurnRec[]) {
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i], nx = turns[i + 1];
    for (const r of t.rows) {
      r.took = t.ran.some(x => x.server === r.server && x.successful);
      r.ranAt = t.ran.some(x => x.server === r.server);
      r.tookNext = !!nx && nx.turn === t.turn + 1 && nx.ran.some(x => x.server === r.server && x.successful);
      delete r._acts;
    }
  }
}

function game(arm: string, file: string, k: number, OUT: string) {
  const report = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : (createAgent('runner', 'normal') as HeuristicRunnerAI);
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const diag = installDiagnostics();
  const turns: TurnRec[] = [];
  let want: { rec: TurnRec; acts: A[][]; servers: string[] } | null = null;
  diag.onLines = (side, root, lines, pick) => {
    if (side !== 'runner' || !want || root.turnNumber !== want.rec.turn) return;
    const w = want;
    want = null;
    const pk = lines.find(l => pick && l.action === pick) ?? null;
    w.rec.trace = {
      nLines: lines.length,
      pick: pk ? { first: lab(root, pk.action as A), value: r3(pk.value), run: pk.run ?? null } : null,
      roots: lines.map(l => lab(root, l.action as A)),
      byRow: w.rec.rows.map((r, i) => {
        const acts = w.acts[i];
        const server = r.server as string;
        const onRun = lines.filter(l => l.run?.server === server);
        const best = onRun.reduce<(typeof lines)[number] | null>((b, l) => (!b || l.value > b.value ? l : b), null);
        return {
          setupOnShortlist: acts.length ? lines.some(l => acts.some(a => same(l.action as A, a))) : null,
          firstSetupOnShortlist: acts.length ? lines.some(l => same(l.action as A, acts[0])) : null,
          runRoot: lines.some(l => (l.action as A).type === 'INITIATE_RUN' && (l.action as A).targetServerId === server),
          linesOnServer: onRun.length,
          setupThenRun: onRun.filter(l => (l.path ?? []).findIndex(a => a.type === 'INITIATE_RUN') > 0).length,
          best: best ? { first: lab(root, best.action as A), value: r3(best.value), runWorth: r3(best.run!.worth), steps: (best.path ?? []).map(a => lab(root, a as A)).slice(0, 6) } : null,
          pickValue: pk ? r3(pk.value) : null,
        };
      }),
    };
  };
  let n = 0;
  let cur: TurnRec | null = null;
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= 40) {
    const b = gr.state;
    if (b.activePlayer === 'runner' && (!cur || cur.turn !== b.turnNumber) && isMain(b)) {
      const t = turnRows(b);
      cur = { turn: b.turnNumber, clicks: b.runner.clicks, credits: b.runner.credits, rows: t.rows, ran: [] };
      turns.push(cur);
      const acts = t.rows.map(r => r._acts as A[]);
      want = arm === 'beta' && t.rows.length ? { rec: cur, acts, servers: t.rows.map(r => r.server as string) } : null;
    }
    if (!gr.step()) break;
    const s = gr.state;
    if (cur && s.turnNumber === cur.turn) cur.ran = [...s.runsThisTurn];
  }
  finish(turns);
  appendFileSync(OUT, JSON.stringify({ arm, game: file, k, seed, winner: gr.state.winner ?? null, turnsPlayed: gr.state.turnNumber, turns: turns.filter(t => t.rows.length) }) + '\n');
}

/** Jeff's games: the same turn-start rows on the replayed board; what he ran. */
function jeff(out: string) {
  const dir = 'tests/fixtures/human-games';
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const turns: TurnRec[] = [];
    let cur: TurnRec | null = null;
    let err: string | null = null;
    try {
      for (const move of report.moves as A[]) {
        if (s.activePlayer === 'runner' && (!cur || cur.turn !== s.turnNumber) && isMain(s)) {
          const t = turnRows(s);
          cur = { turn: s.turnNumber, clicks: s.runner.clicks, credits: s.runner.credits, rows: t.rows, ran: [] };
          turns.push(cur);
        }
        s = executeAction(s, move);
        if (cur && s.turnNumber === cur.turn) cur.ran = [...s.runsThisTurn];
      }
    } catch (e) { err = String(e).slice(0, 120); }
    finish(turns);
    appendFileSync(out, JSON.stringify({ arm: 'jeff', game: file, err, winner: s.winner ?? null, turnsPlayed: s.turnNumber, turns: turns.filter(t => t.rows.length) }) + '\n');
  }
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  if (shard === 0) jeff(outFile);
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) for (const arm of ['beta', 'label']) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(arm, file, k, outFile); }
  }
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  if (a[0] === 'jeff') jeff(a[3] ?? a[1]); else game(a[0], a[1], Number(a[2]), a[3]);
}
