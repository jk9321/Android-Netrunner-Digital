/* R-391 count (count-only branch ai-rd-r391-count, never merges): audit 2026-12-18 S11, what a steal denies the Corp.
   Deals: the g3 batch's (scripts/corp-losses.ts: the shipped pool, every Corp deck v every Runner deck, 3 games a pairing,
   seed 1000 + 10·(pairing-1) + g + 1), beta v beta, Normal.
   At each side's turn start (main phase, no prompt or run), in that side's own frame (inDecision + its decision view):
   per steal site, stealWorth's deny part (deny share x pointValue gain, runs.ts stealWorth) against the Corp-agenda owner
   agendaWorth (evaluate.ts) as corpBoardValue reads it in that frame:
   - remote root, known agenda (public or runnerKnows): K.denyRemote x gain(points) v agendaWorth(counters, requirement, points, server);
   - remote root, facedown: rootDeny(card) x gain(unseen mean) v agendaWorth(counters, hiddenCardOdds cost/points, server), with
     remoteAgendaOdds (the price's agenda chance) and the truth;
   - HQ and R&D: K.denyCentral x gain(unseen mean) v the hand price's agendaWorth (handValues: best of a new bare remote or an
     open remote, inHand, mean cost) - no installed card, so no corpBoardValue term.
   The Runner's own part (pointValue gain of its points) for scale. The Corp frame's gate (stealOdds' runnerSeenSteal) reads the
   same under pricingIce (stealOdds' loop cut): the new side there is computed inside withPricing({ pricingIce: true }).
   Args: <dealIndex> <out.jsonl>; SHARD=<k>/<n> OUT_DIR=... */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameState, activePrompt, advancementRequirement, createInitialGameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { inDecision } from '../../tests/helpers/pricing';
import { corpDecisionView, runnerDecisionView } from '../../src/ai/turnPlanner';
import { agendaWorth, hiddenCardOdds } from '../../src/ai/evaluate';
import { remoteAgendaOdds, rootDeny, unseenAgendas } from '../../src/ai/runs';
import { pointValue, progress, valueLoops } from '../../src/ai/valueModel';
import { P, withPricing } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { zoneAgendaOdds } from '../../src/ai/hiddenPool';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const r3 = (x: number) => (Number.isFinite(x) ? +x.toFixed(3) : null);
const gain = (s: GameState, side: 'runner' | 'corp', p: number) => pointValue(progress(s, side) + p) - pointValue(progress(s, side));
function frameRow(v: GameState, truth: GameState, side: 'runner' | 'corp') {
  const gate = side === 'corp';
  const aw = (...a: Parameters<typeof agendaWorth>) => (gate ? withPricing({ pricingIce: true }, () => agendaWorth(...a)) : agendaWorth(...a));
  const out: Record<string, unknown>[] = [];
  const mean = unseenAgendas(v).points;
  const odds = hiddenCardOdds(v);
  for (const server of Object.values(v.corp.servers)) {
    if (!server.isRemote) continue;
    const real = truth.corp.servers[server.id];
    server.root.forEach((card, i) => {
      const t = real?.root[i];
      const truthAgenda = !!t && getCardDefinition(t.cardCode).type_code === 'agenda';
      try {
        if (!hiddenFromRunner(card)) {
          if (def(card).type_code !== 'agenda') return;
          const pts = def(card).agenda_points ?? 1;
          out.push({ site: 'known', server: server.id, ice: server.ice.length, adv: card.advancementCounters, pts, runner: r3(gain(v, 'runner', pts)),
            old: r3(P(K.denyRemote) * gain(v, 'corp', pts)), now: r3(aw(v, card.advancementCounters, advancementRequirement(v, card), pts, server.id)) });
          return;
        }
        out.push({ site: 'facedown', server: server.id, ice: server.ice.length, adv: card.advancementCounters, truthAgenda, chance: r3(remoteAgendaOdds(v, server, card)),
          pts: r3(mean), runner: r3(gain(v, 'runner', mean)), deny: rootDeny(card),
          old: r3(rootDeny(card) * gain(v, 'corp', mean)), now: r3(aw(v, card.advancementCounters, odds.agendaCost, odds.agendaPoints, server.id)) });
      } catch (e) { out.push({ site: 'err', e: String(e).slice(0, 80) }); }
    });
  }
  if (side === 'runner') {
    try {
      const zone = zoneAgendaOdds(v);
      const remotes = Object.values(v.corp.servers).filter(s => s.isRemote && !s.root.some(c => !hiddenFromRunner(c) && ['agenda', 'asset'].includes(def(c).type_code ?? '')));
      const hand = Math.max(agendaWorth(v, 0, odds.agendaCost, mean, undefined, 1, true), ...remotes.map(s => agendaWorth(v, 0, odds.agendaCost, mean, s.id, undefined, true)));
      out.push({ site: 'central', hq: r3(zone.hq), rd: r3(zone.rd), pts: r3(mean), runner: r3(gain(v, 'runner', mean)), old: r3(P(K.denyCentral) * gain(v, 'corp', mean)), now: r3(hand) });
    } catch (e) { out.push({ site: 'err', e: String(e).slice(0, 80) }); }
  }
  return out;
}
function game(corp: (typeof ALL_DECKS)[number], runner: (typeof ALL_DECKS)[number], seed: number, OUT: string) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const loops0 = valueLoops.size;
  const rows: Record<string, unknown>[] = [];
  const done = new Set<string>();
  let n = 0;
  const t0 = Date.now();
  while (n++ < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.TURNS ?? 40) && Date.now() - t0 < 40 * 60 * 1000) {
    const b = gr.state;
    const key = `${b.turnNumber}:${b.activePlayer}`;
    const side = b.activePlayer;
    const clicks = side === 'corp' ? b.corp.clicks : b.runner.clicks;
    if (!done.has(key) && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && clicks > 0) {
      done.add(key);
      const sites = side === 'runner'
        ? inDecision(structuredClone(b), 'runner', () => frameRow(runnerDecisionView(structuredClone(b)), b, 'runner'))
        : inDecision(structuredClone(b), 'corp', () => frameRow(corpDecisionView(structuredClone(b)), b, 'corp'));
      rows.push({ turn: b.turnNumber, side, rp: progress(b, 'runner'), cp: progress(b, 'corp'), sites });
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
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(d[0], d[1], d[2], outFile); } });
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  const d = deals[Number(a[0])];
  game(d[0], d[1], d[2], a[1]);
}
