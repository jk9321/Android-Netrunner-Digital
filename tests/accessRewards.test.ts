/**
 * What trashing an accessed Corp card gives the Runner (accessPrices.ts trashGain, the one owner; facts RunFacts.trashReward).
 * Rules (Comprehensive Rules v26.03): 7.1.5 (pay the trash cost of an accessed card to trash it), 9.3.2b ("the first time"
 * is a trigger condition: a first-each-turn reward is met once a turn), 5.7.2a and 4.3.6 (a card drawn past the hand
 * limit is discarded at the end of the turn: effectDrawWorth).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameAction, GameState, createCardInstance, findCardAnywhere } from '../src/core';
import { accessTrash, rootCardAccess, type BreachPurse } from '../src/ai/accessPrices';
import { serverValue } from '../src/ai/breachWorth';
import { corpCardValue } from '../src/ai/evaluate';
import { creditCost } from '../src/ai/subroutineCosts';
import { installCorpForTest, installProgramForTest, newGame, setIdentity, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const LOUP = '30001'; // René "Loup" Arcemont: the first time each turn he trashes a card he is accessing, 1 credit and 1 card
const AUDREY = '34004'; // Audrey v2: whenever the Runner trashes a card they are accessing, 1 virus counter on it
const DEMOLISHER = '26002'; // Demolisher: trash costs 1 less; the first time each turn the Runner trashes a Corp card, 1 credit
const STARTER_ID = '30076'; // a System Gateway Runner identity with no trash reward
const SPIN_DOCTOR = '30053'; // asset, trash 2
const CLEARINGHOUSE = '30061'; // asset, trash 3
const URTICA = '30045'; // asset, trash 2

/** A Runner turn with `id` as the identity, no rig and the given credits. */
function bare(credits: number, id = LOUP): GameState {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  setIdentity(s, 'runner', id);
  return s;
}
const purse = (pool: number, clicks: number): BreachPurse => ({ pool, runOnly: 0, fund: 0, clicks, keptRates: [] });
/** The board with an access trash already made this turn (triggers.ts counts them, as the engine does). */
const afterTrash = (s: GameState): GameState => {
  const t = structuredClone(s);
  t.turnFlags[`first:${LOUP}`] = 1;
  return t;
};
const trashAt = (s: GameState, id: string, at = purse(10, 2), grip = s.runner.grip.length, tolled?: ReadonlySet<string>) =>
  inDecision(s, 'runner', () => accessTrash(s, findCardAnywhere(s, id)!, at, grip, tolled))!;

describe('Loup: the turn\'s first access trash pays 1 credit and 1 card', () => {
  const s = bare(10);
  const id = installCorpForTest(s, SPIN_DOCTOR, 'remote-1', true);

  it('a rezzed Spin Doctor is worth trashing while the reward is live, not once it is spent', () => {
    const live = trashAt(s, id);
    expect(live.net).toBeGreaterThan(0.3);
    expect(live.used).toEqual([LOUP]);
    expect(trashAt(afterTrash(s), id).net).toBe(0);
  });

  it('the credit joins the purse the trash leaves, once: 10 less 2 plus 1', () => {
    expect(trashAt(s, id).after.pool).toBe(9);
    expect(trashAt(afterTrash(s), id).after.pool).toBe(8);
  });

  it('a second trash in the same breach (the reward used by the first) does not get it again', () => {
    const second = trashAt(s, id, purse(10, 2), s.runner.grip.length, new Set([LOUP]));
    expect(second.net).toBe(0);
    expect(second.used).toEqual([]);
  });

  it('the card drawn: at a full grip on the last click it is discarded, with 2 clicks left it is kept', () => {
    expect(s.runner.handSizeLimit).toBe(5);
    expect(trashAt(s, id, purse(10, 0), 5).net).toBe(0);
    expect(trashAt(s, id, purse(10, 2), 5).net).toBeCloseTo(trashAt(s, id).net, 9);
  });

  it.each([1, 2, 3])('%i rezzed Spin Doctors in one root read one reward, with a purse and without', n => {
    const b = bare(10);
    for (let i = 0; i < n; i++) installCorpForTest(b, SPIN_DOCTOR, 'remote-1', true);
    const once = trashAt(s, id).net;
    const noPurse = (x: GameState) => inDecision(x, 'runner', () => serverValue(x, 'remote-1'));
    const withPurse = (x: GameState) => inDecision(x, 'runner', () => serverValue(x, 'remote-1', 0, undefined, { purse: purse(10, 2) }));
    expect(noPurse(structuredClone(b)) - noPurse(afterTrash(b))).toBeCloseTo(once, 9);
    expect(withPurse(structuredClone(b)) - withPurse(afterTrash(b))).toBeCloseTo(once, 9);
  });

  it('Pinhole Threading\'s root access (rootCardAccess, no purse) reads the reward', () => {
    const card = findCardAnywhere(s, id)!;
    expect(inDecision(s, 'runner', () => rootCardAccess(structuredClone(s), 'remote-1', card, 'archives'))).toBeCloseTo(trashAt(s, id).net, 9);
    expect(inDecision(s, 'runner', () => rootCardAccess(afterTrash(s), 'remote-1', card, 'archives'))).toBe(0);
  });
});

describe('1171 T1 (R&D Urtica Cipher for 2 of 3 credits, Loup, 1 click left)', () => {
  const fixture = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/rd2g/trash-1171-t1-urtica-rd.json', import.meta.url), 'utf8'));
  const answer = (s: GameState) => (createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>).choice;
  it('is trashed while the reward is live and kept once it is spent', () => {
    expect(answer(fixture())).toEqual({ kind: 'access_trash', trash: true });
    expect(answer(afterTrash(fixture()))).toEqual({ kind: 'access_trash', trash: false });
  });
});

describe('Audrey v2: every access trash places a virus counter', () => {
  const board = (code: string, audrey: boolean) => {
    const s = afterTrash(bare(10, STARTER_ID));
    if (audrey) installProgramForTest(s, AUDREY);
    return { s, id: installCorpForTest(s, code, 'remote-1', true) };
  };
  it('adds its counter\'s worth to a trash after the turn\'s first', () => {
    // Against the card's worth and the 2 credits on the same board: Audrey in the rig also lowers the deck average (a
    // breaker still in the deck adds less coverage), which the card's worth reads, so a board without her prices it otherwise
    const on = board(URTICA, true);
    const plain = inDecision(on.s, 'runner', () => corpCardValue(findCardAnywhere(on.s, on.id)!, on.s, 'runner', true) - creditCost(on.s, 2));
    expect(trashAt(on.s, on.id).net - plain).toBeCloseTo(10, 9);
    expect(trashAt(on.s, on.id).used).toEqual([AUDREY]);
  });
  it('turns a Clearinghouse trash from a pass into a take', () => {
    // 9 credits: at 10 the trash is worth a hair more than its cost without her
    const at = purse(9, 2);
    const [off, on] = [board(CLEARINGHOUSE, false), board(CLEARINGHOUSE, true)];
    for (const { s } of [off, on]) s.runner.credits = 9;
    expect(trashAt(off.s, off.id, at).net).toBe(0);
    const plain = inDecision(on.s, 'runner', () => corpCardValue(findCardAnywhere(on.s, on.id)!, on.s, 'runner', true) - creditCost(on.s, 3));
    expect(plain).toBeLessThan(0); // still a pass without the counter
    expect(trashAt(on.s, on.id, at).net).toBeGreaterThan(0.5);
  });
});

describe('Demolisher: the turn\'s first trash of a Corp card pays 1 credit', () => {
  const board = () => {
    const s = bare(10, STARTER_ID);
    s.runner.rig.hardware.push(Object.assign(createCardInstance(s, DEMOLISHER), { isRezzed: true }));
    return { s, id: installCorpForTest(s, SPIN_DOCTOR, 'remote-1', true) };
  };
  it('a trash for 1 (Demolisher\'s discount) with 1 back leaves the purse whole, priced once', () => {
    const { s, id } = board();
    const live = trashAt(s, id);
    expect(live.after.pool).toBe(10);
    expect(live.used).toEqual([DEMOLISHER]);
    expect(live.net).toBeGreaterThan(0);
  });
  it('its own first-each-turn count, not the access count, spends it', () => {
    const { s, id } = board();
    const spent = structuredClone(s);
    spent.turnFlags[`first:${DEMOLISHER}`] = 1;
    expect(trashAt(spent, id).net).toBe(0);
    expect(trashAt(afterTrash(s), id).used).toEqual([DEMOLISHER]);
  });
});

describe('a steal that stops the Corp winning (stealSaves, rule 10.3.1c) and a trash reward in one breach', () => {
  // Corp on 5, Runner on 2, remote-1: a facedown card with `counters` advancement counters (R&D holds a 1-, 2- and 3-point
  // agenda, so a 2-counter card at Corp 5 is a save) and a rezzed Manegarm Skunkworks (upgrade, trash 3) beside it
  const HUB = '30070', OFFWORLD = '30067', MESSAGE = '30069', HEDGE_FUND = '30075', MANEGARM = '30042';
  const value = (counters: number, spent: boolean): number => {
    const s = bare(10);
    s.corp.score = 5;
    s.runner.score = 2;
    s.corp.credits = 5;
    s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
    s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: [HUB, OFFWORLD, MESSAGE][i] ?? HEDGE_FUND }));
    for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
    const facedown = installCorpForTest(s, HEDGE_FUND, 'remote-1');
    s.corp.servers['remote-1'].root.find(c => c.instanceId === facedown)!.advancementCounters = counters;
    installCorpForTest(s, MANEGARM, 'remote-1', true);
    const at = spent ? afterTrash(s) : s;
    return inDecision(at, 'runner', () => serverValue(at, 'remote-1'));
  };
  it('the save adds the same with Loup\'s reward live or spent, and the reward the same with or without the save', () => {
    const save = (spent: boolean) => value(2, spent) - value(0, spent);
    const reward = (counters: number) => value(counters, false) - value(counters, true);
    expect(save(false)).toBeGreaterThan(0);
    expect(save(false)).toBeCloseTo(save(true), 9);
    expect(reward(2)).toBeGreaterThan(0);
    expect(reward(2)).toBeCloseTo(reward(0), 9);
  });
});
