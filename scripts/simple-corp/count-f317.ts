/**
 * F317 count (Corp coordinator 12-22): on Standard deals, SimpleCorpAI v today's Runner, one JSON line a game.
 * F317a: at each Runner turn start, the R&D cards the Corp knows the place of (rdKnownToCorp, place and id agree)
 *   within the first access(es) (1 + the rig's extra R&D accesses): known cards, known agendas, the card that made
 *   each known (the action or prompt that added the mark), and whether that agenda was stolen by the next Corp turn.
 * F317b: at each Corp turn start (main phase, full clicks) with k known agendas in HQ, heldShare's assumption
 *   (max(0, k - clicks) still held) v the agendas still in HQ when the Runner's turn starts, and whether the Corp
 *   advanced or scored that turn (clicks agendaBudgets gives a remote agenda).
 *   DEALS=scripts/simple-corp/std-deals.json SHARD=0/4 bun scripts/simple-corp/count-f317.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { breachAccesses } from '../../src/ai/runs';
import { knownToCorpInRd } from '../../src/core/engine/rdKnowledge';

const ARGS = process.env.ARGS ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(process.env.DEALS ?? ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const n = Number(process.env.N ?? deals.length);
const jobs = deals.slice(from, from + n).filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const knownIds = (s: GameState) => new Set(knownToCorpInRd(s).filter(e => s.corp.rd[e.at]?.instanceId === e.id).map(e => e.id));
const title = (s: GameState, id?: string) => {
  const c = id ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : undefined;
};

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  const sources: Record<string, number> = {};
  const markSource = new Map<string, string>();
  // F317a
  let runnerTurns = 0, turnsKnown = 0, turnsKnownAgenda = 0, knownAgendaStolen = 0, knownNonAgenda = 0;
  const agendaSources: Record<string, number> = {};
  let watch: string[] = [];
  // F317b
  let hqTurns = 0, assumedInstalled = 0, stayed = 0, mismatchTurns = 0, mismatchAdvTurns = 0;
  let pending: { k: number; assumedHeld: number; ids: string[]; adv: boolean } | null = null;
  let lastCorpTurn = -1, lastRunnerTurn = -1;
  let steps = 0;
  for (; steps < 20000; steps++) {
    const s = gr.state;
    if (s.winner) break;
    const before = knownIds(s);
    const prompt = activePrompt(s);
    if (!gr.step()) break;
    const a = gr.state;
    const act = gr.last as GameAction & { cardInstanceId?: string };
    // Which action or prompt added a known R&D place
    for (const id of knownIds(a)) if (!before.has(id)) {
      const src = title(a, act.cardInstanceId) ?? prompt?.message.split(':')[0]?.slice(0, 40) ?? act.type;
      markSource.set(id, src);
      sources[src] = (sources[src] ?? 0) + 1;
    }
    if (pending && a.activePlayer === 'corp' && (act.type === 'ADVANCE_CARD' || act.type === 'SCORE_AGENDA')) pending.adv = true;
    // Corp turn start: main phase, full clicks, no prompt
    if (a.activePlayer === 'corp' && !a.turnStep && !a.activeRun && a.corp.clicks === a.corp.maxClicks && a.turnNumber !== lastCorpTurn && !a.pendingPrompts.length) {
      lastCorpTurn = a.turnNumber;
      for (const id of watch) if (a.runner.scoreArea.some(c => c.instanceId === id)) knownAgendaStolen++;
      watch = [];
      const ids = a.corp.hq.filter(isAgenda).map(c => c.instanceId);
      if (ids.length) {
        hqTurns++;
        pending = { k: ids.length, assumedHeld: Math.max(0, ids.length - a.corp.clicks), ids, adv: false };
      } else pending = null;
    }
    // Runner turn start
    if (a.activePlayer === 'runner' && !a.activeRun && a.turnNumber !== lastRunnerTurn && !a.pendingPrompts.length && a.runner.clicks > 0) {
      lastRunnerTurn = a.turnNumber;
      runnerTurns++;
      const accesses = 1 + breachAccesses(a, 'rd').accesses;
      const known = knownToCorpInRd(a).filter(e => e.at < accesses && a.corp.rd[e.at]?.instanceId === e.id).map(e => a.corp.rd[e.at]);
      if (known.length) {
        turnsKnown++;
        const ag = known.filter(isAgenda);
        if (ag.length) {
          turnsKnownAgenda++;
          watch = ag.map(c => c.instanceId);
          for (const c of ag) { const k = markSource.get(c.instanceId) ?? '?'; agendaSources[k] = (agendaSources[k] ?? 0) + 1; }
        } else knownNonAgenda++;
      }
      if (pending) {
        const still = pending.ids.filter(id => a.corp.hq.some(c => c.instanceId === id)).length;
        assumedInstalled += pending.k - pending.assumedHeld;
        stayed += still;
        if (still > pending.assumedHeld) {
          mismatchTurns++;
          if (pending.adv) mismatchAdvTurns++;
        }
        pending = null;
      }
    }
  }
  console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: gr.state.winner, steps, runnerTurns, turnsKnown, turnsKnownAgenda, knownNonAgenda, knownAgendaStolen, agendaSources, sources, hqTurns, assumedInstalled, stayed, mismatchTurns, mismatchAdvTurns }));
}
