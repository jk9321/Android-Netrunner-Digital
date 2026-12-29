import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { runnerCardValue } from '../src/ai/cardValues';
import { corpCardValue, coverageLost, coverageWorth, evaluate, rezzedCover, rigCardLost } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { breakerRelief, heldRelief, iceWorth, paidOnIce } from '../src/ai/iceValues';
import { K } from '../src/ai/params';
import { P, asSide } from '../src/ai/pricing';
import { walkBoardTerms } from '../src/ai/promptOutcome';
import { lostCardPrice } from '../src/ai/runner/walkWorth';
import { RATES } from '../src/ai/valueModel';
import { breakerScript } from '../src/core/engine/ice';
import { CardInstance, GameAction, GameState, SideCode, activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * A card whose entry prices what it does to the installed ice (CardAI onIce) is on the board at the larger of that entry
 * and what the ice's own price moves by, never both (evaluate.ts paidOnIce). "Each piece of ice gets -1 strength" (The
 * Tungsten Tailor), "Each installed non-AI icebreaker gets +2 strength" (K2CP Turbine), "Host ice gets -2 strength. Each
 * other piece of ice protecting this server gets -1 strength" (Monkeywrench), "The rez cost of each piece of ice is
 * increased by 1" (Fransofia Ward), and Hush, which takes its host's abilities. The Runner's icebreakers are paid the same way: their cover for the ice rezzed already
 * (rezzedCover) stands beside those entries, and what all of them take off the ice against the sum (paidOnce).
 * Boards: persons' recorded games, the middle one of the Runner's turns from turn 5.
 */
const TAILOR = '36003', TURBINE = '33090', MONKEYWRENCH = '34006', WARD = '35021', HUSH = '33071';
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
/** What the Runner's cards acting on ice and its icebreakers are worth: each group the larger of what it is paid for itself and what the ice loses to it, the acting cards beside the breakers. */
function paidOnce(s: GameState, side: SideCode): number {
  const acting = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].filter(c => [TAILOR, TURBINE, MONKEYWRENCH, WARD, HUSH].includes(c.cardCode));
  const breakers = s.runner.rig.programs.filter(c => breakerScript(c));
  const entries = acting.reduce((n, c) => n + entry(s, c, side), 0), ice = gain(s, side, ...acting);
  const cover = asked(s, side, () => rezzedCover(s, s.runner.rig.programs));
  // Ice can get dearer beside a card (the program at hand read as opening it is another one): that is no second payment
  const part = (own: number, moved: number) => (moved > 0 ? Math.max(own, moved) : own + moved);
  return part(entries, ice) + part(cover, gain(s, side, ...breakers, ...acting) - ice);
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
          if (gain(on, side, card) > 0) moved.add(code);
          const worth = paidOnce(on, side) - paidOnce(s, side);
          const adds = forRunner(on, side) - forRunner(s, side);
          expect(Math.abs(adds - worth), `#${game} ${cardDef(card).title} ${side}: adds ${adds}, worth ${worth}`).toBeLessThan(P(K.click));
          expect(asked(on, side, () => rigCardLost(on, [card])), `#${game} ${cardDef(card).title} ${side} lost`).toBeCloseTo(Math.max(0, worth), 6);
        }
      }
    }
    expect([...moved].sort()).toEqual([TURBINE, MONKEYWRENCH, WARD, TAILOR].sort());
  });

  it('past its entry, losing the card gives back the rest of what the board loses', () => {
    const { s: on, cards: [card] } = withCards(midGame(147), MONKEYWRENCH);
    const own = entry(on, card, 'corp'), worth = paidOnce(on, 'corp') - paidOnce(midGame(147), 'corp');
    expect(asked(on, 'corp', () => heldRelief(on, card, 0))).toBeCloseTo(worth - own, 9);
    expect(asked(on, 'corp', () => lostCardPrice(on, card, 0, 0))).toBeCloseTo(worth, 9);
  });

  it('Monkeywrench beside Umbrella, also where a trojan in the grip opens the same ice: the ice and the entry once, the cover beside them', () => {
    // #147 turn 8, and its turn 6 board after Muse's search took Umbrella, trojans still in the grip (keptInstall.ts openedIce)
    const search = midGame(147, 77);
    const take = getLegalActions(search, 'runner').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.some(id => cardDef(findCardAnywhere(search, id)!).title === 'Umbrella'));
    const gained: number[] = [];
    for (const s of [midGame(147), executeAction(search, take!)]) {
      // The cover for ice still to come stands beside
      const cover = (b: GameState) => asked(b, 'runner', () => coverageWorth(b, b.runner.rig.programs) - rezzedCover(b, b.runner.rig.programs));
      for (const host of Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed))) {
        const { s: on, cards: [card] } = withCards(s, MONKEYWRENCH);
        card.hostedOnId = host.instanceId;
        const adds = forRunner(on, 'runner') - forRunner(s, 'runner') - (cover(on) - cover(s));
        const worth = paidOnce(on, 'runner') - paidOnce(s, 'runner');
        expect(Math.abs(adds - worth), `on ${cardDef(host).title}: adds ${adds}, worth ${worth}`).toBeLessThan(P(K.click));
        gained.push(gain(on, 'runner', card));
      }
    }
    expect(Math.max(...gained)).toBeGreaterThan(0);
  });

  it('Hush on its host: the larger of its entry and what the host loses; nothing is taken back where the host gets dearer', () => {
    const FUNHOUSE = '30054', BRAN = '30039';
    // Funhouse loses its toll on encounter; Brân loses the click that breaks a subroutine
    const onHost = (game: number, code: string) => {
      const s = structuredClone(midGame(game));
      const host = { ...createCardInstance(s, code), isRezzed: true, runnerKnows: true };
      s.corp.servers.hq.ice.push(host);
      const { s: on, cards: [card] } = withCards(s, HUSH);
      card.hostedOnId = host.instanceId;
      return { s, on, card };
    };
    let most = 0;
    for (const game of [136, 142, 146]) {
      for (const side of ['runner', 'corp'] as const) {
        const { s, on, card } = onHost(game, FUNHOUSE);
        const gained = gain(on, side, card), worth = paidOnce(on, side) - paidOnce(s, side), adds = forRunner(on, side) - forRunner(s, side);
        most = Math.max(most, gained);
        expect(Math.abs(adds - worth), `#${game} ${side}: adds ${adds}, worth ${worth}`).toBeLessThan(P(K.click));
        const dearer = onHost(game, BRAN), taken = (b: GameState) => asked(b, side, () => paidOnIce(b, side));
        expect(gain(dearer.on, side, dearer.card), `#${game} ${side}`).toBeLessThan(0);
        expect(taken(dearer.on), `#${game} ${side}`).toBeCloseTo(taken(dearer.s), 6);
      }
    }
    expect(most).toBeGreaterThan(0.5);
  });

  it('two at once are worth the larger of both entries and what the ice loses to both, and losing one is the step between', () => {
    for (const { game, s } of boards) {
      const { s: on, cards } = withCards(s, TAILOR, TURBINE);
      for (const side of ['runner', 'corp'] as const) {
        const both = paidOnce(on, side) - paidOnce(s, side);
        expect(Math.abs(forRunner(on, side) - forRunner(s, side) - both), `#${game} ${side}`).toBeLessThan(P(K.click));
        const kept = paidOnce(withCards(s, TAILOR).s, side) - paidOnce(s, side);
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

/** An icebreaker covers the ice rezzed already (coverageWorth) and takes its cost off that ice's price: the same credits, paid once. */
describe('the icebreakers are paid once too, at the larger of their cover for the rezzed ice and what the ice loses', () => {
  /** Every Runner turn from turn 3 of a recorded game, before its first click. */
  function turnsOf(game: number): GameState[] {
    const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
    let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
    const turns: GameState[] = [];
    for (const m of r.moves as GameAction[]) {
      if (s.activePlayer === 'runner' && s.turnNumber >= 3 && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner && turns.at(-1)?.turnNumber !== s.turnNumber) turns.push(s);
      s = executeAction(s, m);
    }
    return turns;
  }
  const without = (s: GameState, gone: CardInstance[]): GameState => ({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.filter(c => !gone.includes(c)) } } });

  it('on every turn of seven recorded games: the board with its breakers, less the board without them', () => {
    let boards = 0;
    for (const game of [136, 137, 141, 142, 144, 146, 147]) {
      for (const s of turnsOf(game)) {
        const breakers = s.runner.rig.programs.filter(c => breakerScript(c));
        if (!breakers.length) continue;
        boards++;
        const bare = without(s, breakers);
        for (const side of ['runner', 'corp'] as const) {
          // The board's terms that pay them: the cover for rezzed ice, the ice's price, and what is taken back
          const terms = (b: GameState) => asked(b, side, () => rezzedCover(b, b.runner.rig.programs) - paidOnIce(b, side)) - iceSum(b, side);
          // (Each board is priced as its own decision's, so within a click)
          expect(Math.abs(terms(s) - terms(bare) - (paidOnce(s, side) - paidOnce(bare, side))), `#${game} turn ${s.turnNumber} ${side}`).toBeLessThan(P(K.click));
        }
      }
    }
    expect(boards).toBeGreaterThan(50);
  }, 60_000);

  it('losing one breaker costs its cover and what the ice gets back past it', () => {
    const s = midGame(142);
    for (const side of ['runner', 'corp'] as const) {
      for (const c of s.runner.rig.programs.filter(p => breakerScript(p))) {
        const less = without(s, [c]);
        const [lost, cover] = asked(s, side, () => [breakerRelief(s, c), rezzedCover(s, s.runner.rig.programs) - rezzedCover(s, less.runner.rig.programs)]);
        expect(Math.abs(lost - (paidOnce(s, side) - paidOnce(less, side) - cover)), `${cardDef(c).title} ${side}`).toBeLessThan(0.1);
      }
    }
  });

  it('Slap Vandal ("Break 1 subroutine on host ice"): all its cover is for its rezzed host, so it adds the larger of that and what the host loses', () => {
    const SLAP = '34026';
    let hosts = 0;
    for (const game of [136, 137, 141, 142, 147]) {
      const mid = midGame(game), s = without(mid, mid.runner.rig.programs);
      for (const host of Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed))) {
        const { s: on, cards: [slap] } = withCards(s, SLAP);
        slap.hostedOnId = host.instanceId;
        for (const side of ['runner', 'corp'] as const) {
          const [cover, up] = asked(on, side, () => [coverageWorth(on, on.runner.rig.programs), rezzedCover(on, on.runner.rig.programs)]);
          expect(up, `#${game} on ${cardDef(host).title} ${side}`).toBeCloseTo(cover, 9);
          const terms = (b: GameState) => asked(b, side, () => coverageWorth(b, b.runner.rig.programs) - paidOnIce(b, side)) - iceSum(b, side);
          const adds = terms(on) - terms(s), worth = Math.max(cover, gain(on, side, slap));
          expect(Math.abs(adds - worth), `#${game} on ${cardDef(host).title} ${side}: adds ${adds}, worth ${worth}`).toBeLessThan(P(K.click));
          const lost = asked(on, side, () => coverageLost(on, slap) + breakerRelief(on, slap));
          expect(Math.abs(lost - worth), `#${game} on ${cardDef(host).title} ${side} lost`).toBeLessThan(P(K.click));
          if (gain(on, side, slap) > 0) hosts++;
        }
      }
    }
    expect(hosts).toBeGreaterThan(0);
  });

  it('with no ice rezzed nothing is taken back', () => {
    const s = structuredClone(midGame(142));
    for (const v of Object.values(s.corp.servers)) for (const i of v.ice) i.isRezzed = false;
    expect(asked(s, 'runner', () => rezzedCover(s, s.runner.rig.programs))).toBe(0);
    expect(asked(s, 'runner', () => paidOnIce(s, 'runner'))).toBe(0);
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
