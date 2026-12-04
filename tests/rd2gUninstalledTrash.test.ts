/**
 * R-D 2g (brief netrunner-ai/runner-rework/briefs/rd-2g-uninstalled-trash.md rev 1, R-225).
 * c0 (red team S2): the access answer reads the server the run breaches (runs.ts breachedServer), not the attacked one:
 * an Eru Ayase-Pessoa run on Archives breaches R&D instead (engine actions/run.ts breachInstead), as the walk reads it
 * (runner/inRun.ts breachAs).
 * 2g: the Corp's loss when the Runner trashes an accessed card is read from the owner of the zone the card is in
 * (runs.ts trashedWorth, inside the one trash owner accessTrash): installed V11 (corpCardValue), HQ V3 (heldWorth), R&D V3
 * less V4 (cardRate 'later'). Rules (Comprehensive Rules v26.03): 7.1.5, 7.1.5a (some operations have trash costs),
 * 7.1.5b (no card in Archives can be trashed), 1.19.2; rule 10.2.2a for the swap test (the Runner's view, not the real R&D).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameAction, GameState, activePrompt, createCardInstance, findCardAnywhere } from '../src/core';
import { seenInHand } from '../src/core/engine/helpers';
import { accessFires, accessTrash, breachedServer, creditCost, type BreachPurse } from '../src/ai/runs';
import { accessPurse } from '../src/ai/runner/walkWorth';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { corpCardValue } from '../src/ai/evaluate';
import { heldWorth } from '../src/ai/handValues';
import { cardRate } from '../src/ai/valueModel';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rd2g/${name}.json`, import.meta.url), 'utf8'));
const answer = (s: GameState) => createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;

describe('c0 (red team S2): an access answer on a run that breaches another server reads that server', () => {
  it('1951 T4: Eru\'s Archives run breaches R&D; the answer reads R&D, and Manegarm Skunkworks in R&D is still trashed', () => {
    const s = fixture('trash-1951-t4-manegarm-rd-from-archives');
    expect(s.activeRun!.server).toBe('archives');
    expect(breachedServer(s.activeRun!)).toBe('rd');
    Object.assign(accessFires, { on: true, instead: 0 });
    let a: ReturnType<typeof answer>;
    try {
      a = answer(s);
    } finally {
      accessFires.on = false;
    }
    expect(accessFires.instead).toBeGreaterThan(0);
    expect(a.choice).toEqual({ kind: 'access_trash', trash: true });
  });

  it('a run that breaches the server it attacks reads that server', () => {
    const s = fixture('trash-1951-t4-manegarm-rd-from-archives');
    expect(breachedServer({ ...s.activeRun!, breachInstead: undefined })).toBe('archives');
    expect(breachedServer({ ...s.activeRun!, server: 'hq', breachInstead: 'none' })).toBe('hq');
  });
});

const MANEGARM = '30042'; // Manegarm Skunkworks: trash 3, no tags when trashed

/** A Runner turn on a bare board: no rig, the given credits. */
function bare(credits: number): GameState {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.turnNumber = 7;
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  return s;
}
const purse = (pool: number, clicks: number): BreachPurse => ({ pool, runOnly: 0, fund: 0, clicks, keptRates: [] });

describe('R-225: the trash of an accessed card is priced by the owner of its zone', () => {
  /** Manegarm Skunkworks in `zone`, with the Runner able to pay its 3. */
  function board(zone: 'hq' | 'rd' | 'installed') {
    const s = bare(9);
    if (zone === 'installed') return { s, card: findCardAnywhere(s, installCorpForTest(s, MANEGARM, 'remote-1', false))! };
    const card = createCardInstance(s, MANEGARM);
    if (zone === 'hq') s.corp.hq.push(card);
    else s.corp.rd.unshift(card);
    return { s, card };
  }
  const net = (s: GameState, card: ReturnType<typeof board>['card']) => {
    const n = inDecision(s, 'runner', () => accessTrash(s, card, purse(9, 2))!.net);
    expect(n).toBeGreaterThan(0); // not the floor: the worth is read
    return n;
  };
  const priced = (s: GameState, worth: number) => inDecision(s, 'runner', () => Math.max(0, worth - creditCost(s, 3)));

  it('a card in HQ: its worth held (V3 heldWorth), not its installed worth', () => {
    const { s, card } = board('hq');
    const held = inDecision(s, 'runner', () => heldWorth(s, card, 'corp'));
    expect(held).toBeLessThan(inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true)));
    expect(net(s, card)).toBeCloseTo(priced(s, held), 9);
  });

  it('a card in R&D: held less the card the Corp draws in its place (V3 less V4 cardRate later)', () => {
    const { s, card } = board('rd');
    const worth = inDecision(s, 'runner', () => Math.max(0, heldWorth(s, card, 'corp') - cardRate(s, 'corp', 'later')));
    expect(net(s, card)).toBeCloseTo(priced(s, worth), 9);
  });

  it('an operation with a trash cost in HQ (rule 7.1.5a; red team M4): Corporate Hospitality at 1 credit, its held worth', () => {
    const s = bare(9);
    const card = createCardInstance(s, '34103');
    s.corp.hq.push(card);
    const held = inDecision(s, 'runner', () => heldWorth(s, card, 'corp'));
    // the purse has no fund, so the slide is the whole cost (accessTrash prices creditCost of the slide: red team N1)
    expect(inDecision(s, 'runner', () => accessTrash(s, card, purse(9, 2))!.net)).toBeCloseTo(inDecision(s, 'runner', () => Math.max(0, held - creditCost(s, 1))), 9);
  });

  it('an installed card: unchanged, its installed worth as left (V11 corpCardValue)', () => {
    const { s, card } = board('installed');
    expect(net(s, card)).toBeCloseTo(priced(s, inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true))), 9);
  });
});

// ------------------------------------------------------------------------------------------------ pins (base 2a, bf81e66)
/** The trash net of the board's open prompt as the deciding Runner reads it: on its dealt view (red team M1), not the real board. */
const promptNet = (s: GameState) => {
  const p = activePrompt(s) as { kind: string; cardInstanceId: string };
  expect(p.kind).toBe('access_trash');
  const view = runnerDecisionView(s, new Map());
  return inDecision(view, 'runner', () => accessTrash(view, findCardAnywhere(view, p.cardInstanceId)!, accessPurse(view))?.net ?? 0);
};

describe('R-225 pins: the boards the 2a lockstep moved (all trashed on the base)', () => {
  it.each([
    ['trash-1171-t1-urtica-rd', 'R&D Urtica Cipher for 2 of 3 credits'],
    ['trash-1081-t1-nico-hq', 'HQ Nico Campaign for 2'],
    ['trash-1211-t2-nico-rd', 'R&D Nico Campaign for 2'],
  ])('%s (%s) is kept', name => {
    expect(answer(fixture(name)).choice).toEqual({ kind: 'access_trash', trash: false });
  });

  it.each([
    ['trash-1001-t1-urtica-rd', 'R&D Urtica Cipher, worth far more than 2'],
    ['trash-1951-t4-manegarm-rd-from-archives', 'Manegarm Skunkworks in R&D on an Archives run (Eru): the card\'s zone, not the run\'s server'],
  ])('%s (%s) is still trashed', name => {
    expect(answer(fixture(name)).choice).toEqual({ kind: 'access_trash', trash: true });
  });

  it('1053 T2 (the board that raised R-225): Manegarm in R&D for 3 of 4 credits nets under 1 (was 5.82); the answer is R-212\'s', () => {
    const n = promptNet(fixture('trash-1053-t2-manegarm-rd'));
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThan(1);
  });
});

describe('R-225, red team M1 (rule 10.2.2a): the price reads the Runner\'s view, not where the unseen cards really are', () => {
  it('1171 T1: an unseen R&D card swapped with an unseen HQ card changes neither the answer nor the accessed card\'s price', () => {
    const s = fixture('trash-1171-t1-urtica-rd');
    const p = activePrompt(s) as { cardInstanceId: string };
    const seen = new Set(seenInHand(s, 'corp').map(e => e.id));
    const h = s.corp.hq.findIndex(c => !seen.has(c.instanceId));
    const r = s.corp.rd.length - 1; // the bottom card: not accessed, not marked
    expect(h).toBeGreaterThanOrEqual(0);
    expect(s.corp.rd[r].instanceId).not.toBe(p.cardInstanceId);
    const t = structuredClone(s);
    [t.corp.hq[h], t.corp.rd[r]] = [t.corp.rd[r], t.corp.hq[h]];
    expect(t.corp.hq[h].cardCode === s.corp.hq[h].cardCode).toBe(false); // a real swap of two different cards
    expect(promptNet(t)).toBeCloseTo(promptNet(s), 9);
    expect(answer(t).choice).toEqual(answer(s).choice);
  });
});
