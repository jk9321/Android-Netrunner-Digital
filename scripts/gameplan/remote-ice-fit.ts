/**
 * Which ice the scoring remote gets (Corp coord 12-19 03:26Z, read-only): every ice install on the scoring remote (the
 * target is the scoring remote before or after the install, corp/lines.ts scoringRemote with assets; a new remote that
 * becomes it counts), in Jeff's Corp games (MODE=jeff: every human-games fixture with config.ai 'runner', replayed) or the
 * AI Corp on the deal list (MODE=ai: Normal v Normal, beta play). For each: the ice, its subtypes and strength, the rig's
 * coverage then (installed icebreakers' breakerTypesNow; breakerOdds' chance the Runner covers it by its next turn), the
 * strongest installed breaker that covers it (breakerStrength), the credits to get past it rezzed (iceCreditNeed on
 * asRezzed) v the Runner's next-turn budget (credits + runnerEarnings), the other ice in HQ that would stop the Runner
 * (uncovered subtype or need over budget) and could be installed (install cost), the step that placed it (AI: onDecided)
 * and its order section and rank (corpCandidates), and the remote's hold once rezzed (serverHold, the Runner's turn, rez
 * money unlimited) and on the Corp's own credits. One JSON line an install ("ice"), one a game.
 *   MODE=jeff npx vite-node scripts/gameplan/remote-ice-fit.ts
 *   MODE=ai DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/remote-ice-fit.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions, rezCostOf } from '../../src/core';
import { breakerStrength, iceStrength, iceSubtypes, installedIcebreakers } from '../../src/core/engine/ice';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { breakerTypesNow } from '../../src/ai/evaluate';
import { breakerOdds } from '../../src/ai/effectValues';
import { asRezzed, iceCreditNeed } from '../../src/ai/runs';
import { runnerEarnings } from '../../src/ai/nextTurnMoney';
import { scoringRemote } from '../../src/ai/corp/lines';
import { serverHold } from '../../src/ai/corp/hold';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const mode = process.env.MODE ?? process.env.ARGS?.match(/mode=(\w+)/)?.[1] ?? 'ai';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0;
const corpView = <T>(s: GameState, f: (v: GameState) => T): T => asSide('corp', () => inDecision(s, 'corp', () => f(corpDecisionView(structuredClone(s)))));
const serverOf = (s: GameState, id: string) => Object.values(s.corp.servers).find(v => v.ice.some(c => c.instanceId === id))?.id;
type Install = { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
const BLOCK = 99;

/** The rig's coverage of `ice` and what getting past it costs, on board `s` (the Runner's view as the Corp reads it). */
function fit(s: GameState, ice: CardInstance) {
  const rig = installedIcebreakers(s);
  const types = iceSubtypes(ice, s);
  const covering = rig.filter(b => { const t = breakerTypesNow(s, b); return t === 'any' || (!!t && types.some(x => t.includes(x))); });
  const need = Math.min(BLOCK, iceCreditNeed(s, asRezzed(s, ice)));
  const budget = s.runner.credits + (runnerEarnings(s)[0] ?? 0);
  return {
    types, strength: iceStrength(s, ice), covered: covering.length > 0,
    breakerStr: covering.length ? Math.max(...covering.map(b => breakerStrength(s, b))) : null,
    odds: breakerOdds(s, [ice]).chance, need, budget, stops: need > budget,
  };
}

function record(before: GameState, a: Install, after: GameState, extra: Record<string, unknown>) {
  if (a.type !== 'INSTALL_CARD' || !a.cardInstanceId) return null;
  const card = before.corp.hq.find(c => c.instanceId === a.cardInstanceId);
  if (!card || typeOf(card) !== 'ice') return null;
  const server = serverOf(after, card.instanceId);
  if (!server || !server.startsWith('remote')) return null;
  const was = corpView(before, v => scoringRemote(v, true)?.id ?? null);
  const now = corpView(after, v => scoringRemote(v, true)?.id ?? null);
  if (server !== was && server !== now) return null;
  return corpView(after, v => {
    const placed = v.corp.servers[server].ice.find(c => c.instanceId === card.instanceId)!;
    const mine = fit(v, placed);
    const installCost = (before.corp.servers[server]?.ice.length ?? 0);
    const alts = before.corp.hq.filter(c => c.instanceId !== card.instanceId && typeOf(c) === 'ice' && c.cardCode !== card.cardCode)
      .map(c => ({ title: cardDef(c).title, rez: rezCostOf(v, c), ...fit(v, c), installable: before.corp.credits >= installCost }));
    const better = alts.filter(x => x.installable && (!x.covered || x.stops));
    // ... and its rez within the Corp's credits after the install (the Runner's next turn: corpCreditsOnRunnerTurn's clicks aside)
    const betterRezzable = better.filter(x => x.rez <= before.corp.credits - installCost);
    const paid = serverHold(v, server, { when: 'runnerTurn', corpCredits: 999 });
    const own = serverHold(v, server, { when: 'runnerTurn', corpCredits: v.corp.credits });
    return {
      kind: 'ice', ...extra, turn: before.turnNumber, server, newRemote: !!a.asNewRemote, depth: v.corp.servers[server].ice.length,
      title: cardDef(card).title, rez: rezCostOf(v, placed), credits: before.corp.credits, ...mine,
      hqIce: alts.length, betterInHq: better.length, betterRezzable: betterRezzable.length, betterTitles: better.map(x => x.title).slice(0, 4),
      chosenStopsOrUncovered: !mine.covered || mine.stops,
      holdsPaid: paid.holds, marginPaid: Number.isFinite(paid.margin) ? paid.margin : null, holdsOwn: own.holds, marginOwn: Number.isFinite(own.margin) ? own.margin : null,
      hqAgendas: before.corp.hq.filter(c => typeOf(c) === 'agenda').length,
    };
  });
}

if (mode === 'jeff') {
  const DIR = 'tests/fixtures/human-games';
  type Report = { config: { seed: number; ai?: string; corpDeck: never; runnerDeck: never; difficulty?: string }; moves: GameAction[]; startStops?: GameState['stops'] };
  const reports = readdirSync(DIR).filter(f => /^report-\d+\.json$/.test(f)).map(f => ({ id: Number(f.match(/\d+/)![0]), r: JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as Report })).filter(x => x.r.config.ai === 'runner').sort((a, b) => a.id - b.id);
  for (const { id, r } of reports) {
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    let n = 0;
    for (const m of r.moves) {
      let b: GameState;
      try { b = executeAction(s, m); } catch { break; }
      if ((m as { player?: string }).player === 'corp') {
        const rec = record(s, m as Install, b, { src: 'jeff', report: id, difficulty: r.config.difficulty ?? null, by: 'jeff' });
        if (rec) { console.log(JSON.stringify(rec)); n++; }
      }
      s = b;
    }
    console.log(JSON.stringify({ kind: 'game', src: 'jeff', report: id, difficulty: r.config.difficulty ?? null, winner: s.winner, installs: n }));
  }
} else {
  const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
  const deckNamed = (name: string) => DECKS.find(x => x.name === name)!;
  const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
  const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);
  for (const [seed, corpName, runnerName] of deals) {
    const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    let n = 0;
    withDiagnostics(d => {
      const step = { last: '' };
      d.onDecided = name => void (step.last = name);
      for (let k = 0; k < 20000; k++) {
        if (gr.state.winner) break;
        const before = gr.state;
        step.last = '';
        // The order's section and rank for each ice install offered (asked before the step; play unchanged)
        const order = isMain(before) && before.corp.hq.some(c => typeOf(c) === 'ice')
          ? corpView(before, v => corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false }).map((c, i) => ({ a: c.action as Install, section: c.section, behind: !!(c as { behind?: boolean }).behind, rank: i })))
          : null;
        if (!gr.step()) break;
        const act = gr.last as Install & { player?: string } | undefined;
        if (act && act.player === 'corp' && act.type === 'INSTALL_CARD') {
          const o = order?.find(x => x.a.type === 'INSTALL_CARD' && x.a.cardInstanceId === act.cardInstanceId && (x.a.targetServerId ?? 'new') === (act.targetServerId ?? 'new'));
          const rec = record(before, act, gr.state, { src: 'ai', seed, corp: corpName, runner: runnerName, by: step.last, section: o?.section ?? null, behind: o?.behind ?? null, rank: o?.rank ?? null });
          if (rec) { console.log(JSON.stringify(rec)); n++; }
        }
      }
    });
    console.log(JSON.stringify({ kind: 'game', src: 'ai', seed, corp: corpName, runner: runnerName, winner: gr.state.winner, installs: n }));
  }
}
