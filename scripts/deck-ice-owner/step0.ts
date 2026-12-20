/**
 * Old-Corp removal step 2, step 0: who should answer corpPorts.iceServers (the leaf's price of an ice still in R&D,
 * handValues.ts placedIce). Three answers per board and ice card:
 *   old   today's port (corp/candidates.ts offeredIceServers), narrowed as placedIce narrows it: the payable offered server
 *         with the highest placedIceWorth
 *   rules SimpleCorpAI's ice steps (simpleCorp.ts rulesIceServers)
 *   hold  the server whose runner-turn hold the ice raises most (comes to hold first, then the margin), existing servers
 *         before a new remote
 * Boards: (a) Jeff's Corp games replayed move by move (tests/fixtures/human-games, config.ai 'runner'), every Corp main
 * decision; (b) SimpleCorpAI v beta's Runner on the deal list. At each board, every distinct ice in R&D (deck rows); at each
 * ice install from HQ, the card's three answers against the server it really went to (install rows; Jeff's or the new
 * Corp's). Measurement only. One JSON line per row.
 *   SRC=jeff|deals DEALS=scripts/gameplan/g3-deals.json SHARD=0/4 npx vite-node scripts/deck-ice-owner/step0.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI, rulesIceServers } from '../../src/ai/simpleCorp';
import { offeredIceServers } from '../../src/ai/corp/candidates';
import { placedIceWorth } from '../../src/ai/iceValues';
import { runnerTurnHold } from '../../src/ai/corp/placement';
import { withIceInstalled } from '../../src/ai/board';
import { inDecision } from '../../src/ai/handValues';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const SRC = process.env.SRC ?? ARGS.match(/src=(\w+)/)?.[1] ?? 'jeff';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const isIce = (c: { cardCode: string }) => cardDef(c as never).type_code === 'ice';

type Answer = { old: string; rules: string; hold: string; worth: { old: number; rules: number; hold: number } };

/** placedIce's server for an offered list: the payable one with the highest placedIceWorth ('-' with none). */
function narrowed(s: GameState, card: CardInstance, ids: string[]): { id: string; worth: number } {
  let best = { id: '-', worth: NaN };
  for (const id of ids) {
    const server = id === 'new' ? null : s.corp.servers[id];
    if (server === undefined) continue;
    const install = server?.ice.length ?? 0;
    if (install > s.corp.credits) continue;
    const worth = placedIceWorth(s, card, server, install);
    if (best.id === '-' || worth > best.worth) best = { id, worth };
  }
  return best;
}

/** The hold rule: every server the ice can be installed on, by what the ice does to its runner-turn hold. */
function holdServer(s: GameState, card: CardInstance): string {
  let view = s.corp.hq.some(c => c.instanceId === card.instanceId) ? s : { ...s, corp: { ...s.corp, hq: [...s.corp.hq, card], rd: s.corp.rd.filter(c => c.instanceId !== card.instanceId) } };
  if (view.activePlayer !== 'corp' || view.phase !== 'corp_turn' || view.activeRun || view.pendingPrompts.length || view.turnStep || view.corp.clicks <= 0)
    view = { ...view, activePlayer: 'corp', phase: 'corp_turn', activeRun: null, pendingPrompts: [], turnStep: null, priority: null, corp: { ...view.corp, clicks: Math.max(1, view.corp.clicks) } } as GameState;
  const targets = new Set<string>();
  for (const a of getLegalActions(view, 'corp')) if (a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && !a.trashFirst?.length) targets.add(a.asNewRemote ? 'new' : (a.targetServerId ?? 'new'));
  let best: { id: string; key: [number, number, number] } | null = null;
  for (const id of targets) {
    const server = id === 'new' ? null : view.corp.servers[id];
    const install = server?.ice.length ?? 0;
    if (install > view.corp.credits) continue;
    const after = withIceInstalled(view, card, server);
    const sid = server?.id ?? 'remote-placed';
    try {
      const was = server && server.ice.length ? runnerTurnHold(view, sid) : null;
      const now = runnerTurnHold(view, sid, install, after);
      const cap = (x: number) => Math.max(-10, Math.min(10, Number.isFinite(x) ? x : 10));
      const key: [number, number, number] = [now.holds && !was?.holds ? 1 : 0, cap(now.margin) - cap(was ? was.margin : -10), id === 'new' ? 0 : 1];
      if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))) best = { id, key };
    } catch {
      continue;
    }
  }
  return best?.id ?? '-';
}

function answers(s: GameState, card: CardInstance): Answer {
  return inDecision(s, 'corp', () => {
    const old = narrowed(s, card, offeredIceServers(s, card));
    const r = rulesIceServers(s, card)[0] ?? '-';
    const h = holdServer(s, card);
    const worthOf = (id: string) => (id === '-' ? NaN : narrowed(s, card, [id]).worth);
    return { old: old.id, rules: r, hold: h, worth: { old: old.worth, rules: worthOf(r), hold: worthOf(h) } };
  });
}

const atMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !s.activeRun && !s.pendingPrompts.length && !s.turnStep && s.corp.clicks > 0 && !s.winner;
const emit = (row: Record<string, unknown>) => console.log(JSON.stringify(row));
const where = (a: Extract<GameAction, { type: 'INSTALL_CARD' }>) => (a.asNewRemote ? 'new' : (a.targetServerId ?? 'new'));

/** The deck rows of one board (each distinct ice code in R&D) and, for an ice install from HQ, its install row. */
function look(game: string, s: GameState, act: GameAction | null) {
  if (!atMain(s)) return;
  const seen = new Set<string>();
  for (const card of s.corp.rd) {
    if (!isIce(card) || seen.has(card.cardCode)) continue;
    seen.add(card.cardCode);
    emit({ kind: 'deck', game, turn: s.turnNumber, clicks: s.corp.clicks, code: card.cardCode, ...answers(s, card) });
  }
  if (act?.type === 'INSTALL_CARD') {
    const card = s.corp.hq.find(c => c.instanceId === act.cardInstanceId);
    if (card && isIce(card)) emit({ kind: 'install', game, turn: s.turnNumber, clicks: s.corp.clicks, code: card.cardCode, real: where(act), ...answers(s, card) });
  }
}

if (SRC === 'jeff') {
  const dir = 'tests/fixtures/human-games';
  const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort().filter((f, i) => (process.env.FILE ? f === process.env.FILE : i % shards === shard));
  for (const file of files) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || report.config.ai !== 'runner') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    try {
      for (const act of report.moves as GameAction[]) {
        if (act.player === 'corp') look(file, s, act);
        s = executeAction(s, act);
      }
    } catch (e) {
      emit({ kind: 'error', game: file, error: String(e).slice(0, 200) });
    }
  }
} else {
  const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
  const deckNamed = (name: string) => DECKS.find(x => x.name === name) ?? (() => { throw new Error('no deck ' + name); })();
  const deals = JSON.parse(readFileSync(process.env.DEALS ?? ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
  const n = Number(process.env.N ?? ARGS.match(/n=(\d+)/)?.[1] ?? deals.length);
  for (const [seed, corpName, runnerName] of deals.slice(0, n).filter((_, i) => i % shards === shard)) {
    const game = `${seed}:${corpName}:${runnerName}`;
    const corp = new SimpleCorpAI();
    const choose = corp.chooseAction.bind(corp);
    corp.chooseAction = (s: GameState) => {
      const a = choose(s);
      look(game, s, a);
      return a;
    };
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), { corp, runner: createAgent('runner') });
    try {
      for (let i = 0; i < 6000 && !gr.state.winner; i++) if (!gr.step()) break;
    } catch (e) {
      emit({ kind: 'error', game, error: String(e).slice(0, 200) });
    }
  }
}
