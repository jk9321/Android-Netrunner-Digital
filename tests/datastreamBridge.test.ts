/**
 * The Datastream bridge (src/datastream) against our own games shown as Datastream pages (tests/datastream/mirror.ts).
 * How often the AI makes the same move on both boards over whole games: scripts/datastream/match.ts.
 */
import { describe, expect, it } from 'vitest';
import { activePrompt, actingSide, cardDef, createInitialGameState, executeAction, getLegalActions, type CardInstance, type GameAction, type GameState, type SideCode } from '../src/core';
import { TurnFlag } from '../src/core/engine/cardEffects';
import { cannotBreakKey, runFlagOf } from '../src/core/engine/flags';
import { computerStops } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { findCardByTitle } from '../src/data/deckImport';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { CannotTranslate, nothingCarried, toBoard } from '../src/datastream/board';
import { Bridge } from '../src/datastream/bridge';
import { fallbackOption } from '../src/datastream/fallback';
import { goesOn, optionFor, payFor } from '../src/datastream/moves';
import { type DsOption, type DsPage, type DsPrompt } from '../src/datastream/page';
import { differences } from './datastream/compare';
import { dsDeck } from '../src/datastream/cards';
import { Mirror } from './datastream/mirror';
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

it("takes a scored agenda's worth and turn from the page, also when it isn't the printed worth", () => {
  const [{ page }] = [...pages('runner', 21, 60)].filter(p => onTurn(p.page));
  const scored = structuredClone(page);
  const printed = findCardByTitle('Next Big Thing')!.agenda_points!;
  const agenda = (n: number, points: number, turn: number) => ({ oid: `scored.${n}`, faceup: true, title: 'Next Big Thing', points, scored_on: { how: 'scored' as const, turn, side: 'corp' as const } });
  scored.view.corp.score_area = [agenda(1, printed, 3), agenda(2, -1, 5)];
  scored.view.corp.agenda_points = printed - 1;
  scored.view.corp.rd_count -= 2;
  const { state, notes } = toBoard(scored, shown('runner'), nothingCarried());
  expect(state.corp.scoreArea.map(c => [c.asAgendaPoints, c.scoredTurn])).toEqual([[undefined, '3-corp'], [-1, '5-corp']]);
  expect(notes.filter(n => n.includes('score'))).toEqual([]);
});

describe('the safe answer', () => {
  const ask = (labels: string[], more = {}) => fallbackOption({ id: 'x', kind: 'card_strange', options: labels.map((label, i) => ({ id: `o${i}`, label, category: 'choice' as const })), ...more });
  it('takes the way out, then the site default, and always an offered option', () => {
    expect(ask(['Trash a card', 'No']).label).toBe('No');
    expect(ask(['Lose 1 click', 'Lose 2 credits'], { default: 'o1' }).id).toBe('o1');
    expect(['o0', 'o1']).toContain(ask(['Lose 1 click', 'Lose 2 credits']).id);
  });
});

it('makes room, when it has to and the AI has no answer, with the cheapest card', () => {
  const trash = (title: string): DsOption => ({ id: title, label: `Trash ${title}`, card_title: title, category: 'choice' });
  expect(fallbackOption({ id: 'x', kind: 'install_trash', options: ['Revolver', 'Fermenter', 'Propeller'].map(trash) }).id).toBe('Fermenter');
});

/** The moves a page's option stands for are legal in the game behind it, so a bot's answer is never refused. */
describe("two subroutines that offer the same answers (Event Horizon; in order, rules 6.5.9)", () => {
  const NO_DOCS = deck('std-no-docs-allowed');
  const known = { own: dsDeck(decks.runner), opponent: dsDeck(NO_DOCS) };
  const start = computerStops(createInitialGameState(deckGameSetup(3, NO_DOCS, decks.runner)));
  /** The Runner's pages as Event Horizon's subroutines ask, with or without a program to trash. */
  const asked = (program: boolean): DsPage[] => {
    const s = structuredClone(start);
    s.pendingPrompts = [];
    s.priority = null;
    s.activePlayer = 'runner';
    s.phase = 'runner_turn';
    s.runner.clicks = 4;
    s.runner.credits = 10;
    const take = (zones: CardInstance[][], fits: (c: CardInstance) => boolean) => {
      const zone = zones.find(z => z.some(fits))!;
      return zone.splice(zone.findIndex(fits), 1)[0];
    };
    s.corp.servers.hq.ice = [{ ...take([s.corp.hq, s.corp.rd], c => cardDef(c).title === 'Event Horizon'), isRezzed: true }];
    if (program) s.runner.rig.programs = [take([s.runner.grip, s.runner.stack], c => cardDef(c).type_code === 'program')];
    const mirror = new Mirror('runner');
    const out: DsPage[] = [];
    let state = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    for (let i = 0; i < 20 && state.activeRun && out.length < 2; i++) {
      mirror.see(state);
      const p = activePrompt(state);
      if (p?.kind === 'effect_choice' && 'source' in p && p.message.startsWith('Event Horizon')) out.push(structuredClone(mirror.page()!));
      const acting = actingSide(state)!;
      const legal = getLegalActions(state, acting);
      state = executeAction(state, p ? legal[0] : (legal.find(a => a.type === 'CONTINUE_RUN' || a.type === 'PASS') ?? legal[0]));
    }
    return out;
  };
  const question = (page: DsPage) => {
    const bridge = new Bridge('runner', known);
    const answer = bridge.answer(page)!;
    return answer.fallback ? answer : activePrompt(bridge.lastBoard!)?.message;
  };

  it('asks the AI about the one that is resolving', () => {
    const [first, second] = asked(true);
    expect(question(first)).toContain('trashes 1 program');
    expect(question(second)).toContain('end the run');
  });

  it('pays nothing for one that would do nothing, and does not ask the AI about the other', () => {
    // The site asks about the trash also without a program to trash
    const [only] = asked(false);
    expect(question(only)).toContain('end the run');
    only.view.run!.encounter!.subs![1].fired = false;
    const prompt = only.view.prompt!;
    prompt.default = prompt.options.find(o => !o.label.startsWith('Pay'))!.id;
    const answer = question(only);
    expect(answer).toMatchObject({ fallback: expect.any(String) });
    expect((answer as { option: DsOption }).option.label).not.toMatch(/^Pay/);
  });
});

it('knows from the log which breaker the Corp barred for the rest of the run (Hafrún)', () => {
  const NO_DOCS = deck('std-no-docs-allowed');
  const s = computerStops(createInitialGameState(deckGameSetup(3, NO_DOCS, decks.runner)));
  const program = [...s.runner.grip, ...s.runner.stack].find(c => cardDef(c).type_code === 'program')!;
  s.runner.grip = s.runner.grip.filter(c => c !== program);
  s.runner.stack = s.runner.stack.filter(c => c !== program);
  s.runner.rig.programs = [program];
  Object.assign(s, { pendingPrompts: [], priority: null, activePlayer: 'runner', phase: 'runner_turn' });
  s.runner.clicks = 4;
  const ice = s.corp.rd.findIndex(c => cardDef(c).type_code === 'ice');
  s.corp.servers.hq.ice = s.corp.rd.splice(ice, 1);
  const mirror = new Mirror('runner');
  mirror.see(s);
  mirror.see(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' }));
  const page = structuredClone(mirror.page()!);
  const barred = (log: DsPage['log']) => {
    const { state } = toBoard({ ...page, log }, { own: dsDeck(decks.runner), opponent: dsDeck(NO_DOCS) }, nothingCarried());
    return runFlagOf(state.activeRun, cannotBreakKey(state.runner.rig.programs[0].instanceId));
  };
  const line = { seq: page.log.length + 1, type: 'restriction', text: `${cardDef(program).title} cannot break subroutines for the rest of the run.` };
  expect(barred([...page.log, line])).toBe(1);
  // One of an earlier run is over
  expect(barred([{ ...line, seq: 0 }, ...page.log])).toBe(0);
});

it('the mirror offers only moves our game takes', () => {
  for (const { state, page, mirror } of pages('runner', 31, 120)) {
    const legal = getLegalActions(state, 'runner').map(a => JSON.stringify(a));
    for (const o of page.view.prompt!.options) {
      const behind: GameAction[] = mirror.behind.get(o.id) ?? [];
      if (onTurn(page)) expect((o.verb === 'pass' && behind.length === 0) || behind.some(a => legal.includes(JSON.stringify(a)))).toBe(true);
    }
  }
});

/** Questions with the words, kinds and verbs of the real site, against our engine's question for the same card. */
describe("a card's question", () => {
  const game = computerStops(createInitialGameState(deckGameSetup(3, decks.corp, decks.runner)));
  const TWINNING = '33010';
  const VALENTINA = '34095';
  const POWERS = '34130';
  const KESSLEROID = '35075';
  const REVOLVER = '33018';
  const says = (verb: string, id: string, label: string, more: Partial<DsOption> = {}): DsOption => ({ id, label, verb, category: 'choice', ...more });
  const asks = (kind: string, options: DsOption[], title?: string): DsPrompt => ({ id: 'x', kind, options, ...(title && { asked_by: { controller: 'runner', title } }) });
  const choosing = (cardCode: string, options: { id: string; label: string }[], message = ''): GameState => ({
    ...game,
    pendingPrompts: [{ id: 'p', kind: 'effect_choice', side: 'runner', message, options, source: { cardCode, instanceId: 'inst-1', step: 'any' } }],
  });
  const answer = (optionId: string): GameAction => ({ type: 'RESOLVE_PROMPT', player: 'runner', promptId: 'p', choice: { kind: 'effect_choice', optionId } });
  const twinning = choosing(TWINNING, [{ id: '2', label: 'Remove 2: access 2 more' }, { id: '1', label: 'Remove 1: access 1 more' }, { id: '0', label: "Don't" }]);

  it('answers a window by whether we use the card, and only the window of that card', () => {
    const window = asks('reaction_window', [says('trigger', 'trigger:0', 'The Twinning: remove power counters to access more cards (optional)'), says('pass', 'pass', 'Pass', { category: 'pass' })]);
    expect(optionFor(twinning, answer('2'), window, {}).id).toBe('trigger:0');
    expect(optionFor(twinning, answer('0'), window, {}).id).toBe('pass');
    const other = asks('reaction_window', [says('trigger', 'trigger:0', 'Tāo Salonga: swap 2 installed pieces of ice (optional)'), says('pass', 'pass', 'Pass', { category: 'pass' })]);
    expect(() => optionFor(twinning, answer('2'), other, {})).toThrow(CannotTranslate);
  });

  it('gives the amount it chose when the page asks for it next', () => {
    const amounts = asks('choice', [says('n', 'n:1', 'Remove 1 power counter: access 1 more card'), says('n', 'n:2', 'Remove 2 power counters: access 2 more cards')], 'The Twinning');
    expect(goesOn(twinning, answer('2'), amounts, {})?.id).toBe('n:2');
    expect(goesOn(twinning, answer('0'), amounts, {})).toBeUndefined();
  });

  it('finds its choice among effects that would do nothing, and no other question answered by it', () => {
    const state = choosing(VALENTINA, [{ id: 'credits', label: 'Gain 2 [credit]' }, { id: 'no', label: 'Neither' }]);
    const both = asks('choice', [says('choice', 'choice:0', 'Remove 1 tag'), says('choice', 'choice:1', 'Gain 2 credits')], 'Valentina Ferreira Carvalho');
    expect(goesOn(state, answer('credits'), both, {})?.id).toBe('choice:1');
    const another = asks('choice', [says('choice', 'choice:0', 'Trash 1 card from your grip'), says('choice', 'choice:1', 'Suffer 1 net damage')], 'Valentina Ferreira Carvalho');
    expect(goesOn(state, answer('credits'), another, {})).toBeUndefined();
  });

  it('says yes for whichever card it picks, and no for none', () => {
    const [first] = game.corp.hq;
    const state: GameState = { ...game, pendingPrompts: [{ id: 'p', kind: 'effect_cards', side: 'corp', message: '', candidateIds: [first.instanceId], min: 0, max: 1, source: { cardCode: POWERS, instanceId: 'inst-1', step: 'pick' } }] };
    const window = asks('reaction_window', [says('trigger', 'trigger:0', 'The Powers That Be: install 1 card from HQ or Archives, ignoring all costs (optional)'), says('pass', 'pass', 'Pass', { category: 'pass' })]);
    const picks = (cardInstanceIds: string[]): GameAction => ({ type: 'RESOLVE_PROMPT', player: 'corp', promptId: 'p', choice: { kind: 'effect_cards', cardInstanceIds } });
    expect(optionFor(state, picks([first.instanceId]), window, {}).id).toBe('trigger:0');
    expect(optionFor(state, picks([]), window, {}).id).toBe('pass');
  });

  it('breaks with the paid ability, not by trashing the breaker, and with the cheaper of two', () => {
    const card = (instanceId: string, cardCode: string) => ({ ...game.corp.hq[0], instanceId, cardCode });
    const [ice, breaker] = [{ ...card('ice', KESSLEROID), isRezzed: true }, card('breaker', REVOLVER)];
    const state: GameState = structuredClone(game);
    state.corp.servers.hq.ice = [ice];
    state.runner.rig.programs = [breaker];
    state.activeRun = { ...({} as NonNullable<GameState['activeRun']>), server: 'hq', phase: 'encounter_ice', icePosition: 0, encounter: { iceId: 'ice', boosts: {}, resolvingIndex: null, broken: [false, false], iceStrengthModifier: 0, brokenBy: {} } };
    const breaks = (id: string, label: string): DsOption => ({ id, label, verb: 'break', category: 'ability', card_oid: 'o1' });
    const encounter = asks('paid_ability_window', [breaks('trash', 'Revolver: trash it to break End the run'), breaks('two', 'Revolver: 2c to break End the run'), breaks('one', 'Revolver: 1c to break End the run')]);
    expect(optionFor(state, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: 'breaker', subroutineIndices: [0] }, encounter, { o1: 'breaker' }).id).toBe('one');
  });

  it('pays with credits on cards before the credit pool', () => {
    const prompt = { ...asks('pay_source', [says('pool', 'a', '3 from your credit pool'), says('pay', 'b', '2 from Cezve, 1 from your credit pool')]), context: { amount: 3 } };
    expect(payFor(prompt).id).toBe('b');
  });
});

it("takes this turn's steals from the page's log, not from a run our engine played out with other cards", () => {
  const [{ page }] = [...pages('runner', 21, 60)].filter(p => onTurn(p.page));
  const carried = nothingCarried();
  const { state, ids } = toBoard(page, shown('runner'), carried);
  const shadow = { ...state, turnFlags: { ...state.turnFlags, [TurnFlag.agendasStolen]: 1 } };
  const again = toBoard(page, shown('runner'), { ...carried, ids, shadow }).state;
  expect(again.turnFlags[TurnFlag.agendasStolen] ?? 0).toBe(0);
});
