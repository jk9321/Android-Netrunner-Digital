/**
 * Issue #83 step 1 follow-up (Runner rework coordinator, 21:22Z): the Corp chooses what leaves HQ unseen, so is a uniform
 * matching wrong in a systematic way? One JSON line per unseen departure from HQ (to facedown Archives, installed
 * facedown, or into R&D; rules 1.12.3, 4.4.6b, 4.6.6d), with what left (agenda or not, a card the Runner had seen or not)
 * against what could have left: the HQ cards that fit the place (truth) and the seen cards that fit (the list).
 *   MODE=human npx vite-node scripts/runner-rework/i83/departures.ts
 *   MODE=self SEEDS=1001,1231 npx vite-node scripts/runner-rework/i83/departures.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { CardInstance, GameAction, GameState, KnownHandCard, createInitialGameState, executeAction, getCardDefinition } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { valueLoops } from '../../../src/ai/valueModel';

const typeOf = (code: string) => getCardDefinition(code)?.type_code ?? '';
const list = (s: GameState): KnownHandCard[] => (s.corp.knownToRunner ?? []).filter(e => typeof e === 'object');
type Place = 'discard' | 'ice' | 'remoteRoot' | 'centralRoot' | 'rd';
const fits = (place: Place, code: string) => {
  const t = typeOf(code);
  if (place === 'ice') return t === 'ice';
  if (place === 'remoteRoot') return ['agenda', 'asset', 'upgrade'].includes(t);
  if (place === 'centralRoot') return t === 'upgrade';
  return true;
};

/** Where a card that left HQ went, when the Runner did not see it go; undefined when it went somewhere open. */
function unseenPlace(s: GameState, id: string): Place | undefined {
  if (s.corp.archives.faceDown.some(c => c.instanceId === id)) return 'discard';
  if (s.corp.rd.some(c => c.instanceId === id)) return 'rd';
  for (const server of Object.values(s.corp.servers)) {
    const ice = server.ice.find(c => c.instanceId === id);
    if (ice) return ice.isRezzed || ice.faceUp ? undefined : 'ice';
    const root = server.root.find(c => c.instanceId === id);
    if (root) return root.isRezzed || root.faceUp ? undefined : server.isRemote ? 'remoteRoot' : 'centralRoot';
  }
  return undefined;
}

function step(prev: GameState, s: GameState, tag: Record<string, unknown>): void {
  if (prev.corp.hq.length === 0) return;
  const now = new Set(s.corp.hq.map(c => c.instanceId));
  const gone = prev.corp.hq.filter(c => !now.has(c.instanceId));
  if (gone.length === 0) return;
  const seen = list(prev);
  const seenIds = new Set(seen.map(e => e.id));
  for (const card of gone) {
    const place = unseenPlace(s, card.instanceId);
    if (!place) continue;
    const could = prev.corp.hq.filter((c: CardInstance) => fits(place, c.cardCode));
    const seenCould = seen.filter(e => fits(place, e.code) && prev.corp.hq.some(c => c.instanceId === e.id));
    console.log(JSON.stringify({
      ...tag,
      turn: prev.turnNumber,
      place,
      agenda: typeOf(card.cardCode) === 'agenda',
      wasSeen: seenIds.has(card.instanceId),
      hq: prev.corp.hq.length,
      could: could.length,
      couldAgendas: could.filter(c => typeOf(c.cardCode) === 'agenda').length,
      seenCould: seenCould.length,
      seenCouldAgendas: seenCould.filter(e => typeOf(e.code) === 'agenda').length,
      listed: seen.length,
    }));
  }
}

const mode = process.env.MODE ?? 'human';
if (mode === 'human') {
  const dir = 'tests/fixtures/human-games';
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    // the Corp is a person when the AI plays the Runner
    const tag = { game: f.replace('.json', ''), corpBy: report.config.ai === 'runner' ? 'human' : 'ai' };
    for (const move of report.moves as GameAction[]) {
      const prev = s;
      try {
        s = executeAction(s, move);
      } catch {
        break;
      }
      step(prev, s, tag);
    }
  }
} else {
  const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
  const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
  for (const seed of (process.env.SEEDS ?? '').split(',').filter(Boolean).map(Number)) {
    const p = Math.floor((seed - 1001) / 10);
    const c = corpDecks[Math.floor(p / runnerDecks.length) % corpDecks.length];
    const r = runnerDecks[p % runnerDecks.length];
    valueLoops.clear();
    const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 6000; i++) {
      const prev = g.state;
      if (!g.step()) break;
      step(prev, g.state, { game: `s${seed}`, corpBy: 'self' });
    }
  }
}
