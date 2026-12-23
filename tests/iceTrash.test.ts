import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { creditNeeds, creditsAhead, iceTrashOn } from '../src/ai/iceCosts';
import { loweringFlag } from '../src/ai/iceTrash';
import { iceWorth } from '../src/ai/iceValues';
import { runOutcome } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { runPrices, runRestWorth } from '../src/ai/runs';
import { BLOCK, total } from '../src/ai/subroutineCosts';
import { smallestMixes } from '../src/ai/walk/trashMix';
import { stealWinWorth } from '../src/ai/valueModel';
import { type GameState, cardDef, createCardInstance, executeAction, getCardScript, getLegalActions, iceStrength } from '../src/core';
import { actingSide } from '../src/core/engine/priority';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

// Arruaceiras Crew: "Once per turn, take 1 tag: the ice you are encountering gets -2 strength for the remainder of this
// encounter" and "[trash], 2[credit]: trash the ice you are encountering if its strength is 0 or less"; Devil Charm:
// "Whenever you encounter a piece of ice, you may remove this hardware from the game. If you do, that ice gets -6
// strength for the remainder of this run". Rules (Comprehensive Rules v26.03): 6.9.3a (Charm, as the encounter begins),
// 6.9.3b (the paid abilities), 8.5.10 and 6.2.7c (the ice gone, the Runner passes its position), 1.16.1 (a cost is paid
// in full), 1.2.2 (Kessleroid: "The Runner cannot trash this ice").

const CREW = '34073', CHARM = '26068', LEECH = '30008', BUZZSAW = '30005';
const TATU = '34044', ABLATIVE = '34034', SLEIPNIR = '36030', TREE_LINE = '34059', FLYSWATTER = '35079', SCATTER = '35042', KESSLEROID = '35075', AGENDA = '30067';

const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/iceTrash/${name}.json`, import.meta.url), 'utf8'));
/** A recorded board without its Audrey v2: the ice she can break once refilled is worth little (iceValues.ts), and these tests need ice that is worth a lot. */
const withoutAudrey = (name: string): GameState => {
  const s = fixture(name);
  s.runner.rig.programs = s.runner.rig.programs.filter(c => cardDef(c).title !== 'Audrey v2');
  return s;
};
const read = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);

interface Rig {
  crews?: number;
  charms?: number;
  leech?: number;
  credits?: number;
  breakers?: string[];
}
/** The Runner's turn, a known agenda in remote1 behind `ice` (inward first), all rezzed, and only these cards in the rig. */
function board(ice: string[], { crews = 1, charms = 0, leech = 0, credits = 8, breakers = [] }: Rig = {}): GameState {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.credits = credits;
  for (const sv of ['hq', 'rd', 'archives']) s.corp.servers[sv].ice = [];
  const add = (code: string, to: 'hardware' | 'resources') => {
    const c = createCardInstance(s, code);
    c.isRezzed = true;
    s.runner.rig[to].push(c);
  };
  for (let i = 0; i < crews; i++) add(CREW, 'resources');
  for (let i = 0; i < charms; i++) add(CHARM, 'hardware');
  if (leech) {
    installProgramForTest(s, LEECH);
    s.runner.rig.programs[0].tokens = { virus: leech };
  }
  for (const b of breakers) installProgramForTest(s, b);
  for (const code of ice) installIceForTest(s, code, 'remote1');
  installCorpForTest(s, AGENDA, 'remote1');
  s.corp.servers.remote1.root[0].runnerKnows = true;
  startRunnerTurn(s);
  s.runner.credits = credits;
  return s;
}
/** The board with every Crew's -2 used this turn. */
const lowered = (s: GameState): GameState => ({ ...s, turnFlags: { ...s.turnFlags, ...Object.fromEntries(s.runner.rig.resources.map(c => [loweringFlag(c), 1])) } });
const line = (s: GameState, server = 'remote1') => read(s, () => runLine(s, server));
const trashes = (s: GameState, server = 'remote1') =>
  line(s, server).line.flatMap(x => (x.kind === 'trashIce' ? [{ ice: x.ice, tags: x.lowers.length, counters: x.counters }] : []));
const charmed = (s: GameState) => line(s).line.some(x => x.kind === 'charm');

const initiate = (s: GameState, server: string): GameState => executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'INITIATE_RUN' && a.targetServerId === server)!);
/** The run on `server`, played by both agents from its start (or from a state already in it). */
function playRun(s: GameState, server: string): GameState {
  const runner = createAgent('runner');
  const corp = createAgent('corp');
  if (!s.activeRun) s = initiate(s, server);
  for (let i = 0; i < 150 && s.activeRun && !s.winner; i++) {
    const side = actingSide(s);
    if (!side) break;
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(s)!);
  }
  return s;
}
const iceOf = (s: GameState, server = 'remote1') => s.corp.servers[server]?.ice.map(c => c.instanceId) ?? [];

describe('the ice trashers\' facts', () => {
  it('a card with its own lowering for a tag has one once-a-turn ability, whose turn flag the readers use', () => {
    const own = Object.entries(CARDS).filter(([, e]) => e.runFacts?.lowerForTrash?.pay === 'tag').map(([code]) => code);
    expect(own).toEqual([CREW]);
    expect(getCardScript(CREW)?.abilities?.filter(a => a.oncePerTurn)).toHaveLength(1);
  });

  it('every smallest mix: own lowerings, then counters, then Devil Charm only where it is needed', () => {
    expect(smallestMixes(0, 2, 1, 3, 0)).toEqual([{ lowers: 0, counters: 0 }]);
    expect(smallestMixes(3, 2, 2, 3, 0)).toEqual([{ lowers: 0, counters: 3 }, { lowers: 1, counters: 1 }, { lowers: 2, counters: 0 }]);
    expect(smallestMixes(3, 2, 1, 0, 0)).toEqual([]);
    expect(smallestMixes(7, 2, 1, 1, 6)).toEqual([{ lowers: 0, counters: 1 }, { lowers: 1, counters: 0 }]);
    expect(smallestMixes(2, 2, 1, 0, 6)).toEqual([{ lowers: 0, counters: 0 }]);
  });
});

describe('the Runner\'s walk trashes the ice it encounters', () => {
  it.each([
    ['tree-line-two-crews', 'remote-1', 2],
    ['two-ice-afshar', 'remote-1', 1],
    ['scatter-field', 'remote-10', 0],
  ])('%s: the run is offered, played as planned, and steals', (name, server, tags) => {
    const s = fixture(name);
    const [t, ...rest] = trashes(s, server);
    expect(rest).toEqual([]);
    expect(t.tags).toBe(tags);
    expect(line(s, server).end?.kind).toBe('breach');
    const end = playRun(s, server);
    expect(iceOf(end, server)).not.toContain(t.ice);
    expect(end.runner.tags).toBe(s.runner.tags + tags);
    expect(end.runner.score).toBeGreaterThan(s.runner.score);
  });

  it('strength 0 takes no tag', () => {
    expect(trashes(board([FLYSWATTER]))).toMatchObject([{ tags: 0, counters: 0 }]);
  });

  it('Scatter Field left alone gets its +4: with the ice outward of it trashed no Crew reaches it; outward itself it goes at 0', () => {
    for (const crews of [1, 2]) {
      const s = board([SCATTER, ABLATIVE], { crews });
      expect(line(s).end?.kind, `${crews}`).not.toBe('breach');
      read(s, () => expect(iceTrashOn(s, s.corp.servers.remote1.ice, () => 1).size, `${crews}`).toBe(1));
    }
    const s = board([ABLATIVE, SCATTER], { crews: 2 });
    expect(trashes(s).map(t => t.tags).sort()).toEqual([0, 1]);
    expect(line(s).end?.kind).toBe('breach');
    read(s, () => expect(iceTrashOn(s, s.corp.servers.remote1.ice, () => 1).size).toBe(2));
  });

  it('Leech\'s counters pay where the -2 is used, and Devil Charm is kept where the -2 is enough', () => {
    const s = lowered(board([ABLATIVE], { leech: 1 }));
    expect(trashes(s)).toMatchObject([{ tags: 0, counters: 1 }]);
    expect(charmed(board([TATU], { charms: 1 }))).toBe(false);
    const high = board([TREE_LINE], { charms: 1 });
    expect(charmed(high)).toBe(true);
    expect(trashes(high)).toMatchObject([{ tags: 0, counters: 0 }]);
  });

  it('Leech\'s counters are spent once, by the trash and a breaker on one run', () => {
    // Palisade on a remote is strength 4 (Cleaver 3): each ice wants the one counter
    const s = lowered(board([ABLATIVE], { leech: 1 }));
    const after = read(s, () => runOutcome(s, 'remote1')!.after);
    expect(after.runner.rig.programs[0].tokens.virus ?? 0).toBe(0);
    // Ablative Barrier's trash alone, or Sleipnir's break alone (Buzzsaw 3 to its 4), can use it; both can't (3 credits: 2 for the trash, 1 to break)
    const two = (leech: number) => lowered(board([SLEIPNIR, ABLATIVE], { leech, credits: 3, breakers: [BUZZSAW] }));
    expect(line(two(2)).end?.kind).toBe('breach');
    expect(line(two(1)).end?.kind).not.toBe('breach');
  });

  it.each([
    ['Kessleroid can\'t be trashed', [KESSLEROID], { charms: 1 }],
    ['1 credit is not the price of 2', [FLYSWATTER], { credits: 1 }],
    ['strength 4, one -2 and no Devil Charm', [TREE_LINE], {}],
    ['two low ice and one Crew', [TATU, ABLATIVE], {}],
  ])('shut: %s', (_, ice, rig) => {
    expect(line(board(ice, rig)).end?.kind).not.toBe('breach');
  });

  it('a -2 already used this turn is not offered again', () => {
    const s = board([TATU]);
    expect(line(s).end?.kind).toBe('breach');
    expect(line(lowered(s)).end?.kind).not.toBe('breach');
  });

  it('two low ice and two Crews: open, both trashed in the real run', () => {
    const s = board([TATU, ABLATIVE], { crews: 2 });
    expect(trashes(s)).toHaveLength(2);
    const end = playRun(s, 'remote1');
    expect(end.runner.score).toBeGreaterThan(0);
    expect(end.runner.rig.resources).toEqual([]);
  });

  it('an encounter the AI met without a plan: the -2, then the trash, one tag', () => {
    const end = playRun(initiate(board([TATU]), 'remote1'), 'remote1');
    expect(iceOf(end)).toEqual([]);
    expect(end.runner.tags).toBe(1);
  });
});

describe('the board after the run', () => {
  it('lacks the ice, the Crew and Devil Charm, keeps the -2 spent, and counts the ice\'s worth once', () => {
    const s = board([TREE_LINE], { charms: 1 });
    const ice = s.corp.servers.remote1.ice[0];
    read(s, () => {
      const a = runLine(s, 'remote1');
      expect(a.parts!.corpLoss).toBeCloseTo(iceWorth(s, ice, 'runner'), 9);
      const { after } = runOutcome(s, 'remote1')!;
      expect(iceOf(after)).toEqual([]);
      expect(after.corp.archives.faceUp.map(c => c.instanceId)).toContain(ice.instanceId);
      expect(after.runner.rig.resources).toEqual([]);
      expect(after.runner.rig.hardware).toEqual([]);
    });
    const two = board([TREE_LINE], { crews: 2 });
    const { after } = read(two, () => runOutcome(two, 'remote1')!);
    expect(after.runner.rig.resources).toHaveLength(1);
    expect(after.turnFlags[loweringFlag(after.runner.rig.resources[0])]).toBeTruthy();
  });
});

describe('the credit readers count a Crew for one ice', () => {
  const ices = (s: GameState) => s.corp.servers.remote1.ice;
  const inRun = (s: GameState): GameState => {
    s = initiate(s, 'remote1');
    for (let i = 0; i < 20 && s.activeRun?.phase === 'initiation'; i++) s = executeAction(s, createAgent(actingSide(s)!).chooseAction(s)!);
    return s;
  };

  it('creditNeeds and runPrices: one Crew leaves one of two low ice shut, two Crews neither', () => {
    for (const [crews, shut] of [[1, 1], [2, 0]]) {
      const s = board([TATU, ABLATIVE], { crews });
      read(s, () => {
        const { needs, trashed } = creditNeeds(s, ices(s));
        expect(trashed.size).toBe(crews);
        expect([...needs.values()].filter(n => n >= BLOCK)).toHaveLength(shut);
        expect([...needs.values()].filter(n => n === 2)).toHaveLength(crews);
        const prices = runPrices(s, ices(s))!;
        expect([...prices.values()].filter(p => p.trash)).toHaveLength(crews);
        expect([...prices.values()].filter(p => total(p) >= BLOCK)).toHaveLength(shut);
      });
    }
  });

  it('creditsAhead and runRestWorth: the rest of a run past two low ice is worth something only with two Crews', () => {
    const [one, two] = [1, 2].map(crews => {
      const s = board([FLYSWATTER, FLYSWATTER], { crews });
      s.runner.score = 5; // the steal wins, so it is worth more than two Crews
      return inRun(s);
    });
    const ahead = (s: GameState) => read(s, () => creditsAhead({ ...s, activeRun: { ...s.activeRun!, icePosition: 2 } }));
    expect(ahead(one)).toBeGreaterThanOrEqual(BLOCK);
    expect(ahead(two)).toBe(4);
    expect(read(one, () => runRestWorth(one))).toBe(0);
    expect(read(two, () => runRestWorth(two))).toBeGreaterThan(0);
  });

  it('the ice met now and the ice ahead share one Crew', () => {
    const s = inRun(board([TATU, ABLATIVE]));
    const now = { ice: ices(s)[1], need: BLOCK };
    expect(read(s, () => creditsAhead(s, now))).toBeGreaterThanOrEqual(BLOCK);
  });

  it('a bypassed ice takes no Crew, a saving of nothing no trash, and Devil Charm not once the encounter has begun', () => {
    const s = board([TREE_LINE], { charms: 1 });
    read(s, () => {
      const ice = ices(s)[0];
      expect(iceTrashOn(s, ices(s), () => 0).size).toBe(0);
      expect(iceTrashOn(s, ices(s), () => 1).size).toBe(1);
      expect(iceTrashOn(s, ices(s), () => 1, ice).size).toBe(0);
      expect(runPrices(s, ices(s), new Set([ice.instanceId]))!.get(ice.instanceId)!.trash).toBeUndefined();
    });
  });

  it('an ice\'s own worth is the same with and without a Crew', () => {
    for (const code of [TATU, ABLATIVE, TREE_LINE, FLYSWATTER]) {
      const s = board([code], { crews: 1 });
      const without = structuredClone(s);
      without.runner.rig.resources = [];
      const worth = (b: GameState) => read(b, () => iceWorth(b, ices(b)[0], 'runner'));
      expect(worth(s), code).toBeCloseTo(worth(without), 9);
    }
  });

  it('Devil Charm and Crew take the ice, and LEO Construction still ends the run on a bioroid the Runner knows in the root (6.9.4e)', () => {
    // remote-1 of a recorded board: Sleipnir over a rezzed Drafter, Mercia B4LL4RD known and unrezzed in the root, no click for a second run
    const s = withoutAudrey('leo-known-mercia');
    s.runner.clicks = 1;
    const { ice, root } = s.corp.servers['remote-1'];
    const run = read(s, () => runLine(s, 'remote-1', {}));
    expect(run.line.filter(l => l.kind === 'charm' || l.kind === 'trashIce').map(l => 'ice' in l && l.ice)).toEqual([ice[1].instanceId, ice[1].instanceId]);
    expect(run.line.at(-1)).toMatchObject({ kind: 'corp', what: 'stop', choice: root[0].instanceId });
    expect(run.reaches).toBe(false);
  });

  it('at match point a trashed ice is no reason to pass up the winning steal behind it (10.3.1c)', () => {
    // A recorded board set to 6 points and one click, a known agenda in remote-1; the ice Crew can take there is priced above the game
    const s = withoutAudrey('match-point-crew');
    const run = read(s, () => runLine(s, 'remote-1', {}));
    expect(run.reaches).toBe(true);
    expect(run.parts?.win).toBe(1);
    expect(createAgent('runner').chooseAction(structuredClone(s))).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'remote-1' });
  });

  it('at match point a chance to win behind a trashed ice is worth more than the trash alone', () => {
    // The same board at two clicks with the priced-high ice before R&D, whose top card may be the winning agenda
    const s = withoutAudrey('match-point-crew');
    s.runner.clicks = 2;
    const ice = Object.values(s.corp.servers).filter(x => x.isRemote).flatMap(x => x.ice).filter(i => i.isRezzed).sort((a, b) => iceStrength(s, a) - iceStrength(s, b))[0];
    for (const server of Object.values(s.corp.servers)) server.ice = server.ice.filter(i => i !== ice);
    s.corp.servers.rd.ice = [ice];
    read(s, () => {
      const run = runLine(s, 'rd', {});
      const parts = run.parts!;
      const game = stealWinWorth(s, 'runner');
      expect(parts.win).toBeGreaterThan(0);
      expect(parts.win).toBeLessThan(1);
      expect(parts.corpLoss).toBeGreaterThan(game);
      // On the board after the run both lines lack the ice, so the worths compare: this is the trash with no breach
      const trashOnly = -parts.clicks - parts.labels - parts.outside + game - parts.corpLoss;
      expect(runOutcome(s, 'rd', {})!.worth).toBeGreaterThan(trashOnly);
    });
  });

  it('each -2 is a tag on the line end and on the after-board', () => {
    const s = board([TREE_LINE], { crews: 2 });
    read(s, () => {
      expect(line(s).end!.tags).toBe(s.runner.tags + 2);
      expect(runOutcome(s, 'remote1')!.after.runner.tags).toBe(s.runner.tags + 2);
    });
  });

  it('a program hosted on the ice Crew trashes goes with it (1.13.13)', () => {
    const s = board([TATU], { breakers: ['30003'] });
    const p = s.runner.rig.programs[0];
    const ice = s.corp.servers.remote1.ice[0];
    p.hostedOnId = ice.instanceId;
    ice.hostedCardIds = [p.instanceId];
    expect(trashes(s)).toHaveLength(1);
    read(s, () => expect(runOutcome(s, 'remote1')!.after.runner.rig.programs).toEqual([]));
    expect(playRun(s, 'remote1').runner.rig.programs).toEqual([]);
  });
});
