/**
 * X-05: abilities that trigger together (rules 9.2.8d): "The player with priority during a reaction window may trigger
 * their pending abilities in any order ... Each ability they trigger must be fully resolved before another is chosen."
 * Jeff's beta game: AU Co. and Cohort Guidance Program both trigger as the Corp's turn begins. AU Co. adds 2 cards to HQ;
 * if it resolves first, Cohort's "trash 1 card from HQ" must offer them.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { actingSide, createInitialGameState, executeAction, findCardAnywhere, GameState, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { auditOrderQuestion, fuzzEngineGame, orderAuditFailures } from '../scripts/engine-fuzz-check';
import { createCardInstance } from '../src/core/engine/gameState';
import type { Prompt } from '../src/core/types/prompts';
import { ABILITY_ORDER_STEP } from '../src/core/engine/triggers';
import { answer, installCorpForTest, installProgramForTest, newGame, passTurn, scoreForTest, setIdentity } from './helpers';

const AU_CO = '35046';
const COHORT = '34108';
const front = (s: GameState) => s.pendingPrompts[0] as Prompt & { source?: { cardCode: string; step: string }; candidateIds?: string[] };
const steps = (s: GameState) => s.pendingPrompts.map(p => ('source' in p ? `${p.source.cardCode}:${p.source.step}` : p.kind));

/** The Corp's turn begins with AU Co. (2 power counters) and Cohort Guidance Program both triggering. */
function turnStart(): GameState {
  let s = newGame();
  setIdentity(s, 'corp', AU_CO);
  installCorpForTest(s, COHORT, 'remote1', true);
  s.corp.identity.tokens.power = 2;
  if (s.activePlayer === 'corp') s = passTurn(s);
  s = passTurn(s);
  while (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, { type: 'START_TURN', player: 'corp' } as never);
  return s;
}

const options = (s: GameState) => (front(s) as unknown as { options: { id: string; label: string }[] }).options;

describe('X-05: pending abilities resolve one at a time, in the order the player picks (rules 9.2.8d)', () => {
  it('the Corp is asked which first, in front of AU Co.\'s question; the engine order (identity first) is option 0', () => {
    const s = turnStart();
    expect(steps(s)).toEqual([`${AU_CO}:${ABILITY_ORDER_STEP}`, `${AU_CO}:use`]); // Cohort not yet triggered
    expect(options(s).map(o => o.label)).toEqual(['AU Co.: The Gold Standard in Clones', 'Cohort Guidance Program']);
  });

  it('AU Co. first: it resolves fully before Cohort is triggered, so Cohort may trash a card AU Co. added', () => {
    let s = turnStart();
    s = answer(s, { kind: 'effect_choice', optionId: options(s)[0].id });
    expect(steps(s)).toEqual([`${AU_CO}:use`]); // Cohort waits, not yet triggered
    s = answer(s, { kind: 'effect_choice', optionId: 'use' });
    expect(steps(s)).toEqual([`${AU_CO}:trash`]);
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [front(s).candidateIds![0]] });
    const added = s.corp.hq.slice(-2).map(c => c.instanceId);
    expect(steps(s)).toEqual([`${COHORT}:mode`]); // one asker left: no second order question
    s = answer(s, { kind: 'effect_choice', optionId: 'trash' });
    const offered = front(s).candidateIds!;
    expect(added.every(id => offered.includes(id))).toBe(true);
    expect(offered).toHaveLength(s.corp.hq.length);
  });

  it('Cohort first: its question comes first and resolves fully, then AU Co. is triggered', () => {
    let s = turnStart();
    s = answer(s, { kind: 'effect_choice', optionId: options(s)[1].id });
    expect(steps(s)).toEqual([`${COHORT}:mode`]);
    s = answer(s, { kind: 'effect_choice', optionId: 'trash' });
    expect(steps(s)[0]).toMatch(new RegExp(`^${COHORT}:`));
    while (steps(s)[0]?.startsWith(COHORT)) {
      const p = front(s);
      s = answer(s, p.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: [p.candidateIds![0]] } : { kind: 'effect_choice', optionId: options(s)[0].id });
    }
    expect(steps(s)).toEqual([`${AU_CO}:use`]);
  });
});

const MALAPERT = '30066';
const PHAT = '35051'; // Phật Gioan Baotixita: the first time each turn an agenda is scored, asks how many counters
const OFFWORLD = '30067'; // when scored, gain 7 credits (asks nothing)

/** Malapert Data Vault and Phật Gioan Baotixita (1 power counter) in remote-score as Offworld Office is scored there. */
function scored(): { s: GameState; phat: string } {
  const s = newGame();
  s.corp.rd.push(createCardInstance(s, OFFWORLD)); // something for Malapert to find
  installCorpForTest(s, MALAPERT, 'remote-score', true);
  const phat = installCorpForTest(s, PHAT, 'remote-score', true);
  findCardAnywhere(s, phat)!.tokens.power = 1;
  return { s: scoreForTest(s, OFFWORLD), phat };
}

describe('X-05: a parked ability as it is resolved', () => {
  it('two Corp askers on one score: the order question lists both; the non-asking Offworld Office has resolved', () => {
    const { s } = scored();
    expect(steps(s)).toEqual([`${MALAPERT}:${ABILITY_ORDER_STEP}`, `${MALAPERT}:search`]);
    expect(options(s).map(o => o.label)).toEqual(['Malapert Data Vault', 'Phật Gioan Baotixita']);
  });

  it('a first-each-turn ability reads the count as the event fired, not after an earlier ability repeated it (rules 9.6.5b, X-05 S4)', () => {
    let { s } = scored();
    s = answer(s, { kind: 'effect_choice', optionId: options(s)[0].id });
    expect(steps(s)).toEqual([`${MALAPERT}:search`]);
    // As if Malapert's resolution scored another agenda: the live count moves on, the parked ability's snapshot does not
    s = structuredClone(s);
    s.turnFlags[`first:${PHAT}`] = 2;
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
    expect(steps(s)).toEqual([`${PHAT}:damage`]);
  });

  it('a parked ability whose card left play before it resolves does not resolve (rules 9.6.10)', () => {
    let { s, phat } = scored();
    s = answer(s, { kind: 'effect_choice', optionId: options(s)[0].id });
    s = structuredClone(s);
    const root = s.corp.servers['remote-score'].root;
    s.corp.archives.faceUp.push(...root.splice(root.findIndex(c => c.instanceId === phat), 1));
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
    expect(steps(s)).toEqual([]);
    expect(s.whenSettled ?? []).toEqual([]);
  });
});

const READ_WRITE = '36022';
const GAMEDRAGON = '35027';
const CLEAVER = '30006';

describe('X-05: the Runner orders its own abilities too (red team M9)', () => {
  it('Read-Write Share and GAMEDRAGON Pro both ask as the Runner\'s turn begins: the Runner picks, and its pick asks first', () => {
    let s = newGame();
    installProgramForTest(s, READ_WRITE);
    installProgramForTest(s, CLEAVER);
    const gd = createCardInstance(s, GAMEDRAGON);
    gd.isRezzed = true;
    s.runner.rig.hardware.push(gd);
    s.corp.hq.splice(5); // no discard at the end of the Corp's turn
    s = passTurn(s);
    for (let i = 0; i < 20 && !s.pendingPrompts.length && !(s.activePlayer === 'runner' && !s.turnStep); i++) {
      s = executeAction(s, getLegalActions(s, actingSide(s)!).find(a => a.type === 'START_TURN' || a.type === 'PASS')!);
    }
    const p = front(s);
    expect(p.side).toBe('runner');
    expect(steps(s)).toEqual([`${READ_WRITE}:${ABILITY_ORDER_STEP}`, `${READ_WRITE}:host`]);
    expect(options(s).map(o => o.label)).toEqual(['Read-Write Share', 'GAMEDRAGON™ Pro']);
    s = answer(s, { kind: 'effect_choice', optionId: options(s)[1].id });
    expect(steps(s)).toEqual([`${GAMEDRAGON}:host`]);
    s = answer(s, { kind: 'effect_choice', optionId: 'no' });
    expect(steps(s)).toEqual([`${READ_WRITE}:host`]);
  });
});

// Red team M7: the engine fuzzer's invariant (no parked ability with no question pending) on random games of decks that
// order abilities: Jeff's AU Co. + Cohort game (report 25) and deal 1681 (Tāo Salonga + Pantograph, Manegarm + Anoetic).
// Each deck pair has its own window of 12 fuzz seeds, one where the question comes up and is answered out of order.
describe('X-05: random play through the order question keeps every invariant', () => {
  const decks = (f: string) => JSON.parse(readFileSync(`tests/fixtures/${f}`, 'utf8')).config;
  it.each([
    ['human-games/report-25.json', 25],
    ['counted-scoring/deal-1681.json', 0],
  ] as const)('%s decks, 12 random games', { timeout: 60_000 }, (f, from) => {
    const { corpDeck, runnerDeck } = decks(f);
    let asked = 0;
    let reordered = 0;
    for (let seed = from + 1; seed <= from + 12; seed++) {
      const res = fuzzEngineGame(4100 + seed, corpDeck, runnerDeck, { maxSteps: 1500 });
      expect(JSON.stringify(res.failures.slice(0, 1)).slice(0, 900), `seed ${4100 + seed}`).toBe("[]");
      let st: GameState = { ...createInitialGameState(deckGameSetup(4100 + seed, corpDeck, runnerDeck)), stops: res.stops };
      for (const a of res.actions) {
        const p = st.pendingPrompts[0];
        if (p?.kind === 'effect_choice' && p.source.step === ABILITY_ORDER_STEP && a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice') {
          asked++;
          if (a.choice.optionId !== p.options[0].id) reordered++;
        }
        st = executeAction(st, a);
      }
    }
    // The question comes up, and an answer out of the engine order is played through too
    expect(asked).toBeGreaterThan(0);
    expect(reordered).toBeGreaterThan(0);
  });
});

// Red team S6: Jeff's own beta game (bug report 25), the turn X-05 was found on. Rewritten for X-05
// (scripts/x05/rewrite-move-fixtures.ts): move 134 answers the order question with AU Co. (the engine's order, as Jeff's
// game played it), then AU Co.'s two questions, then Cohort's, whose HQ list now holds the cards AU Co. added.
describe('X-05: report 25, AU Co. + Cohort Guidance Program as Jeff met them', () => {
  it('moves 134-138: the order question, AU Co. resolved fully, then Cohort offers every HQ card', () => {
    const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-25.json', 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    for (let i = 0; i < 134; i++) s = executeAction(s, r.moves[i]);
    expect(steps(s)).toEqual([`${AU_CO}:${ABILITY_ORDER_STEP}`, `${AU_CO}:use`]);
    expect(options(s).map(o => o.label)).toEqual(['AU Co.: The Gold Standard in Clones', 'Cohort Guidance Program']);
    for (let i = 134; i < 137; i++) s = executeAction(s, r.moves[i]);
    expect(steps(s)).toEqual([`${COHORT}:mode`]);
    s = executeAction(s, r.moves[137]);
    expect(steps(s)).toEqual([`${COHORT}:hq`]);
    expect([...front(s).candidateIds!].sort()).toEqual(s.corp.hq.map(c => c.instanceId).sort());
  });
});

const POETRI = '35036'; // Poétrï Luxury Brands: when an agenda is scored, looks at the top 3 of R&D, then asks

// X-09 (engine review E1 of X-05): an ability that learned something before asking (Poétrï's look at R&D) cannot be put
// back to resolve later, since the Corp would keep what it saw: it resolves first, as the engine orders it (9.2.8d).
describe('X-09: an ability that changed the game before asking is not put back', () => {
  it('Poétrï looks at R&D before asking: no order question with Malapert, Poétrï resolves first', () => {
    const s = newGame();
    setIdentity(s, 'corp', POETRI);
    s.corp.rd.push(createCardInstance(s, OFFWORLD));
    installCorpForTest(s, MALAPERT, 'remote-score', true);
    const t = scoreForTest(s, OFFWORLD);
    expect(t.corp.rdKnownToCorp?.length).toBe(3);
    expect(steps(t)).toEqual([`${POETRI}:pick`]);
  });

  it('the fuzzer\'s audit fails an order question whose first ability changed more than prompts and the log', () => {
    const before = newGame();
    const after = structuredClone(before);
    after.log.push({ ...after.log[0] } as never);
    after.nextPromptId++;
    const was = orderAuditFailures.length;
    auditOrderQuestion(before, after, 'quiet');
    expect(orderAuditFailures.length).toBe(was);
    after.corp.rdKnownToCorp = [{ id: after.corp.rd[0].instanceId } as never];
    auditOrderQuestion(before, after, 'looker');
    expect(orderAuditFailures.slice(was)).toEqual(['looker changed corp.rdKnownToCorp before its order question']);
    orderAuditFailures.splice(was);
  });
});
