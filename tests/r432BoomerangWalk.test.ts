/**
 * Boomerang ("[trash]: Break up to 2 subroutines", only during encounters with the ice it chose as it was installed) is
 * a break source of the run model: one card fact (RunFacts.cardBreaks, widened from Poison Vial's) read by the walk
 * (hold.ts breakCardsOf, traversal.ts breakCardSplit) and by the ice's credit need and price (iceCosts.ts cardBreaksOn),
 * so the Corp's readers and the walk give one answer about a server. Each break card is asked against the ice's break
 * limit with itself (breakRoom: Trieste Model Bioroids' lock), Poison Vial too.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { asSide, withPricing } from '../src/ai/pricing';
import { iceCreditNeed, icePrice } from '../src/ai/iceCosts';
import { iceWorth } from '../src/ai/iceValues';
import { runnerTurnHold } from '../src/ai/iceFit';
import { stealOdds } from '../src/ai/effectValues';
import { turnReach, walkIce, walkStart } from '../src/ai/corp/hold';
import { breakCardSplit } from '../src/ai/walk/traversal';
import { BLOCK } from '../src/ai/subroutineCosts';
import { CARDS } from '../src/ai/cards';
import { positionKey } from '../src/ai/turnPlanner';
import { aimedAtSeen, answerPrompt } from '../src/ai/prompts';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

const BOOMERANG = '26075', KESSLEROID = '35075', VIAL = '33077', TSAREVNA = '33117', AGENDA = '30044', CAPACITOR = '34116';
const TRIESTE = '33034', BUMI = '35041';

const blankRig = (s: GameState) => { s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] }; s.runner.memoryUnitsUsed = 0; };
/** Boomerang in the rig, its ice chosen (the install's answer). */
function boomerang(s: GameState, iceId: string): string {
  const b = createCardInstance(s, BOOMERANG);
  b.chosenCardId = iceId;
  s.runner.rig.hardware.push(b);
  return b.instanceId;
}
/** Poison Vial in the rig with `n` power counters. */
function vial(s: GameState, n = 3): string {
  const v = createCardInstance(s, VIAL);
  v.tokens = { ...v.tokens, power: n };
  s.runner.rig.hardware.push(v);
  return v.instanceId;
}
/** `ice` (rezzed) alone on an agenda in remote1, no breaker, every central behind 2 Capacitors; the Runner's turn. */
function board(ice: string, credits = 0, seed = 3): { s: GameState; ice: string } {
  const s = newGame(seed); blankRig(s); s.runner.credits = credits;
  const id = installIceForTest(s, ice, 'remote1', true); installCorpForTest(s, AGENDA, 'remote1');
  for (const sv of ['hq', 'rd', 'archives']) { installIceForTest(s, CAPACITOR, sv, true); installIceForTest(s, CAPACITOR, sv, true); }
  startRunnerTurn(s);
  return { s, ice: id };
}
/** Plays the side to move until the turn passes; returns the board and the log lines it added. */
function turn(s0: GameState, max = 80): { s: GameState; log: string[] } {
  const corp = createAgent('corp'), runner = createAgent('runner');
  let s = s0;
  const t0 = s0.turnNumber, side0 = s0.activePlayer;
  for (let i = 0; i < max && !s.winner && s.turnNumber === t0 && s.activePlayer === side0; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
  }
  return { s, log: s.log.slice(s0.log.length).map(l => (l as { message?: string }).message ?? '') };
}
const remoteRun = (s: GameState) => executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
const cardAiOf = (code: string) => CARDS[code]!;
const iceOf = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === id)!;

describe('R-432: Boomerang is one card fact, read by the walk and the ice prices', () => {
  it('on the remote\'s ice the walk gets in and the credit need is 0; on another ice, or none, both say shut', () => {
    const { s: bare, ice } = board(KESSLEROID);
    const on = structuredClone(bare); boomerang(on, ice);
    const elsewhere = structuredClone(bare); boomerang(elsewhere, bare.corp.servers.hq.ice[0].instanceId);
    const read = (s: GameState) => inDecision(s, 'corp', () => ({
      holds: runnerTurnHold(s, 'remote1').holds,
      need: iceCreditNeed(s, iceOf(s, ice)),
      steal: stealOdds(s, 'remote1'),
    }));
    const [b, o, e] = [read(bare), read(on), read(elsewhere)];
    expect(b.holds).toBe(true);
    expect(b.need).toBe(BLOCK);
    expect(o.holds).toBe(false);
    expect(o.need).toBe(0);
    // The Corp's steal gate reads the ice price (runPrices): the server it can't pass is one it now can
    expect(o.steal).toBeGreaterThan(b.steal);
    expect(e).toEqual(b);
    // The Runner's price: no credits, the card's worth (its board value) for the trash
    const price = asSide('runner', () => icePrice(on, iceOf(on, ice)));
    expect(price.credits).toBe(0);
    expect(price.value).toBeGreaterThan(0);
    expect(price.value).toBeLessThan(BLOCK);
  });

  it('the real run follows the walk: Boomerang trashed for both subroutines, the agenda stolen', () => {
    const { s, ice } = board(KESSLEROID);
    boomerang(s, ice);
    const { s: after, log } = turn(remoteRun(s));
    expect(log.join('\n')).toMatch(/trashed Boomerang to break 2 subroutine/);
    expect(after.runner.score, log.join('\n')).toBeGreaterThan(0);
    // The successful run's free shuffle back is taken
    expect(log.join('\n')).toMatch(/shuffled Boomerang from the heap into the stack/);
    expect(after.runner.stack.some(c => c.cardCode === BOOMERANG)).toBe(true);
  });

  it('with Poison Vial on 3 subroutines and no breaker: Boomerang breaks first, then a Vial counter the third', () => {
    const { s, ice } = board(TSAREVNA); // rezzed before the run: no gift, no limit
    boomerang(s, ice);
    vial(s);
    const { s: after, log } = turn(remoteRun(s));
    const text = log.join('\n');
    const b = log.findIndex(l => /trashed Boomerang/.test(l)), v = log.findIndex(l => /Poison Vial/.test(l));
    expect(b, text).toBeGreaterThanOrEqual(0);
    expect(v, text).toBeGreaterThan(b);
    expect(after.runner.score, text).toBeGreaterThan(0);
  });

  it('Boomerang breaks once: a turn of two runs through its ice reaches the second breach only with a second copy', () => {
    const { s, ice } = board(KESSLEROID, 10);
    boomerang(s, ice);
    const reach = (x: GameState) => inDecision(x, 'corp', () => turnReach(x, ['remote1', 'remote1'], [[], []]).reaches);
    expect(inDecision(s, 'corp', () => turnReach(s, ['remote1'], [[]]).reaches)).toBe(true);
    expect(reach(s)).toBe(false);
    const two = structuredClone(s);
    boomerang(two, ice);
    expect(reach(two)).toBe(true);
  });

  it('two Boomerangs, the first in rig order aimed elsewhere: the real run trashes the one aimed at the ice it meets', () => {
    const { s, ice } = board(KESSLEROID);
    const elsewhere = boomerang(s, s.corp.servers.hq.ice[0].instanceId);
    const right = boomerang(s, ice);
    const { s: after, log } = turn(remoteRun(s));
    expect(log.join('\n')).toMatch(/trashed Boomerang to break 2 subroutine/);
    expect(after.runner.rig.hardware.map(c => c.instanceId)).toEqual([elsewhere]);
    expect(after.runner.heap.some(c => c.instanceId === right) || after.runner.stack.some(c => c.instanceId === right)).toBe(true);
    expect(after.runner.score, log.join('\n')).toBeGreaterThan(0);
  });

  it('the split: a first break spends the Vial while it covers all; else Boomerang breaks its most, the Vial the rest', () => {
    expect(breakCardSplit(2, true, 2, 4)).toEqual({ free: 0, after: 2 });
    expect(breakCardSplit(3, false, 2, 4)).toEqual({ free: 2, after: 1 });
    expect(breakCardSplit(1, false, 2, 4)).toEqual({ free: 1, after: 0 });
    expect(breakCardSplit(2, false, 0, 4)).toBeUndefined(); // the Vial alone needs a first break
    expect(breakCardSplit(5, true, 0, 4)).toBeUndefined();
  });

  it('a break card is asked against the ice\'s limit with itself: Trieste Model Bioroids stops Boomerang and the Vial', () => {
    const { s, ice } = board(BUMI);
    const b = boomerang(s, ice), v = vial(s);
    const stoppedOf = (x: GameState) => {
      const start = walkStart(x, true);
      const at = (id: string) => start.rig.findIndex(c => c.instanceId === id);
      const w = walkIce(x, start, [iceOf(x, ice)])[0];
      return { stopped: w.stopped ?? [], b: at(b), v: at(v) };
    };
    expect(stoppedOf(s).stopped).toEqual([]);
    const locked = structuredClone(s);
    const trieste = installCorpForTest(locked, TRIESTE, 'remote2', true);
    Object.values(locked.corp.servers).flatMap(x => x.root).find(c => c.instanceId === trieste)!.chosenCardId = ice;
    const r = stoppedOf(locked);
    expect(r.stopped.sort()).toEqual([r.b, r.v].sort());
  });
});

describe('R-432 guard board (Vic v Still No Targets, seed 700619 #157): Boomerang opens the server only on the ice that stops it', () => {
  type Recorded = { seed: number; corp: string; runner: string; moves: GameAction[] };
  const g = JSON.parse(readFileSync(new URL('./fixtures/r432/vic-700619.json', import.meta.url), 'utf8')) as Recorded;
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
  const at157 = (): GameState => {
    let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
    for (const m of g.moves) s = executeAction(s, m);
    return s;
  };

  // Tree Line ends the run; Event Horizon's end is paid off for 3 (23 credits, no breaker). Whether installing Boomerang
  // and running is the right play here (played forward: no, -0.8 +- 0.4 points) is the install's question, not the walk's
  it('on Tree Line the remote is open (Event Horizon paid); on Event Horizon it stays shut', () => {
    const s = at157();
    const [tree, horizon] = s.corp.servers['remote-1'].ice;
    expect([tree, horizon].map(c => cardDef(c).title)).toEqual(['Tree Line', 'Event Horizon']);
    expect(s.runner.grip.some(c => cardDef(c).title === 'Boomerang')).toBe(true);
    const holds = (on?: string) => {
      const x = structuredClone(s);
      if (on) boomerang(x, on);
      return inDecision(x, 'corp', () => runnerTurnHold(x, 'remote-1').holds);
    };
    expect(holds()).toBe(true);
    expect(holds(tree.instanceId)).toBe(false);
    expect(holds(horizon.instanceId)).toBe(true);
  });
});

describe('R-432 commit 2: the board chooses Boomerang\'s ice and the walk breaks its ties; a Boomerang with no ice left is worth nothing', () => {
  /** board()'s Kessleroid remote, Boomerang in the grip with credits to install it; the install's choice prompt open. */
  const installed = (seen = true) => {
    const { s, ice } = board(KESSLEROID, 10);
    if (!seen) for (const c of Object.values(s.corp.servers).flatMap(v => v.ice)) c.isRezzed = false;
    const b = createCardInstance(s, BOOMERANG);
    s.runner.grip.push(b);
    const at = executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: b.instanceId });
    return { at, ice, b: b.instanceId };
  };

  it('the board holds every ice equal; the walk\'s tie: the remote\'s Kessleroid, where its break opens a server, not a central Capacitor', () => {
    const { at, ice } = installed();
    const p = activePrompt(at)!;
    expect(p.kind === 'effect_cards' && p.source.step).toBe('target');
    expect(p.kind === 'effect_cards' && p.candidateIds.length).toBe(7);
    const a = createAgent('runner').chooseAction(structuredClone(at)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
    expect(a.choice).toEqual({ kind: 'effect_cards', cardInstanceIds: [ice] });
  });

  it('only seen ice is aimed at (rule 10.2.2a, this version): one rezzed Capacitor among unrezzed ice is the answer; none seen, the first', () => {
    const { at } = installed(false);
    const p = activePrompt(at)!;
    const ids = p.kind === 'effect_cards' ? p.candidateIds : [];
    const answer = (s: GameState) => (createAgent('runner').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>).choice;
    expect(answer(at)).toEqual({ kind: 'effect_cards', cardInstanceIds: [ids[0]] });
    const one = structuredClone(at);
    const last = one.corp.servers.archives.ice.at(-1)!;
    last.isRezzed = true;
    expect(ids).toContain(last.instanceId);
    expect(answer(one)).toEqual({ kind: 'effect_cards', cardInstanceIds: [last.instanceId] });
    // The generic answer's filter: the rezzed ice and an unrezzed one named in memory pass, the rest don't
    const pick = (id: string): GameAction => ({ type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [id] } });
    const named = ids.find(id => id !== last.instanceId)!;
    const aimed = aimedAtSeen(one, 'runner', activePrompt(one)!, new Map([[named, { cardCode: CAPACITOR }]]) as never)!;
    expect(ids.filter(id => aimed(pick(id)))).toEqual(ids.filter(id => id === last.instanceId || id === named));
    expect(aimedAtSeen(one, 'corp', activePrompt(one)!, undefined)).toBeUndefined();
  });

  it('install, aim and run in one turn: the imagined install aims at the ice in the way, not the first seen (Capacitor), and the agenda is stolen', () => {
    const { s, ice } = board(KESSLEROID, 10, 1);
    s.corp.servers.remote1.root[0].advancementCounters = 2; // advanced: the Runner reads it as likely an agenda
    const b = createCardInstance(s, BOOMERANG);
    s.runner.grip = [b, ...[1, 2, 3, 4].map(() => createCardInstance(s, BOOMERANG))]; // a grip to take damage with
    const at = executeAction(structuredClone(s), { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: b.instanceId });
    const p = activePrompt(at)!;
    expect(p.kind === 'effect_cards' && p.candidateIds[0]).not.toBe(ice);
    expect(p.kind === 'effect_cards' && p.candidateIds).toContain(ice);
    // In a turn the planner plays out (no walk tie-break there) the answer's own score already sees the run it opens
    expect(withPricing({ frozen: true }, () => answerPrompt(at, 'runner', new Map()))).toMatchObject({ choice: { cardInstanceIds: [ice] } });
    const { s: end, log } = turn(s);
    expect(end.runner.rig.hardware.some(c => c.chosenCardId === ice) || log.some(l => /trashed Boomerang/.test(l))).toBe(true);
    expect(end.runner.scoreArea.map(c => c.cardCode)).toContain(AGENDA);
  });

  it('the ice\'s standing worth counts Boomerang as spent at its first use; this run\'s price still counts it', () => {
    const { s, ice } = board(KESSLEROID);
    const kess = () => s.corp.servers.remote1.ice.find(c => c.instanceId === ice)!;
    const before = iceWorth(structuredClone(s), kess(), 'runner');
    const runBefore = icePrice(structuredClone(s), kess());
    boomerang(s, ice);
    expect(iceWorth(structuredClone(s), kess(), 'runner')).toBeCloseTo(before, 6);
    expect(icePrice(structuredClone(s), kess()).credits).toBeLessThan(runBefore.credits);
  });

  it('its board worth: 2 with an ice to break at, 0 once the choice is gone (the ice trashed clears it)', () => {
    const { s, ice } = board(KESSLEROID);
    const id = boomerang(s, ice);
    const card = s.runner.rig.hardware.find(c => c.instanceId === id)!;
    expect(cardAiOf(BOOMERANG).runner!(s, BOOMERANG, card)).toBe(2);
    delete card.chosenCardId;
    expect(cardAiOf(BOOMERANG).runner!(s, BOOMERANG, card)).toBe(0);
  });

  it('the Runner\'s plan key tells the chosen ice apart', () => {
    const { s, ice } = board(KESSLEROID);
    const other = structuredClone(s);
    boomerang(s, ice);
    boomerang(other, other.corp.servers.hq.ice[0].instanceId);
    other.nextInstanceId = s.nextInstanceId;
    expect(positionKey(s, 'runner')).not.toBe(positionKey(other, 'runner'));
  });
});
