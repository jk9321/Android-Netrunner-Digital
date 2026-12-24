/**
 * The Datastream bridge (src/datastream) against our own games shown as Datastream pages (tests/datastream/mirror.ts).
 * How often the AI makes the same move on both boards over whole games: scripts/datastream/match.ts.
 */
import { describe, expect, it } from 'vitest';
import { activePrompt, actingSide, createInitialGameState, executeAction, getLegalActions, type GameAction, type GameState, type SideCode } from '../src/core';
import { computerStops } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { CannotTranslate, nothingCarried, toBoard } from '../src/datastream/board';
import { Bridge } from '../src/datastream/bridge';
import { fallbackOption } from '../src/datastream/fallback';
import { optionFor } from '../src/datastream/moves';
import { type DsPage } from '../src/datastream/page';
import { differences } from './datastream/compare';
import { dsDeck, Mirror } from './datastream/mirror';
import { redealt } from './datastream/redealt';

const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
const decks = { corp: deck('std-reapality'), runner: deck('std-khusyum') };
const shown = (side: SideCode) => ({ own: dsDeck(decks[side]), opponent: dsDeck(decks[side === 'corp' ? 'runner' : 'corp']) });

/** A game of moves picked by a seeded draw, with each page `side` would get. */
function* pages(side: SideCode, seed: number, moves: number): Generator<{ state: GameState; page: DsPage; mirror: Mirror }> {
  let state = computerStops(createInitialGameState(deckGameSetup(seed, decks.corp, decks.runner)));
  const mirror = new Mirror(side);
  let r = seed;
  for (let i = 0; i < moves && !state.winner; i++) {
    mirror.see(state);
    const acting = actingSide(state)!;
    const page = acting === side ? mirror.page() : null;
    if (page) yield { state, page, mirror };
    const legal = getLegalActions(state, acting).filter(a => a.type !== 'JACK_OUT');
    r = (r * 48271) % 2147483647;
    state = executeAction(state, legal[r % legal.length]);
  }
}

/** Whether the page asks for the turn's next action. */
const onTurn = (page: DsPage) => page.view.prompt!.options.some(o => o.action);

const sides: SideCode[] = ['corp', 'runner'];

describe.each(sides)('the Datastream bridge as the %s', side => {
  it('is shown nothing the player may not see: hidden cards dealt again give the same page', () => {
    let n = 0;
    for (const { state, page } of pages(side, 5, 1)) {
      const again = new Mirror(side);
      again.see(redealt(state, side, 3));
      expect(again.page()).toEqual(page);
      n++;
    }
    for (const seed of [6, 7]) {
      for (const { state } of pages(side, seed, 120)) {
        const [a, b] = [new Mirror(side), new Mirror(side)];
        a.see(state);
        const page = a.page();
        // The card being accessed or looked at is one the player does see
        if (state.activeRun || activePrompt(state)) continue;
        b.see(redealt(state, side, seed));
        expect(b.page()).toEqual(page);
        n++;
      }
    }
    expect(n).toBeGreaterThan(10);
  });

  it('gives a board with everything the page shows, and offers the same moves on it', () => {
    let turns = 0;
    // What a single page can't tell: what was seen or done before it
    const past = /turnFlags|known|Known|installedTurn|scoredTurn|runnerKnows|remoteCounter|bareAssets|runsThisTurn|flipped/;
    for (const { state, page } of pages(side, 11, 400)) {
      if (!onTurn(page)) continue;
      const board = toBoard(page, shown(side), nothingCarried());
      expect(differences(state, board.state, side).filter(d => !past.test(d))).toEqual([]);
      const options = page.view.prompt!.options;
      const reached = new Set<string>();
      for (const a of getLegalActions(board.state, side)) {
        try {
          reached.add(optionFor(board.state, a, page.view.prompt!, board.ids).id);
        } catch (e) {
          // A once-per-turn ability already used is the one thing the page can't show
          if (!(e instanceof CannotTranslate) || a.type !== 'USE_ABILITY') throw e;
        }
      }
      // Passing here only puts the same choice off
      expect(options.filter(o => !reached.has(o.id) && o.verb !== 'pass').map(o => o.label)).toEqual([]);
      turns++;
    }
    expect(turns).toBeGreaterThan(20);
  });

  it('answers with an offered option, and reads the page rather than the game behind it', () => {
    const [first] = [...pages(side, 21, 60)].filter(p => onTurn(p.page));
    const answer = new Bridge(side, shown(side)).answer(first.page)!;
    expect(answer.fallback).toBeUndefined();
    expect(first.page.view.prompt!.options).toContainEqual(answer.option);
    const poor = structuredClone(first.page);
    poor.view[side].credits = 0;
    expect(toBoard(poor, shown(side), nothingCarried()).state[side].credits).toBe(0);
  }, 30_000);

  it('answers a question it does not know with one of the offered options, and says so', () => {
    const [{ page }] = [...pages(side, 21, 60)].filter(p => onTurn(p.page));
    const odd = structuredClone(page);
    odd.view.prompt = { id: 'x', kind: 'card_strange', options: [{ id: 'a', label: 'Do a thing nobody knows', category: 'choice' }, { id: 'b', label: 'Do nothing', category: 'choice' }] };
    const answer = new Bridge(side, shown(side)).answer(odd)!;
    expect(answer.fallback).toBeTruthy();
    expect(answer.option.id).toBe('b');
  });

  it('stops at a word it does not know instead of reading the nearest one', () => {
    const [{ page }] = [...pages(side, 21, 60)].filter(p => onTurn(p.page));
    const odd = structuredClone(page);
    odd.view.run = { server: 'hq', position: 0, ice_count: 0, phase: 'something new' };
    expect(() => toBoard(odd, shown(side), nothingCarried())).toThrow(CannotTranslate);
    const unknown = structuredClone(page);
    unknown.view.hand[0] = { ...unknown.view.hand[0], card_id: 'a_card_we_lack', title: 'A Card We Lack' };
    expect(() => toBoard(unknown, shown(side), nothingCarried())).toThrow(CannotTranslate);
  });
});

it('reads an access that names no card as the breached server\'s unseen card', () => {
  const [{ page }] = [...pages('runner', 21, 60)].filter(p => onTurn(p.page));
  const breach = structuredClone(page);
  breach.view.run = { server: 'hq', position: null, ice_count: 0, phase: 'success (breach)' };
  breach.view.prompt = { id: 'x', kind: 'access_choice', context: { server: 'hq' }, options: [{ id: 'random_hq', verb: 'random_hq', label: 'Access a random card from HQ (1 left)', category: 'choice' }] };
  const [asked] = toBoard(breach, shown('runner'), nothingCarried()).state.pendingPrompts;
  expect(asked).toMatchObject({ kind: 'access_order', options: [{ id: 'hq' }] });
});

describe('the safe answer', () => {
  const ask = (labels: string[], more = {}) => fallbackOption({ id: 'x', kind: 'card_strange', options: labels.map((label, i) => ({ id: `o${i}`, label, category: 'choice' as const })), ...more });
  it('takes the way out, then the site default, and always an offered option', () => {
    expect(ask(['Trash a card', 'No']).label).toBe('No');
    expect(ask(['Lose 1 click', 'Lose 2 credits'], { default: 'o1' }).id).toBe('o1');
    expect(['o0', 'o1']).toContain(ask(['Lose 1 click', 'Lose 2 credits']).id);
  });
});

/** The moves a page's option stands for are legal in the game behind it, so a bot's answer is never refused. */
it('the mirror offers only moves our game takes', () => {
  for (const { state, page, mirror } of pages('runner', 31, 120)) {
    const legal = getLegalActions(state, 'runner').map(a => JSON.stringify(a));
    for (const o of page.view.prompt!.options) {
      const behind: GameAction[] = mirror.behind.get(o.id) ?? [];
      if (onTurn(page)) expect((o.verb === 'pass' && behind.length === 0) || behind.some(a => legal.includes(JSON.stringify(a)))).toBe(true);
    }
  }
});
