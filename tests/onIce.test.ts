import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { runnerCardValue } from '../src/ai/cardValues';
import { corpCardValue, coverageWorth, evaluate, rigCardLost } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { heldRelief, iceWorth, paidOnIce } from '../src/ai/iceValues';
import { K } from '../src/ai/params';
import { P, asSide } from '../src/ai/pricing';
import { walkBoardTerms } from '../src/ai/promptOutcome';
import { lostCardPrice } from '../src/ai/runner/walkWorth';
import { RATES } from '../src/ai/valueModel';
import { CardInstance, GameAction, GameState, SideCode, activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * A card whose entry prices what it does to the installed ice (CardAI onIce) is on the board at the larger of that entry
 * and what the ice's own price moves by, never both (evaluate.ts paidOnIce). "Each piece of ice gets -1 strength" (The
 * Tungsten Tailor), "Each installed non-AI icebreaker gets +2 strength" (K2CP Turbine), "Host ice gets -2 strength. Each
 * other piece of ice protecting this server gets -1 strength" (Monkeywrench), "The rez cost of each piece of ice is
 * increased by 1" (Fransofia Ward). Boards: persons' recorded games, the middle one of the Runner's turns from turn 5.
 */
const TAILOR = '36003', TURBINE = '33090', MONKEYWRENCH = '34006', WARD = '35021';
const asked = <T>(s: GameState, side: SideCode, fn: () => T): T => asSide(side, () => inDecision(s, side, fn));

/** The middle Runner turn's board of a recorded game, or the board after its move `move`. */
function midGame(game: number, move?: number): GameState {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  const turns: GameState[] = [];
  for (const m of r.moves as GameAction[]) {
    const begins = s.activePlayer === 'runner' && s.turnNumber >= 5 && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;
    if (begins && turns.at(-1)?.turnNumber !== s.turnNumber) turns.push(s);
    s = executeAction(s, m);
    if (move !== undefined && move-- === 0) return s;
  }
  return turns[Math.floor(turns.length / 2)];
}

/** The board with these cards installed, Monkeywrench on the first rezzed ice. */
function withCards(s: GameState, ...codes: string[]): { s: GameState; cards: CardInstance[] } {
  const z = structuredClone(s);
  const cards = codes.map(code => {
    const card = { ...createCardInstance(z, code), isRezzed: true };
    if (code === MONKEYWRENCH) card.hostedOnId = Object.values(z.corp.servers).flatMap(v => v.ice).find(i => i.isRezzed)!.instanceId;
    const type = cardDef(card).type_code;
    z.runner.rig[type === 'program' ? 'programs' : type === 'hardware' ? 'hardware' : 'resources'].push(card);
    return card;
  });
  return { s: z, cards };
}
const forRunner = (s: GameState, side: SideCode) => asked(s, side, () => (side === 'runner' ? 1 : -1) * evaluate(s, side));
const entry = (s: GameState, c: CardInstance, side: SideCode) => asked(s, side, () => RATES.rigCardScale * runnerCardValue(c.cardCode, s, c));
const iceSum = (s: GameState, side: SideCode) => asked(s, side, () => Object.values(s.corp.servers).flatMap(v => v.ice).reduce((n, c) => n + iceWorth(s, c, side), 0));
/** What the installed ice loses to these cards. */
function gain(s: GameState, side: SideCode, ...cards: CardInstance[]): number {
  const stays = (c: CardInstance) => !cards.some(x => x.instanceId === c.instanceId);
  const rig = s.runner.rig;
  return iceSum({ ...s, runner: { ...s.runner, rig: { ...rig, programs: rig.programs.filter(stays), hardware: rig.hardware.filter(stays), resources: rig.resources.filter(stays) } } }, side) - iceSum(s, side);
}

describe('a card that acts on ice is paid once, at the larger of its entry and what the ice loses', () => {
  const boards = [136, 137, 141, 142, 147].map(game => ({ game, s: midGame(game) }));

  it('the board with it, less the board without it', () => {
    const moved = new Set<string>();
    for (const { game, s } of boards) {
      for (const code of [TAILOR, TURBINE, MONKEYWRENCH, WARD]) {
        // On #147 a trojan also opens its host for Umbrella, which the breaker cover pays: a third thing the card does
        if (code === MONKEYWRENCH && game === 147) continue;
        const { s: on, cards: [card] } = withCards(s, code);
        for (const side of ['runner', 'corp'] as const) {
          const own = entry(on, card, side), ice = gain(on, side, card);
          if (ice > 0) moved.add(code);
          const adds = forRunner(on, side) - forRunner(s, side);
          expect(Math.abs(adds - Math.max(own, ice)), `#${game} ${cardDef(card).title} ${side}`).toBeLessThan(P(K.click));
          expect(asked(on, side, () => rigCardLost(on, [card])), `#${game} ${cardDef(card).title} ${side} lost`).toBeCloseTo(Math.max(own, ice), 6);
        }
      }
    }
    expect([...moved].sort()).toEqual([TURBINE, MONKEYWRENCH, WARD, TAILOR].sort());
  });

  it('where the ice loses more than the entry, the rest is what losing the card gives back', () => {
    const { s: on, cards: [card] } = withCards(midGame(147), MONKEYWRENCH);
    const own = entry(on, card, 'corp'), ice = gain(on, 'corp', card);
    expect(ice).toBeGreaterThan(own);
    expect(asked(on, 'corp', () => heldRelief(on, card, 0))).toBeCloseTo(ice - own, 9);
    expect(asked(on, 'corp', () => paidOnIce(on, 'corp'))).toBeCloseTo(own, 9);
    expect(asked(on, 'corp', () => lostCardPrice(on, card, 0, 0))).toBeCloseTo(ice, 9);
  });

  it('Monkeywrench beside Umbrella, also where a trojan in the grip opens the same ice: the ice and the entry once, the cover beside them', () => {
    // #147 turn 8, and its turn 6 board after Muse's search took Umbrella, trojans still in the grip (keptInstall.ts openedIce)
    const search = midGame(147, 77);
    const take = getLegalActions(search, 'runner').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.some(id => cardDef(findCardAnywhere(search, id)!).title === 'Umbrella'));
    const gained: number[] = [];
    for (const s of [midGame(147), executeAction(search, take!)]) {
      const cover = (b: GameState) => asked(b, 'runner', () => coverageWorth(b, b.runner.rig.programs));
      for (const host of Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed))) {
        const { s: on, cards: [card] } = withCards(s, MONKEYWRENCH);
        card.hostedOnId = host.instanceId;
        const adds = forRunner(on, 'runner') - forRunner(s, 'runner') - (cover(on) - cover(s));
        const own = entry(on, card, 'runner'), ice = gain(on, 'runner', card);
        // Ice can get dearer beside it (the other Descent on turn 6: the program at hand read as opening it is another one);
        // that stands beside the entry, it is no second payment
        expect(Math.abs(adds - (ice > 0 ? Math.max(own, ice) : own + ice)), `on ${cardDef(host).title}: adds ${adds}, own ${own}, ice ${ice}`).toBeLessThan(P(K.click));
        gained.push(ice);
      }
    }
    expect(Math.max(...gained)).toBeGreaterThan(0);
  });

  it('two at once are worth the larger of both entries and what the ice loses to both, and losing one is the step between', () => {
    for (const { game, s } of boards) {
      const { s: on, cards } = withCards(s, TAILOR, TURBINE);
      for (const side of ['runner', 'corp'] as const) {
        const own = cards.map(c => entry(on, c, side));
        const both = Math.max(own[0] + own[1], gain(on, side, ...cards));
        expect(Math.abs(forRunner(on, side) - forRunner(s, side) - both), `#${game} ${side}`).toBeLessThan(P(K.click));
        const one = withCards(s, TAILOR);
        const kept = Math.max(own[0], gain(one.s, side, ...one.cards));
        expect(asked(on, side, () => rigCardLost(on, [cards[1]])), `#${game} ${side} lost`).toBeCloseTo(both - kept, 6);
      }
    }
  });

  it('the loss of the card is the same before a run and once it has begun', () => {
    const { s: on, cards } = withCards(midGame(142), TAILOR, TURBINE);
    const begun = executeAction(on, getLegalActions(on, 'runner').find(a => a.type === 'INITIATE_RUN')!);
    expect(begun.activeRun).not.toBeNull();
    for (const c of cards) {
      expect(gain(on, 'runner', ...cards)).toBeGreaterThan(0);
      const lost = (b: GameState) => asked(b, 'runner', () => heldRelief(b, c, 0));
      expect(lost(begun)).toBeCloseTo(lost(on), 6);
    }
  });

  it("an in-run answer leaves the card's part out with the ice's price", () => {
    const { s: on } = withCards(midGame(142), TAILOR);
    const paid = asked(on, 'runner', () => paidOnIce(on, 'runner'));
    expect(paid).toBeGreaterThan(0);
    expect(asked(on, 'runner', () => walkBoardTerms(on) - evaluate(on, 'runner'))).toBeCloseTo(iceSum(on, 'runner') + paid, 6);
  });
});

/**
 * The Corp's own such cards: "Each advanced piece of ice protecting this server gets +2 strength" (Isaac Liberdade), "The
 * rez cost of each piece of ice protecting this server is lowered by 2" (Vovô Ozetti).
 */
describe('a Corp card that acts on ice is paid once too', () => {
  const LIBERDADE = '34129', VOVO = '34038';
  const forCorp = (s: GameState, side: SideCode) => -forRunner(s, side);
  /** The board with the upgrade in the root of `server`, its ice advanced twice. */
  function at(s: GameState, server: string, codes: string[], rezzed = true): { s: GameState; cards: CardInstance[] } {
    const z = structuredClone(s);
    z.corp.servers[server].ice.forEach(i => (i.advancementCounters = Math.max(2, i.advancementCounters)));
    const cards = codes.map(code => ({ ...createCardInstance(z, code), isRezzed: rezzed, runnerKnows: rezzed }));
    z.corp.servers[server].root.push(...cards);
    return { s: z, cards };
  }

  it('the board with it, less the board without it', () => {
    const moved = new Set<string>();
    for (const game of [136, 137, 141, 142, 147]) {
      const s = midGame(game);
      for (const [server, { ice: iced, root }] of Object.entries(s.corp.servers)) {
        // Beside an agenda the ice also keeps it from being stolen, which the agenda's own price reads
        if (!iced.length || root.some(c => cardDef(c).type_code === 'agenda')) continue;
        for (const code of [LIBERDADE, VOVO]) {
          const bare = at(s, server, []).s;
          const { s: on, cards: [card] } = at(s, server, [code]);
          for (const side of ['corp', 'runner'] as const) {
            const own = asked(on, side, () => corpCardValue(card, on, side));
            const ice = iceSum(on, side) - iceSum(bare, side);
            if (ice > 0.1) moved.add(code);
            const adds = forCorp(on, side) - forCorp(bare, side);
            expect(Math.abs(adds - Math.max(own, ice)), `#${game} ${cardDef(card).title} ${server} ${side}: adds ${adds}, own ${own}, ice ${ice}`).toBeLessThan(P(K.click));
          }
        }
      }
    }
    expect([...moved].sort()).toEqual([VOVO, LIBERDADE].sort());
  });

  it('facedown it does nothing to the ice, so nothing is taken back', () => {
    const { s: on } = at(midGame(142), 'hq', [LIBERDADE], false);
    expect(asked(on, 'corp', () => paidOnIce(on, 'corp'))).toBe(0);
  });
});
