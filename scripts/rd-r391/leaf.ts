/* R-391 follow-up count (count-only branch ai-rd-r391-count, never merges): the leaf's steal delta v the walk's steal price.
   At each Runner turn start (main phase, no prompt or run, clicks left), in the Runner's frame (inDecision + runnerDecisionView),
   for every agenda truly at a steal site (remote root, HQ, R&D; one per central, the first in the zone), the board's steal:
   - leaf: evaluate(after) - evaluate(before), Runner side, where `after` is the view with that agenda stolen as the engine's
     stealAgenda does (run.ts: out of its zone, rezzed, no counters, into the Runner's score area, score + its points; no
     triggers). What the planner's playout leaf sees of a steal.
   - walk: stealWorth's worth (runs.ts:1737) on its own points: the Runner's pointValue gain + the deny share x the Corp's
     (denyRemote for a known remote agenda, rootDeny for a facedown one, denyCentral for HQ/R&D); walkMean on the unseen
     mean points as serverWorth prices a facedown/unseen steal.
   - now: agendaWorth as corpBoardValue reads the card (remote only).
   Steals that win (stealWins) are left out. Arms: ARM=beta (createAgent normal) | label (HeuristicRunnerAI planner off) on the
   g3 deals (SHARD=k/n OUT_DIR=...); `human <out>`: Jeff's saved games as Runner (tests/fixtures/human-games, ai === 'corp'). */
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, advancementRequirement, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { aiCacheClears } from '../cache-clears';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { agendaWorth, evaluate, hiddenCardOdds } from '../../src/ai/evaluate';
import { rootDeny, unseenAgendas } from '../../src/ai/runs';
import { pointValue, progress, stealWins, valueLoops } from '../../src/ai/valueModel';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
const r3 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : null);
const isAgenda = (c: CardInstance) => getCardDefinition(c.cardCode).type_code === 'agenda';
const gain = (s: GameState, side: 'runner' | 'corp', p: number) => pointValue(progress(s, side) + p) - pointValue(progress(s, side));
const walkOf = (s: GameState, p: number, deny: number) => gain(s, 'runner', p) + deny * gain(s, 'corp', p);

function stolen(v: GameState, zoneOf: (s: GameState) => CardInstance[], id: string, code: string, pts: number): GameState {
  const after = structuredClone(v);
  const zone = zoneOf(after);
  const i = zone.findIndex(c => c.instanceId === id);
  const card = zone[i];
  zone.splice(i, 1);
  card.cardCode = code;
  card.isRezzed = true;
  delete card.faceUp;
  card.advancementCounters = 0;
  after.runner.scoreArea.push(card);
  after.runner.score += pts;
  return after;
}
function sites(b: GameState): Record<string, unknown>[] {
  return inDecision(structuredClone(b), 'runner', () => {
    const v = runnerDecisionView(structuredClone(b));
    const base = evaluate(v, 'runner');
    const mean = unseenAgendas(v).points;
    const odds = hiddenCardOdds(v);
    const out: Record<string, unknown>[] = [];
    const leafOf = (zoneOf: (s: GameState) => CardInstance[], id: string, code: string, pts: number) => evaluate(stolen(v, zoneOf, id, code, pts), 'runner') - base;
    for (const server of Object.values(b.corp.servers)) {
      if (!server.isRemote) continue;
      server.root.forEach((t, i) => {
        if (!isAgenda(t)) return;
        const pts = getCardDefinition(t.cardCode).agenda_points ?? 1;
        if (stealWins(v, pts)) return;
        const card = v.corp.servers[server.id]?.root[i];
        if (!card || card.instanceId !== t.instanceId) { out.push({ site: 'err', e: 'root mismatch' }); return; }
        try {
          const hidden = hiddenFromRunner(card);
          const deny = hidden ? rootDeny(card) : P(K.denyRemote);
          const now = hidden ? agendaWorth(v, card.advancementCounters, odds.agendaCost, odds.agendaPoints, server.id) : agendaWorth(v, card.advancementCounters, advancementRequirement(v, card), pts, server.id);
          out.push({ site: hidden ? 'facedown' : 'known', adv: card.advancementCounters, ice: server.ice.length, pts, runner: r3(gain(v, 'runner', pts)),
            walk: r3(walkOf(v, pts, deny)), walkMean: r3(hidden ? walkOf(v, mean, deny) : walkOf(v, pts, deny)), now: r3(now),
            leaf: r3(leafOf(s => s.corp.servers[server.id].root, t.instanceId, t.cardCode, pts)) });
        } catch (e) { out.push({ site: 'err', e: String(e).slice(0, 80) }); }
      });
    }
    for (const [site, zoneOf] of [['hq', (s: GameState) => s.corp.hq], ['rd', (s: GameState) => s.corp.rd]] as const) {
      const t = zoneOf(b).find(isAgenda);
      if (!t) continue;
      const pts = getCardDefinition(t.cardCode).agenda_points ?? 1;
      if (stealWins(v, pts)) continue;
      if (!zoneOf(v).some(c => c.instanceId === t.instanceId)) { out.push({ site: 'err', e: `${site} id missing` }); continue; }
      try {
        out.push({ site, adv: 0, pts, runner: r3(gain(v, 'runner', pts)), walk: r3(walkOf(v, pts, P(K.denyCentral))), walkMean: r3(walkOf(v, mean, P(K.denyCentral))),
          leaf: r3(leafOf(zoneOf, t.instanceId, t.cardCode, pts)) });
      } catch (e) { out.push({ site: 'err', e: String(e).slice(0, 80) }); }
    }
    return out;
  });
}
const atTurnStart = (b: GameState, done: Set<number>) => b.activePlayer === 'runner' && !done.has(b.turnNumber) && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0;

function game(arm: string, corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const agent = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: agent });
  const loops0 = valueLoops.size;
  const rows: Record<string, unknown>[] = [];
  const done = new Set<number>();
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.TURNS ?? 40) && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    if (atTurnStart(b, done)) {
      done.add(b.turnNumber);
      rows.push({ turn: b.turnNumber, rp: progress(b, 'runner'), cp: progress(b, 'corp'), sites: sites(b) });
    }
    if (!gr.step()) break;
  }
  appendFileSync(OUT, JSON.stringify({ arm, corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, loops: valueLoops.size - loops0, rows }) + '\n');
}
function human(OUT: string) {
  const dir = 'tests/fixtures/human-games';
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    for (const clear of Object.values(aiCacheClears)) clear();
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const rows: Record<string, unknown>[] = [];
    const done = new Set<number>();
    let err: string | null = null;
    try {
      for (const move of report.moves as GameAction[]) {
        if (atTurnStart(s, done)) { done.add(s.turnNumber); rows.push({ turn: s.turnNumber, rp: progress(s, 'runner'), cp: progress(s, 'corp'), sites: sites(s) }); }
        s = executeAction(s, move);
      }
    } catch (e) { err = String(e).slice(0, 120); }
    appendFileSync(OUT, JSON.stringify({ arm: 'jeff', game: file, winner: s.winner ?? null, err, rows }) + '\n');
    console.log(file, rows.length, s.winner ?? '', err ?? '');
  }
}
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: [typeof corpDecks[number], typeof runnerDecks[number], number][] = [];
let pairing = 0;
for (const c of corpDecks) for (const r of runnerDecks) { pairing++; for (let g = 0; g < 3; g++) deals.push([c, r, 1000 + (pairing - 1) * 10 + g + 1]); }
const args = process.argv.slice(2).filter(x => x !== '--');
const ARM = process.env.ARM ?? args.find(a => a === 'beta' || a === 'label') ?? 'beta';
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(ARM, d[0], d[1], d[2], outFile); } });
} else if (args[0] === 'human') human(args[1]);
else { const d = deals[Number(args[1])]; game(args[0], d[0], d[1], d[2], args[2]); }
