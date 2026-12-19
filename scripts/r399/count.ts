/* R-399 count (count-only branch ai-rd-r399-count, never merges; from R-394's root.ts): why iced unadvanced facedown remote
   cards are under-read. Adds per card: rezzed/unrezzed ice, age (Runner turns since first seen), the server's run this
   Runner turn (runnerLastTurnRuns at the hand-over), the board's remotes, HQ size, the pool's root kinds, scores, deck.
   Was: R-394 count (count-only branch ai-rd-r394-count, never merges): the Runner-view readings of "is this facedown remote card
   an agenda", on the g3 deals (scripts/corp-losses.ts pairing and seeds), beta v beta, Normal.
   At each Runner turn start (main phase, no prompt or run, clicks left), in the Runner's frame (inDecision + runnerDecisionView),
   for every facedown remote root card the Runner can't see:
   - check: runs.ts remoteAgendaOdds (serverWorth, corpBoardValue's Runner leaf, the Corp gate's runnerSeenSteal);
   - belief: hiddenPool.ts rootAgendaBelief (zoneAgendas, rootCardAccess, boardNeed's remoteAgendaChance);
   - pool: evaluate.ts hiddenCardOdds .agenda (rootCardOdds: agendas over the pool's root kinds; Spin Doctor);
   - dealt: the share of DEALS planner views (runnerReply.ts guessRunnerView k = 0..DEALS-1, the playouts' deal) holding an agenda there;
   - truth, counters, ice (rezzed), bare, live (runs.ts bareLiveThreat), root size.
   Args: <dealIndex> <out.jsonl>; SHARD=<k>/<n> OUT_DIR=...; DEALS (default 0 here). */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { hiddenCardOdds } from '../../src/ai/evaluate';
import { bareLiveThreat, remoteAgendaOdds } from '../../src/ai/runs';
import { icedCount, onePool, rootAgendaBelief, rootCounts, sureHqCodes, zoneAgendas } from '../../src/ai/hiddenPool';
import { certainRdMarks } from '../../src/core/engine/rdKnowledge';
import { runnerRootKinds } from '../../src/core/engine/helpers';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { progress, valueLoops } from '../../src/ai/valueModel';
const r3 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : null);
const DEALS = Number(process.env.DEALS ?? 0);
let firstSeen = new Map<string, number>();
const isAgendaCode = (code: string) => getCardDefinition(code).type_code === 'agenda';
/** R-399 step 0: zone reads (zoneAgendas, Runner frame) with the iced factor off (1) and on (ICED), and the truth. */
const ICED = Number(process.env.ICED ?? 1.6);
function zones(b: GameState): Record<string, unknown> {
  return inDecision(structuredClone(b), 'runner', () => {
    const read = (f: number) => { icedCount.factor = f; try { const v = runnerDecisionView(structuredClone(b)); const z = zoneAgendas(v); const iced = Object.values(v.corp.servers).filter(sv => sv.isRemote && sv.ice.length > 0).flatMap(sv => sv.root.filter(c => hiddenFromRunner(c) && !c.advancementCounters)).length; return { hq: r3(z.hq), rd: r3(z.rd), roots: r3(z.roots), archives: r3(z.archives), iced, sure: sureHqCodes(v) }; } finally { icedCount.factor = 1; } };
    const off = read(1), on = read(ICED);
    const sure = [...off.sure];
    let hqTrue = 0;
    for (const c of b.corp.hq) { const i = sure.indexOf(c.cardCode); if (i >= 0) { sure.splice(i, 1); continue; } if (isAgendaCode(c.cardCode)) hqTrue++; }
    const marks = certainRdMarks(b);
    const rdTrue = b.corp.rd.filter(c => isAgendaCode(c.cardCode)).length - marks.filter(e => isAgendaCode(e.code)).length;
    const rootsTrue = Object.values(b.corp.servers).flatMap(sv => sv.root.filter(c => hiddenFromRunner(c) && !runnerRootKinds(b, c)?.upgradeOnly)).filter(c => isAgendaCode(c.cardCode)).length;
    return { off: { ...off, sure: undefined }, on: { ...on, sure: undefined }, hqTrue, rdTrue, rootsTrue, hqSize: b.corp.hq.length, hqUnseen: b.corp.hq.length - off.sure.length };
  });
}
function sites(b: GameState): Record<string, unknown>[] {
  return inDecision(structuredClone(b), 'runner', () => {
    const v = runnerDecisionView(structuredClone(b));
    const p = onePool(v, 'runner');
    const live = bareLiveThreat(v, p);
    const pool = hiddenCardOdds(v).agenda;
    const rc = rootCounts(v, p);
    const remotes = Object.values(v.corp.servers).filter(sv => sv.isRemote);
    const out: Record<string, unknown>[] = [];
    const targets: { sid: string; i: number }[] = [];
    for (const server of Object.values(v.corp.servers)) {
      if (!server.isRemote) continue;
      server.root.forEach((card, i) => {
        if (!hiddenFromRunner(card)) return;
        const t = b.corp.servers[server.id]?.root[i];
        if (!t || t.instanceId !== card.instanceId) { out.push({ err: 'root mismatch' }); return; }
        targets.push({ sid: server.id, i });
        if (!firstSeen.has(card.instanceId)) firstSeen.set(card.instanceId, b.turnNumber);
        out.push({ server: server.id, adv: card.advancementCounters, ice: server.ice.length, rezzed: server.ice.filter(c => c.isRezzed).length, root: server.root.length,
          truth: isAgendaCode(t.cardCode) ? 1 : 0, type: getCardDefinition(t.cardCode).type_code, check: r3(remoteAgendaOdds(v, server, card)), belief: r3(rootAgendaBelief(v, p, card)), pool: r3(pool), live,
          corpPts: progress(b, 'corp'), corpCr: b.corp.credits, corpScore: b.corp.score, runnerScore: b.runner.score, runnerCr: b.runner.credits, hq: b.corp.hq.length, rd: b.corp.rd.length,
          age: b.turnNumber - firstSeen.get(card.instanceId)!, remotes: remotes.length, icedRemotes: remotes.filter(sv => sv.ice.length > 0).length,
          icedHidden: remotes.filter(sv => sv.ice.length > 0).reduce((n, sv) => n + sv.root.filter(c => hiddenFromRunner(c) && !c.advancementCounters).length, 0),
          kinds: { a: r3(rc.agendas), s: r3(rc.assets), u: r3(rc.upgrades) } });
      });
    }
    if (targets.length && DEALS > 0) {
      const hits = targets.map(() => 0);
      for (let k = 0; k < DEALS; k++) {
        const g = guessRunnerView(structuredClone(b), k);
        targets.forEach((t, j) => { const c = g.corp.servers[t.sid]?.root[t.i]; if (c && isAgendaCode(c.cardCode)) hits[j]++; });
      }
      let j = 0;
      for (const row of out) if (!('err' in row)) row.dealt = r3(hits[j++] / DEALS);
    }
    return out;
  });
}
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const loops0 = valueLoops.size;
  const rows: Record<string, unknown>[] = [];
  const done = new Set<number>();
  firstSeen = new Map();
  let pending: Record<string, unknown> | undefined;
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.TURNS ?? 40) && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    if (pending && b.activePlayer === 'corp') { pending.runs = b.runnerLastTurnRuns.map(r => ({ server: r.server, ok: r.successful })); pending = undefined; }
    if (b.activePlayer === 'runner' && !done.has(b.turnNumber) && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0) {
      done.add(b.turnNumber);
      const s = sites(b);
      if (s.length) { pending = { turn: b.turnNumber, sites: s, zones: zones(b) }; rows.push(pending); }
    }
    if (!gr.step()) break;
  }
  appendFileSync(OUT, JSON.stringify({ corp: corp.name, runner: runner.name, seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, loops: valueLoops.size - loops0, rows }) + '\n');
}
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: [typeof corpDecks[number], typeof runnerDecks[number], number][] = [];
let pairing = 0;
for (const c of corpDecks) for (const r of runnerDecks) { pairing++; for (let g = 0; g < 3; g++) deals.push([c, r, 1000 + (pairing - 1) * 10 + g + 1]); }
const args = process.argv.slice(2).filter(x => x !== '--');
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(d[0], d[1], d[2], outFile); } });
} else { const d = deals[Number(args[0])]; game(d[0], d[1], d[2], args[1]); }
