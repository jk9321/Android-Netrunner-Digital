import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SimpleCorpAI, didSomething } from '../src/ai/simpleCorp';
import { settled } from '../src/ai/promptOutcome';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, setIdentity } from './helpers';

const SPIN_DOCTOR = '30053'; // "Remove this asset from the game: Shuffle up to 2 cards from Archives into R&D."
const PALISADE = '30072'; // does nothing with counters
const OFFWORLD = '30067'; // an agenda

/** A Corp turn on an empty table: no ice, nothing in HQ, `archived` facedown in Archives. */
function table(archived: string = PALISADE): GameState {
  const s = newGame();
  for (const v of Object.values(s.corp.servers)) v.ice = [];
  s.corp.hq = [];
  s.turnNumber = 5;
  s.corp.credits = 12;
  s.corp.archives.faceUp = [];
  s.corp.archives.faceDown = [createCardInstance(s, archived)];
  return s;
}
function turn(start: GameState): GameAction[] {
  const ai = new SimpleCorpAI({ search: false });
  const actions: GameAction[] = [];
  for (let s = structuredClone(start); s.activePlayer === 'corp' && actions.length < 20; s = executeAction(s, actions[actions.length - 1])) actions.push(ai.chooseAction(s));
  return actions;
}
const use = (id: string) => expect.objectContaining({ type: 'USE_ABILITY', cardInstanceId: id });

describe('SimpleCorpAI: Spin Doctor', () => {
  it('is kept while Archives holds no agenda', () => {
    const s = table();
    const spin = installCorpForTest(s, SPIN_DOCTOR, 'remote-9', true);
    expect(getLegalActions(s, 'corp')).toContainEqual(use(spin));
    expect(turn(s)).not.toContainEqual(use(spin));
  });

  it('is used to shuffle an agenda out of Archives', () => {
    const s = table(OFFWORLD);
    const spin = installCorpForTest(s, SPIN_DOCTOR, 'remote-9', true);
    expect(turn(s)).toContainEqual(use(spin));
  });
});

/** Whether the first use of the card `setUp` puts in play counts as doing something, its prompts answered. */
function counts(setUp: (s: GameState) => string): boolean {
  const s = table();
  const id = setUp(s);
  const a = getLegalActions(s, 'corp').find(x => x.type === 'USE_ABILITY' && x.cardInstanceId === id);
  if (a?.type !== 'USE_ABILITY') throw new Error('not usable');
  return didSomething(s, settled(s, a, 'test')!, a);
}
function scored(s: GameState, code: string): string {
  const c = createCardInstance(s, code);
  c.tokens = { agenda: 1 };
  s.corp.scoreArea.push(c);
  return c.instanceId;
}

describe('SimpleCorpAI: an ability counts unless it is known to be worth nothing', () => {
  const useful: [string, (s: GameState) => string][] = [
    [
      'Earth Station flips itself',
      s => {
        setIdentity(s, 'corp', '26120');
        return s.corp.identity.instanceId;
      },
    ],
    [
      "Oracle Thinktank leaves the Runner's score area",
      s => {
        const c = createCardInstance(s, '34049');
        s.runner.scoreArea.push(c);
        s.runner.tags = 1;
        return c.instanceId;
      },
    ],
    [
      'Vladisibirsk City Grid moves its counters onto an agenda',
      s => {
        const grid = installCorpForTest(s, '33056', 'remote-9', true);
        s.corp.servers['remote-9'].root[0].advancementCounters = 2;
        installCorpForTest(s, OFFWORLD, 'remote-9');
        return grid;
      },
    ],
    [
      'Mavirus purges virus counters',
      s => {
        installProgramForTest(s, '30006');
        s.runner.rig.programs[0].tokens = { virus: 3 };
        return installCorpForTest(s, '33047', 'remote-9', true);
      },
    ],
    ['Bass CH1R180G4 gains a click', s => installCorpForTest(s, '26098', 'remote-9', true)],
    [
      'Lotus Haze moves an upgrade',
      s => {
        installIceForTest(s, PALISADE, 'remote-8');
        installCorpForTest(s, '33047', 'remote-9', true);
        return scored(s, '36037');
      },
    ],
    [
      'ezaM swaps two ice',
      s => {
        installIceForTest(s, PALISADE, 'rd');
        return installIceForTest(s, '36039', 'hq');
      },
    ],
  ];
  it.each(useful)('%s', (_, setUp) => expect(counts(setUp)).toBe(true));

  const idle: [string, (s: GameState) => string][] = [
    ['Spin Doctor shuffles back no agenda', s => installCorpForTest(s, SPIN_DOCTOR, 'remote-9', true)],
    ['Moon Pool takes no agenda out of Archives', s => installCorpForTest(s, '33042', 'remote-9', true)],
    [
      'The Holo Man places counters on ice that does nothing with them',
      s => {
        installIceForTest(s, PALISADE, 'remote-9');
        return installCorpForTest(s, '34120', 'remote-9', true);
      },
    ],
    [
      'Remastered Edition places a counter on such ice',
      s => {
        installIceForTest(s, PALISADE, 'hq');
        return scored(s, '26047');
      },
    ],
  ];
  it.each(idle)('not: %s', (_, setUp) => expect(counts(setUp)).toBe(false));
});
