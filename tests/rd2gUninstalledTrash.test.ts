/**
 * R-D 2g (brief netrunner-ai/runner-rework/briefs/rd-2g-uninstalled-trash.md rev 1, R-225).
 * c0 (red team S2): the access answer reads the server the run breaches (accessPrices.ts breachedServer), not the attacked one:
 * an Eru Ayase-Pessoa run on Archives breaches R&D instead (engine actions/run.ts breachInstead), as the walk reads it
 * (runner/inRun.ts breachAs).
 * 2g: the Corp's loss when the Runner trashes an accessed card is read from the owner of the zone the card is in
 * (accessPrices.ts trashedWorth, inside the one trash owner accessTrash): installed V11 (corpCardValue), HQ V3 (heldWorth), R&D V3
 * less V4 (cardRate 'later'). Rules (Comprehensive Rules v26.03): 7.1.5, 7.1.5a (some operations have trash costs),
 * 7.1.5b (no card in Archives can be trashed), 1.19.2; rule 10.2.2a for the swap test (the Runner's view, not the real R&D).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameAction, GameState, activePrompt, createCardInstance, findCardAnywhere } from '../src/core';
import { seenInHand } from '../src/core/engine/helpers';
import { TurnFlag } from '../src/core/engine/cardEffects';
import { accessFires, accessTrash, breachedServer, type BreachPurse } from '../src/ai/accessPrices';
import { creditCost } from '../src/ai/subroutineCosts';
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
  // Learned round 1 part 7 (pin-gate triage D #16): under the Runner's shipped round 1 table Manegarm in R&D is kept: a
  // card in R&D is worth its held worth less the card drawn in its place, now under its trash cost (paying to trash an
  // undrawn card is a weak trade). The pin is the zone read (R&D, accessFires), not the trash
  it('1951 T4: Eru\'s Archives run breaches R&D; the answer reads R&D, and Manegarm Skunkworks in R&D is kept', () => {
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
    expect(a.choice).toEqual({ kind: 'access_trash', trash: false });
  });

  it('a run that breaches the server it attacks reads that server', () => {
    const s = fixture('trash-1951-t4-manegarm-rd-from-archives');
    expect(breachedServer({ ...s.activeRun!, breachInstead: undefined })).toBe('archives');
    expect(breachedServer({ ...s.activeRun!, server: 'hq', breachInstead: 'none' })).toBe('hq');
  });
});

const MANEGARM = '30042'; // Manegarm Skunkworks: trash 3, no tags when trashed
const URTICA = '30045'; // Urtica Cipher: trash 2
const BLADDERWORT = '33041'; // Bladderwort: trash 3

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
  /**
   * `code` (Manegarm Skunkworks by default) in `zone`, with the Runner able to pay its trash cost. Learned round 1 part 7
   * (pin-gate triage V #17, #18): under the Runner's shipped round 1 table Manegarm's held worth in HQ and R&D is under its
   * 3 (the read floors at 0), so the HQ and R&D cases read Urtica Cipher (trash 2), whose worth still beats its cost there
   */
  function board(zone: 'hq' | 'rd' | 'installed', code = MANEGARM) {
    const s = bare(9);
    if (zone === 'installed') return { s, card: findCardAnywhere(s, installCorpForTest(s, code, 'remote-1', false))! };
    const card = createCardInstance(s, code);
    if (zone === 'hq') s.corp.hq.push(card);
    else s.corp.rd.unshift(card);
    return { s, card };
  }
  const net = (s: GameState, card: ReturnType<typeof board>['card']) => {
    const n = inDecision(s, 'runner', () => accessTrash(s, card, purse(9, 2))!.net);
    expect(n).toBeGreaterThan(0); // not the floor: the worth is read
    return n;
  };
  const priced = (s: GameState, worth: number, trash = 3) => inDecision(s, 'runner', () => Math.max(0, worth - creditCost(s, trash)));

  it('a card in HQ: its worth held (V3 heldWorth), not its installed worth', () => {
    const { s, card } = board('hq', URTICA);
    const held = inDecision(s, 'runner', () => heldWorth(s, card, 'corp'));
    expect(held).toBeLessThan(inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true)));
    expect(net(s, card)).toBeCloseTo(priced(s, held, 2), 9);
  });

  // Learned round 2 (pin-gate triage V): under the Runner's round 2 table Urtica Cipher's R&D worth is under its 2 (the
  // read floors at 0). Bladderwort (trash 3), its damage on a Runner with an empty grip, still beats its cost here (an
  // undrawn copy is priced at its flat damage share)
  it('a card in R&D: held less the card the Corp draws in its place (V3 less V4 cardRate later)', () => {
    const { s, card } = board('rd', BLADDERWORT);
    s.runner.grip = [];
    const worth = inDecision(s, 'runner', () => Math.max(0, heldWorth(s, card, 'corp') - cardRate(s, 'corp', 'later')));
    expect(net(s, card)).toBeCloseTo(priced(s, worth, 3), 9);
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
    // Learned round 1 part 7 (pin-gate triage D #19): trashed at round 0; kept under the Runner's shipped round 1 table (an
    // undrawn R&D card's worth less its replacement is now under Manegarm's 3)
    ['trash-1951-t4-manegarm-rd-from-archives', 'Manegarm Skunkworks in R&D on an Archives run (Eru): the card\'s zone, not the run\'s server'],
  ])('%s (%s) is kept', name => {
    const s = fixture(name);
    // 1171 is a René "Loup" Arcemont board: the pin is the zone read, so his reward (1 credit and 1 card for the turn's
    // first access trash) is spent earlier in the turn; accessRewards.test.ts pins the same board with it live (trashed)
    if (name === 'trash-1171-t1-urtica-rd') s.turnFlags[TurnFlag.accessTrashes] = 1;
    expect(answer(s).choice).toEqual({ kind: 'access_trash', trash: false });
  });

  // Trashed at round 0 and round 1, kept under the round 2 table; now on the edge: the Runner has seen Urtica on top of
  // R&D, so the Corp's next draw holds a damage card for certain (damageClock handThreatOdds, its draw slot) and Urtica's
  // held worth carries that clock. The pin is the size: trashing the undrawn card stays a weak trade
  it('trash-1001-t1-urtica-rd (R&D Urtica Cipher): the trash nets under 0.05', () => {
    expect(promptNet(fixture('trash-1001-t1-urtica-rd'))).toBeLessThan(0.05);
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
