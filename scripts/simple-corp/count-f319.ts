/**
 * F319 + F321 count (Corp coordinator 12-22): on Standard deals, SimpleCorpAI v today's Runner, one JSON line a game.
 * F319: Corp turns ending in a hand-size discard: cards discarded (ice, agendas among them), the cards drawn that turn
 *   beyond the mandatory draw and what drew them (the action's card, or the prompt's source).
 * F327: at each Corp main-phase decision, board.ts scoringRemote (as iceValues plannedRemote reads it: the asset form
 *   while an agenda is in HQ) v simpleCorp.ts scoringRemote, disagreements by cause.
 * F321: Corp turn starts with an agenda and no ice in HQ: how many, whether anything drew extra that turn, and HQ
 *   agendas stolen on the Runner turn after.
 *   DEALS=scripts/simple-corp/std-deals.json SHARD=0/4 bun scripts/simple-corp/count-f319.ts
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
import { SimpleCorpAI, scoringRemote as simpleRemote } from '../../src/ai/simpleCorp';
import { scoringRemote as boardRemote } from '../../src/ai/board';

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
const typeOf = (c: { cardCode: string }) => cardDef(c as never).type_code;
const title = (s: GameState, id?: string) => {
  const c = id ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : undefined;
};

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  let corpTurns = 0, discardTurns = 0, discarded = 0, discardedIce = 0, discardedAgenda = 0, discardTurnsExtraDraw = 0, extraDrawn = 0;
  const extraSources: Record<string, number> = {};
  const discardTurnSources: Record<string, number> = {};
  let noIceTurns = 0, noIceExtraDraw = 0, noIceHqSteals = 0;
  let turn: { n: number; drawn: number; sources: Record<string, number>; noIce: string[] | null } | null = null;
  let lastRunnerTurn = -1;
  let lastCorpTurn = -1;
  let watch: string[] = [];
  const f327: Record<string, number> = { decisions: 0, agree: 0 };
  let steps = 0;
  for (; steps < 20000; steps++) {
    const s = gr.state;
    if (s.winner) break;
    const prompt = activePrompt(s);
    if (s.activePlayer === 'corp' && !prompt && !s.activeRun && !s.turnStep && s.corp.clicks > 0) {
      f327.decisions++;
      const b = boardRemote(s, s.corp.hq.some(c => typeOf(c) === 'agenda'));
      const r = simpleRemote(s);
      let cause = 'agree';
      if ((b?.id ?? null) !== (r?.id ?? null)) {
        if (r && r.ice.length === 0) cause = 'simpleUniced';
        else if (!r) cause = 'simpleNone';
        else if (r.root.some(c => typeOf(c) === 'agenda') && (b?.ice.length ?? 0) > r.ice.length) cause = 'agendaLessIce';
        else if (b && b.root.some(c => typeOf(c) === 'asset')) cause = 'boardAssetForm';
        else if (b && b.ice.length === r.ice.length) cause = 'tie';
        else cause = 'other';
      }
      f327[cause] = (f327[cause] ?? 0) + 1;
    }
    const hqBefore = new Set(s.corp.hq.map(c => c.instanceId));
    const rdBefore = new Set(s.corp.rd.map(c => c.instanceId));
    if (!gr.step()) break;
    const a = gr.state;
    const act = gr.last as GameAction & { cardInstanceId?: string; choice?: { kind?: string; cardInstanceIds?: string[] } };
    // A new Corp turn
    if (a.activePlayer === 'corp' && a.turnNumber !== lastCorpTurn) {
      lastCorpTurn = a.turnNumber;
      corpTurns++;
      // HQ agendas from a no-ice turn stolen on the Runner turn in between
      noIceHqSteals += watch.filter(id => a.runner.scoreArea.some(c => c.instanceId === id)).length;
      watch = [];
      turn = { n: a.turnNumber, drawn: 0, sources: {}, noIce: null };
    }
    if (turn && a.activePlayer === 'corp') {
      const drawn = a.corp.hq.filter(c => !hqBefore.has(c.instanceId) && rdBefore.has(c.instanceId)).length;
      if (drawn) {
        const src = title(s, act.cardInstanceId) ?? prompt?.message.split(':')[0]?.slice(0, 40) ?? act.type;
        turn.drawn += drawn;
        turn.sources[src] = (turn.sources[src] ?? 0) + drawn;
      }
      // Turn start in the main phase: agendas and no ice in HQ
      if (!turn.noIce && !a.turnStep && a.corp.clicks === a.corp.maxClicks && !a.pendingPrompts.length) {
        const hq = a.corp.hq;
        turn.noIce = hq.some(c => typeOf(c) === 'agenda') && !hq.some(c => typeOf(c) === 'ice') ? hq.filter(c => typeOf(c) === 'agenda').map(c => c.instanceId) : [];
        // Draws before this point (turn-begins effects) are not the main phase's
        turn.sources = {};
        turn.drawn = 0;
      }
    }
    // The hand-size discard (Corp, discard prompt)
    if (turn && act.player === 'corp' && act.type === 'RESOLVE_PROMPT' && act.choice?.kind === 'discard') {
      const ids = act.choice.cardInstanceIds ?? [];
      if (ids.length) {
        discardTurns++;
        discarded += ids.length;
        discardedIce += ids.filter(id => { const c = findCardAnywhere(a, id); return c && typeOf(c) === 'ice'; }).length;
        discardedAgenda += ids.filter(id => { const c = findCardAnywhere(a, id); return c && typeOf(c) === 'agenda'; }).length;
        if (turn.drawn > 0) discardTurnsExtraDraw++;
        for (const [k, v] of Object.entries(turn.sources)) discardTurnSources[k] = (discardTurnSources[k] ?? 0) + v;
      }
    }
    // Runner turn start: close the Corp turn
    if (a.activePlayer === 'runner' && a.turnNumber !== lastRunnerTurn && !a.activeRun && a.runner.clicks > 0 && !a.pendingPrompts.length) {
      lastRunnerTurn = a.turnNumber;
      if (turn) {
        extraDrawn += turn.drawn;
        for (const [k, v] of Object.entries(turn.sources)) extraSources[k] = (extraSources[k] ?? 0) + v;
        if (turn.noIce?.length) {
          noIceTurns++;
          if (turn.drawn > 0) noIceExtraDraw++;
          watch = turn.noIce;
        } else watch = [];
        turn = null;
      }
    }
  }
  console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: gr.state.winner, steps, corpTurns, discardTurns, discarded, discardedIce, discardedAgenda, discardTurnsExtraDraw, extraDrawn, extraSources, discardTurnSources, noIceTurns, noIceExtraDraw, noIceHqSteals, f327 }));
}
