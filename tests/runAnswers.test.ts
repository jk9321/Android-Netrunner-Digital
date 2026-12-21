/**
 * Stage D item 1 follow-up 3 (found-list row 13; followup3-run-answers/design-answer.md sections 3, 7.6 and 8.6): the
 * Corp's answers to its own prompts during a run, priced with the run under way (promptChain.ts runAnswer: the hold owner's
 * run stand, runStands in corp/hold.ts, says whether the Runner gets in after each answer; runLoss prices the access).
 * Rules: 1.14.5 (the Corp, the ice's controller, makes the choices of its subroutines), 6.9.3c and 9.8.7b-c (subroutines
 * resolve in order; the end of the encounter stops the rest), 6.9.4 (Movement Phase), 6.9.2b (rez on approach), 1.7.2a
 * (7 points wins). Card texts (src/data): Ballista 30062 "Trash 1 installed program or end the run."; Shred 35005 "The
 * first time the Corp would end that run, prevent the run from ending unless the Corp reveals and trashes X cards from
 * HQ at random."; Boto 34109 "You may trash 1 card from HQ to end the run."; Anoetic Void 30050 "Whenever the Runner
 * approaches this server, you may pay 2 credits and trash 2 cards from HQ. If you do, end the run."; Lycian
 * Multi-Munition 34100 (choose subtypes on rez); Lightning Laboratory 34097 ("rez up to 2 pieces of ice protecting the
 * attacked server, ignoring all costs"); Cloud Eater 34110 "Trash 1 installed Runner card."
 * Each pin says whether it fails on beta 333c16e (the fix) or is a mirror that passes on both.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, executeAction, getLegalActions } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { corpBoardValue } from '../src/ai/evaluate';
import { iceWorth } from '../src/ai/iceValues';
import { answerPrompt, runTermStats } from '../src/ai/prompts';
import { settledStand } from '../src/ai/promptChain';
import { scoreOutcome } from '../src/ai/promptOutcome';
import { runStands, serverHold } from '../src/ai/corp/hold';
import { runRestWorth } from '../src/ai/runs';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { approachIce, beginEncounter, enterMovement } from '../src/core/engine/ice';
import { trashInstalledCorpCard } from '../src/core/engine/helpers';
import { oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { clearCaches } from '../scripts/stage-a/harness';
import { installIceForTest, installProgramForTest, newGame, scoreForTest, startRunnerTurn } from './helpers';

const fixture = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/run-answers/${name}.json`, 'utf8'));
/** The Normal Corp's move on a copy of the board. */
const corpMove = (s: GameState): GameAction => {
  clearCaches();
  return createAgent('corp').chooseAction(structuredClone(s));
};
const pick = (a: GameAction): string | string[] => (a.type !== 'RESOLVE_PROMPT' ? a.type : a.choice.kind === 'effect_choice' ? a.choice.optionId : a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : '?');
const title = (s: GameState, id: string) => [...s.runner.rig.programs, ...s.corp.hq].find(c => c.instanceId === id)?.cardCode;

describe('the run term: Ballista, Boto, Shred, Anoetic Void (recorded boards)', () => {
  it('deal 1601 T12, Ballista under Shred on a remote with an agenda: ends the run (fails on beta: trashes Marjanah)', () => {
    expect(pick(corpMove(fixture('deal-1601-t12-30062')))).toBe('end');
  });

  it('mirror: the same board with the agenda moved out of the root (nothing staked) keeps the program trash (both)', () => {
    const s = fixture('deal-1601-t12-30062');
    const sv = s.corp.servers[s.activeRun!.server];
    s.corp.hq.push(...sv.root.splice(0, sv.root.length));
    expect(pick(corpMove(s))).not.toBe('end');
  });

  it('deal 1601 T7, Ballista: ends the run (fails on beta)', () => {
    expect(pick(corpMove(fixture('deal-1601-t7-30062')))).toBe('end');
  });

  // Was known-failing (ruling 5, found-list row 48): the Corp's board priced a lone barrier breaker at 20.8 against a 16
  // steal, so it traded the steal for the breaker. Passes since V-C item 1 (Jeff 2026-11-19, `ai-run-term-once`): the run
  // term prices a program trash by the rig's movement alone (promptChain.ts rigMove). The owner fix (V5 and V22 one owner:
  // the Runner rework and the learned rounds) is still owed; see the two guards in "the run term's correction" below.
  it('deal 2873 T8, Ballista with Bumi behind: ends the run (fails on beta b450b50: row 48)', () => {
    expect(pick(corpMove(fixture('deal-2873-t8-30062')))).toBe('end');
  });

  it('mirror: deal 1641 T21, every answer keeps the Runner out by the walk: the program trash stands (both)', () => {
    const s = fixture('deal-1641-t21-30062');
    const p = pick(corpMove(s));
    expect(p).not.toBe('end');
  });

  it("human report-39 T7, Boto's last subroutine on remote-1 with an agenda: trashes an HQ card to end the run (fails on beta: no trash)", () => {
    const p = pick(corpMove(fixture('report-39-t7-34109-108')));
    expect(Array.isArray(p) && p.length).toBe(1);
  });

  it("mirror: the same encounter's first Boto subroutine, with the second to come (the settle follows it): no trash yet (both)", () => {
    expect(pick(corpMove(fixture('report-39-t7-34109-107')))).toEqual([]);
  });

  it('mirror: human report-39 T1, Boto on R&D (little staked): no HQ trash (both)', () => {
    expect(pick(corpMove(fixture('report-39-t1-34109-16')))).toEqual([]);
  });

  it('mirror: deal 1841 T9, Shred on a remote with no agenda (runLoss 0): the Corp does not pay (both)', () => {
    expect(pick(corpMove(fixture('deal-1841-t9-35005')))).toBe('no');
  });

  it("mirror: deal 2241 T13, Anoetic Void at runLoss 0 keeps today's answer (both; found row 59 is its own item)", () => {
    const s = fixture('deal-2241-t13-30050');
    expect(pick(corpMove(s))).toBe(pick(answerPrompt(structuredClone(s), 'corp', undefined)));
    expect(pick(corpMove(s))).toBe('no');
  });

  it("Shred's reveal is chance: the same board under two RNG states gives the same answer (ruling 3)", () => {
    // Deal 1601 T12: Ballista's "end" opens Shred's question
    const s = fixture('deal-1601-t12-30062');
    const p = activePrompt(s)!;
    const ended = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'end' } });
    const q = activePrompt(ended)!;
    expect('source' in q && q.source.cardCode).toBe('35005');
    const boards = [1, 2, 3, 4, 5, 6].map(k => {
      const t = structuredClone(ended);
      t.rng = { ...t.rng, state: (k * 2654435761) >>> 0 };
      return t;
    });
    // The RNG states do pick different cards (the pin would say nothing otherwise)
    const trashed = boards.map(t => {
      const a = executeAction(t, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: q.id, choice: { kind: 'effect_choice', optionId: 'trash' } });
      return t.corp.hq.filter(c => !a.corp.hq.some(h => h.instanceId === c.instanceId)).map(c => c.instanceId).sort().join();
    });
    expect(new Set(trashed).size).toBeGreaterThan(1);
    const answers = boards.map(t => {
      clearCaches();
      return pick(answerPrompt(t, 'corp'));
    });
    expect(new Set(answers).size).toBe(1);
    // Fails on beta on the answer ('no' on every RNG state): the run term ends the run
    expect(answers[0]).toBe('trash');
  });
});

describe("Shred's reveal priced as chance (ruling 3; review R1)", () => {
  /**
   * Deal 1601 T12 with its server's root, HQ and the Runner's score set, then Ballista's "end": Shred's question, X = the
   * cards in the root (Shred 35005: "reveals and trashes X cards from HQ at random. X is equal to the number of cards in
   * the root of the attacked server").
   */
  function shred(root: string[], hq: string[], score: number): GameState {
    const s = fixture('deal-1601-t12-30062');
    // A game of its own: the value caches are kept per game id and read hand cards by instance id, which these boards
    // reuse for other cards
    s.id = `${s.id}:${root}:${hq}`;
    s.runner.score = score;
    s.corp.servers[s.activeRun!.server].root = root.map(c => createCardInstance(s, c));
    s.corp.hq = hq.map(c => createCardInstance(s, c));
    const p = activePrompt(s)!;
    const ended = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'end' } });
    const q = activePrompt(ended)!;
    expect('source' in q && q.source.cardCode).toBe('35005');
    return ended;
  }
  /** The board under 8 RNG states: the cards each state's reveal trashes, and the Corp's answer on it. */
  function underRng(e: GameState) {
    const q = activePrompt(e)!;
    return [1, 2, 3, 4, 5, 6, 7, 8].map(k => {
      const t = structuredClone(e);
      t.rng = { ...t.rng, state: (k * 2654435761) >>> 0 };
      const a = executeAction(t, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: q.id, choice: { kind: 'effect_choice', optionId: 'trash' } });
      const gone = t.corp.hq.filter(c => !a.corp.hq.some(h => h.instanceId === c.instanceId)).map(c => c.cardCode);
      const decided = runTermStats.decided;
      // Through the agent's decision, which notes what the Corp knows (its own HQ) for this board
      const answer = pick(corpMove(t));
      return { gone, answer, decided: runTermStats.decided - decided };
    });
  }

  it('the cards the reveal takes do not decide: Send a Message among three cheap cards, Orbital Superiority staked (fails with the trash priced by its simulated board)', () => {
    // X = 1. Each RNG state trashes one card; on some it is Send a Message (30069). A board on which the reveal took it
    // loses a 3-point agenda and scores far under "no" less runLoss (16). The agent decides on its decision view, whose
    // RNG is a seed of its own (the real one is dropped, src/core/view.ts), so a pick priced by the simulated board prices
    // one fixed reveal on every state, which on some of the four HQ orders below is Send a Message's: there it says "no"
    // throughout. Priced as chance, the expectation over the four cards says "trash" on every order and state
    for (const hq of [['30069', '30065', '30065', '30054'], ['30065', '30069', '30065', '30054'], ['30065', '30065', '30069', '30054'], ['30065', '30065', '30054', '30069']]) {
      const runs = underRng(shred(['30068'], hq, 0));
      expect(runs.map(r => r.gone.join())).toContain('30069');
      expect(runs.some(r => r.gone.join() !== '30069')).toBe(true);
      expect(runs.map(r => r.answer), hq.join()).toEqual(Array(8).fill('trash'));
      expect(runs.every(r => r.decided === 1)).toBe(true);
    }
  });

  it("the expected loss decides: four Urtica Cipher in HQ, three cards in the root, a 1-point agenda staked: the Corp does not pay (fails with the expected loss not charged)", () => {
    // X = 3 (Superconducting Hub, Manegarm Skunkworks, AMAZE Amusements): any reveal trashes three of the four Urticas.
    // runLoss is 8; the expected loss of three of the hand's four cards by its owner is more, so "no" (the Runner gets in)
    // beats "trash" (out). Without the loss charged, "trash" is the dearer board's better score
    const e = shred(['30070', '30042', '30058'], ['30045', '30045', '30045', '30045'], 0);
    const server = e.activeRun!.server;
    const q = activePrompt(e)!;
    const stand = (optionId: string) => {
      clearCaches();
      return settledStand(executeAction(structuredClone(e), { type: 'RESOLVE_PROMPT', player: 'corp', promptId: q.id, choice: { kind: 'effect_choice', optionId } }), server)?.verdict();
    };
    expect([stand('trash'), stand('no')]).toEqual(['out', 'in']);
    const runs = underRng(e);
    expect(runs.map(r => r.answer)).toEqual(Array(8).fill('no'));
    expect(runs.every(r => r.decided === 1)).toBe(true);
  });

  // Reworded on Jeff's yes (2026-11-26 23:07Z; found row 115, owed-counts/item4.md). Before F3 this pin said "no", held by a
  // stale damageThreat hit inside the decision. On the board's own values the expected loss of three of these nine cards
  // (hqChanceLoss past 70 sets: x times one card's mean) is under runLoss (8), so paying is right: "trash" (out) beats
  // "no" (in) on every RNG state, and the loss still decides (ruling 3 / review R1). The hand holds no tag card: Retribution
  // reads the Runner's own loss of its best program or hardware (Marjanah on this board), which makes a hand dear
  it('past 70 sets of cards (nine in HQ, X = 3: 84 sets), the expectation is x times a single card\'s mean: the same answer on every RNG state, and the loss decides: under runLoss, the Corp pays', () => {
    // hqChanceLoss's second branch (sets past 70). The nine cards differ in worth, so the reveals differ by state
    const runs = underRng(shred(['30070', '30042', '30058'], ['30045', '30061', '30064', '30075', '30048', '30041', '30054', '30054', '30041'], 0));
    expect(new Set(runs.map(r => r.gone.slice().sort().join())).size).toBeGreaterThan(1);
    expect(runs.map(r => r.answer)).toEqual(Array(8).fill('trash'));
    expect(runs.every(r => r.decided === 1)).toBe(true);
  });

  // Its twin (Jeff's yes, 2026-11-26): the same branch on a dear hand. Three Send a Message, four Urtica Cipher and two
  // others (nine cards, X = 3, 84 sets): three random cards of it are worth more than runLoss, so the Corp lets the Runner
  // in rather than lose them: "no" on every RNG state
  it('past 70 sets of cards (three Send a Message and four Urtica Cipher among nine, X = 3: 84 sets), the loss decides: over runLoss, the Corp does not pay', () => {
    const runs = underRng(shred(['30070', '30042', '30058'], ['30069', '30069', '30069', '30045', '30045', '30045', '30045', '30061', '30064'], 0));
    expect(runs.map(r => r.answer)).toEqual(Array(8).fill('no'));
    expect(runs.every(r => r.decided === 1)).toBe(true);
  });
});

/** A remote with an agenda in the root, the Runner's turn, no Corp hand (test boards). */
function board(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.corp.credits = 12;
  s.turnNumber = 7;
  setup(s);
  s.corp.servers.remote1?.root.push(createCardInstance(s, '30036'));
  return s;
}
/** Steps the run (the Runner continues, breaks nothing; the Corp passes) until `until` holds. */
function runTo(s: GameState, until: (s: GameState) => boolean): GameState {
  for (let k = 0; k < 30 && !until(s); k++) {
    const p = activePrompt(s);
    const side = p ? p.side : s.priority?.holder ?? s.activePlayer;
    const legal = getLegalActions(s, side) as GameAction[];
    const a = p ? (legal.find(x => x.type === 'RESOLVE_PROMPT') as GameAction) : (legal.find(x => x.type === 'CONTINUE_RUN') ?? legal.find(x => x.type === 'PASS'))!;
    s = executeAction(s, a);
  }
  return s;
}

describe('the run term ahead of the per-card blocks (ruling 8.1)', () => {
  it('row 58: Carmen + Marjanah at $3 with 1 click, Tatu-Bola inside Lycian: barrier or barrier + code gate (fails on beta: code gate)', () => {
    let s = board(st => {
      installIceForTest(st, '34044', 'remote1', false);
      installIceForTest(st, '34100', 'remote1', false);
      installProgramForTest(st, '30015');
      installProgramForTest(st, '30016');
    });
    const lycian = s.corp.servers.remote1.ice[1].instanceId;
    startRunnerTurn(s);
    s.runner.credits = 3;
    s.runner.clicks = 1;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s = runTo(s, x => x.priority?.holder === 'corp' && x.activeRun?.phase === 'approach_ice');
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: lycian });
    const p = activePrompt(s)!;
    expect('source' in p && p.source.step).toBe('subtypes');
    expect(['barrier', 'barrier+code gate']).toContain(pick(corpMove(s)));
  });

  it("Lightning Laboratory: one unrezzed Kessleroid on HQ, the Corp at $0, a Runner without breakers: rezzes it (fails on beta: the block's 3-credit floor)", () => {
    let s = scoreForTest(newGame(3), '34097');
    for (const sv of Object.values(s.corp.servers)) sv.ice = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.corp.hq = [createCardInstance(s, '30036')];
    s.turnNumber = 7;
    installIceForTest(s, '35075', 'hq', false);
    startRunnerTurn(s);
    s.corp.credits = 0;
    s.runner.credits = 5;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const p = activePrompt(s)!;
    expect('source' in p && p.source.cardCode).toBe('34097');
    expect(pick(corpMove(s))).toHaveLength(1);
  });

  // Untangle U-M commit 1 (D11): Lightning Laboratory's block (its counter only on a threatening run and ice worth 3 or more)
  // is deleted; the two mirrors below pinned its answer, and now read the chain's scoredAnswer (the free rez is priced)
  it('mirror: the same board with the Corp at $5 (it can rez Kessleroid itself): the chain prices the free rez and takes it', () => {
    let s = scoreForTest(newGame(3), '34097');
    for (const sv of Object.values(s.corp.servers)) sv.ice = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.corp.hq = [createCardInstance(s, '30036')];
    s.turnNumber = 7;
    installIceForTest(s, '35075', 'hq', false);
    startRunnerTurn(s);
    s.corp.credits = 5;
    s.runner.credits = 5;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    expect(pick(corpMove(s))).toHaveLength(1);
  });

  it("mirror: the Corp at $0 with no agenda in HQ (runLoss 0): the term is not asked, and today's answer (the chain's priced pick) rezzes (review R2)", () => {
    // HQ holds one Retribution (30065), so the run stakes nothing. Kessleroid's free rez keeps the Runner out and is the
    // better one-step board (freeRezSaving): the run term's gate leaves the answer to the chain, which rezzes it
    let s = scoreForTest(newGame(3), '34097');
    for (const sv of Object.values(s.corp.servers)) sv.ice = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.corp.hq = [createCardInstance(s, '30065')];
    s.turnNumber = 7;
    installIceForTest(s, '35075', 'hq', false);
    startRunnerTurn(s);
    s.corp.credits = 0;
    s.runner.credits = 5;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const p = activePrompt(s)!;
    expect('source' in p && p.source.cardCode).toBe('34097');
    const asked = runTermStats.asked;
    expect(pick(corpMove(s))).toHaveLength(1);
    expect(runTermStats.asked).toBe(asked);
  });

  // Untangle U-M commit 1 (D4): Lycian's block (the subtypes the Runner has no breaker for, barrier + sentry here) is deleted,
  // so today's answer is the chain's scoredAnswer; the pin keeps the run term's two best answers and that it decides
  it("Lycian alone, a Runner with only a decoder (Buzzsaw): barrier and barrier + sentry keep it out, barrier + sentry scores above (the Runner's answer coming), and the pick is one of them (review R4)", () => {
    // The run term's best answers are barrier and barrier + sentry (both out); options list barrier first
    let s = board(st => {
      installIceForTest(st, '34100', 'remote1', false);
      installProgramForTest(st, '30005');
    });
    const lycian = s.corp.servers.remote1.ice[0].instanceId;
    startRunnerTurn(s);
    s.runner.credits = 3;
    s.runner.clicks = 1;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s = runTo(s, x => x.priority?.holder === 'corp' && x.activeRun?.phase === 'approach_ice');
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: lycian });
    const p = activePrompt(s)!;
    expect('source' in p && p.source.step).toBe('subtypes');
    const after = (optionId: string) => executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId } });
    const stands = Object.fromEntries(
      ['barrier', 'code gate', 'sentry', 'barrier+code gate', 'barrier+sentry', 'code gate+sentry', 'all'].map(id => {
        clearCaches();
        return [id, settledStand(after(id), 'remote1')?.verdict()];
      })
    );
    expect(stands).toEqual({ barrier: 'out', 'code gate': 'in', sentry: 'in', 'barrier+code gate': 'in', 'barrier+sentry': 'out', 'code gate+sentry': 'in', all: 'in' });
    clearCaches();
    // The Corp's steal odds read the Runner's answer coming (effectValues.ts answerComing): with only a decoder it must
    // find a fracter for barrier, and a fracter and a killer for barrier + sentry, so barrier + sentry now scores above
    expect(scoreOutcome(s, after('barrier+sentry'), 'corp', undefined)).toBeGreaterThan(scoreOutcome(s, after('barrier'), 'corp', undefined));
    const decided = runTermStats.decided;
    expect(['barrier', 'barrier+sentry']).toContain(pick(corpMove(s)));
    expect(runTermStats.decided).toBe(decided + 1);
  });
});

describe('the trash target (ruling 7.5, red team rt-sweep)', () => {
  /** Cloud Eater rezzed outside an unrezzed Tatu-Bola, Carmen (killer) and Marjanah (fracter), the Runner at `credits`. */
  function cloudEater(credits: number): GameState {
    let s = board(st => {
      installIceForTest(st, '34044', 'remote1', false);
      installIceForTest(st, '34110', 'remote1', true);
      installProgramForTest(st, '30015');
      installProgramForTest(st, '30016');
    });
    startRunnerTurn(s);
    s.runner.credits = credits;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    return runTo(s, x => {
      const p = activePrompt(x);
      return !!p && p.side === 'corp' && 'source' in p && p.source.cardCode === '34110';
    });
  }

  it('a poor Runner: the Corp trashes the card whose loss keeps it out (Marjanah, the fracter for Tatu-Bola) (fails on beta)', () => {
    const s = cloudEater(2);
    expect(activePrompt(s)?.side).toBe('corp');
    const p = pick(corpMove(s));
    expect([p].flat().map(id => title(s, id))).toEqual(['30016']);
  });

  it("mirror: a Runner too poor for Tatu-Bola either way: every trash leaves the same verdict and today's answer stands (both)", () => {
    const s = cloudEater(0);
    clearCaches();
    expect(pick(corpMove(s))).toEqual(pick(answerPrompt(structuredClone(s), 'corp', undefined)));
  });
});

describe("the hold owner's run stand (ruling 4: the 'thisRun' walk from where the run stands)", () => {
  it('a run over: in when it was successful on the server, out otherwise; a game over by its winner', () => {
    const s = newGame(3);
    s.runsThisTurn = [{ server: 'hq', successful: true } as GameState['runsThisTurn'][number]];
    expect(runStands(s, 'hq')?.verdict()).toBe('in');
    expect(runStands(s, 'rd')?.verdict()).toBe('out');
    expect(runStands({ ...s, winner: 'corp' }, 'hq')?.verdict()).toBe('out');
    // The Runner has won (1.7.2a): in, on a server where the run over would read "out" (review R6)
    expect(runStands({ ...s, winner: 'runner' }, 'rd')?.verdict()).toBe('in');
  });

  it("the server's approach is in: the ice passed unrezzed is not met again (6.9.4e, 6.9.5; review R6: walked from the outermost ice, the Corp's rez of Tatu-Bola would read out)", () => {
    let s = board(st => {
      installIceForTest(st, '34044', 'remote1', false);
    });
    startRunnerTurn(s);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    // The Corp passes at the approach (no rez), the Runner goes on
    s = runTo(s, x => x.activeRun?.phase === 'approach_server');
    expect(s.activeRun?.phase).toBe('approach_server');
    expect(s.corp.servers.remote1.ice[0].isRezzed).toBe(false);
    expect(runStands(s, 'remote1')?.verdict()).toBe('in');
  });

  it("a run in its 'complete' phase short of the server is out (6.9.6; review R6). No engine path sets the phase today (src/core/types/state.ts RunPhase, read by the UI's PhaseTracker): the line reads that phase as 6.9.6 does, pinned on a hand-set board", () => {
    // 5ab4376 added it with the brute-force reference, from the phase's type, not from a recorded board: the 3,000 runs
    // stop at the approach, an encounter, after resolved subroutines and the Movement Phase, never at 'complete'
    let s = board(st => {
      st.corp.servers.remote1 = { id: 'remote1', name: 'remote1', isRemote: true, ice: [], root: [] };
    });
    startRunnerTurn(s);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    const t = structuredClone(s);
    t.activeRun = { ...t.activeRun!, phase: 'complete' };
    // With no ice on the server a walk from the approach would read "in"
    expect(runStands(t, 'remote1')?.verdict()).toBe('out');
  });

  it("no bypass while the subroutines resolve: Physarum Entangler on Flyswatter bypasses it at the encounter, not once its subroutine resolves (6.9.3c, 6.5.8a; review R6)", () => {
    let s = board(st => {
      const ice = installIceForTest(st, '35079', 'remote1', true);
      const physarum = installProgramForTest(st, '34082');
      st.runner.rig.programs.find(c => c.instanceId === physarum)!.hostedOnId = ice;
    });
    startRunnerTurn(s);
    s.runner.credits = 5;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s = runTo(s, x => x.activeRun?.phase === 'encounter_ice');
    // Physarum's own question at the encounter ("pay 1 credit a subroutine to bypass?"): the Runner declines it here
    const p = activePrompt(s)!;
    expect(p.side === 'runner' && 'source' in p && p.source.cardCode).toBe('34082');
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'no' } });
    const run = s.activeRun!;
    expect(run.phase).toBe('encounter_ice');
    expect(activePrompt(s)).toBeFalsy();
    // Its subroutine resolving (the break and bypass windows over, 6.9.3c): End the run, out. The walk's bypass, if
    // tried here, would pay the credit and read "in"
    const t = structuredClone(s);
    t.activeRun = { ...run, encounter: { ...run.encounter!, resolvingIndex: 0 } };
    clearCaches();
    expect(runStands(t, 'remote1')?.verdict()).toBe('out');
  });

  it('nothing holds (no keep-out answer): a Boto encounter with HQ empty offers no end, and the answer is today\'s', () => {
    let s = board(st => {
      installIceForTest(st, '34109', 'remote1', true);
    });
    startRunnerTurn(s);
    s.runner.credits = 0;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s = runTo(s, x => {
      const p = activePrompt(x);
      return !x.activeRun || (!!p && p.side === 'corp');
    });
    const p = activePrompt(s);
    if (p && p.side === 'corp') expect(pick(corpMove(s))).toEqual(pick(answerPrompt(structuredClone(s), 'corp', undefined)));
    else expect(s.activeRun).toBeFalsy();
  });
});

describe('the run stand against the engine oracle (ruling 4: scenario boards from where a run stands)', () => {
  /** The oracle's truth: some set of the server's unrezzed ice, rezzed as approached, keeps the Runner out (scripts/stage-d/hold-oracle.ts, 'thisRun'). */
  function oracleOut(s: GameState, server: string): boolean {
    const open = s.corp.servers[server].ice.filter(c => !c.isRezzed).map(c => c.instanceId);
    for (let mask = 0; mask < 1 << open.length; mask++) {
      const rez = open.filter((_, i) => mask & (1 << i));
      if (oracleGetsIn(s, server, 'thisRun', rez, undefined, 200_000).answer === 'holds') return true;
    }
    return false;
  }
  /** Each answer of the Corp's prompt: the walk's verdict on the settled board and the oracle's, on the same board. */
  function both(s: GameState, server: string) {
    const p = activePrompt(s)!;
    return (getLegalActions(s, 'corp') as GameAction[])
      .filter(a => a.type === 'RESOLVE_PROMPT' && a.promptId === p.id)
      .map(a => {
        const after = executeAction(s, a);
        const stand = runStands(after, server);
        return { answer: pick(a), walk: stand?.verdict() ?? null, oracle: after.activeRun ? (oracleOut(after, server) ? 'out' : 'in') : stand?.verdict() };
      });
  }

  it('Cloud Eater: after each trash, in the Movement Phase before an unrezzed Tatu-Bola (6.9.4d, 6.9.2b): the walk agrees with the oracle', () => {
    for (const credits of [0, 2]) {
      let s = board(st => {
        installIceForTest(st, '34044', 'remote1', false);
        installIceForTest(st, '34110', 'remote1', true);
        installProgramForTest(st, '30015');
        installProgramForTest(st, '30016');
      });
      startRunnerTurn(s);
      s.runner.credits = credits;
      s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
      s = runTo(s, x => {
        const p = activePrompt(x);
        return !!p && p.side === 'corp' && 'source' in p && p.source.cardCode === '34110';
      });
      for (const r of both(s, 'remote1')) expect(r.walk, JSON.stringify(r)).toBe(r.oracle);
    }
  });

  it('Vicsek trashing itself between two ice, ice outward of it, a Runner who can break the inner Palisade: the walk agrees with the oracle at every step of the run (6.2.4, 6.2.6b, 8.5.10; ice leaving the server under the run)', () => {
    // Vicsek 36042: "Give the Runner 1 tag. Trash this ice." Remote 1, innermost first: Palisade (rezzed), Vicsek
    // (rezzed), Palisade (unrezzed, outermost). Marjanah breaks Palisade with the credits the Runner has
    for (const credits of [0, 10]) {
      let s = board(st => {
        installIceForTest(st, '30072', 'remote1', true);
        installIceForTest(st, '36042', 'remote1', true);
        installIceForTest(st, '30072', 'remote1', false);
        installProgramForTest(st, '30016');
      });
      startRunnerTurn(s);
      s.runner.credits = credits;
      s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
      let after = 0;
      for (let k = 0; k < 40 && s.activeRun; k++) {
        const p = activePrompt(s);
        if (!(p && p.side === 'corp')) {
          clearCaches();
          const walk = runStands(s, 'remote1')?.verdict();
          expect(walk, `step ${k} $${credits} ${s.activeRun.phase} pos ${s.activeRun.icePosition}`).toBe(oracleOut(s, 'remote1') ? 'out' : 'in');
          if (!s.corp.servers.remote1.ice.some(c => c.cardCode === '36042')) after++;
        }
        // One step: the Runner continues and breaks nothing, the Corp passes and rezzes nothing (runTo's moves)
        const side = p ? p.side : s.priority?.holder ?? s.activePlayer;
        const legal = getLegalActions(s, side) as GameAction[];
        s = executeAction(s, (p ? legal.find(x => x.type === 'RESOLVE_PROMPT') : (legal.find(x => x.type === 'CONTINUE_RUN') ?? legal.find(x => x.type === 'PASS')))!);
      }
      // Vicsek did trash itself, and the stand was asked with it gone
      expect(after).toBeGreaterThan(0);
    }
  });

  it("Lycian's subtypes at the approach (rezzed, the encounter to come): the walk agrees with the oracle on every choice", () => {
    for (const credits of [3, 4]) {
      let s = board(st => {
        installIceForTest(st, '34044', 'remote1', false);
        installIceForTest(st, '34100', 'remote1', false);
        installProgramForTest(st, '30015');
        installProgramForTest(st, '30016');
      });
      const lycian = s.corp.servers.remote1.ice[1].instanceId;
      startRunnerTurn(s);
      s.runner.credits = credits;
      s.runner.clicks = 1;
      s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
      s = runTo(s, x => x.priority?.holder === 'corp' && x.activeRun?.phase === 'approach_ice');
      s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: lycian });
      // A sentry choice gives Lycian "Trash 1 installed program", which the walk carries as inert (hold.ts INERT; the
      // trashed-breaker count was parked for good by Jeff, 2026-11-18): there the walk may say "in" where the oracle's
      // Corp trashes the fracter, toward letting the Runner in (the safe side for this term: it never picks such an answer as a keep-out)
      for (const r of both(s, 'remote1')) {
        if (String(r.answer).includes('sentry') || r.answer === 'all') {
          if (r.walk !== r.oracle) expect([r.walk, r.oracle], JSON.stringify(r)).toEqual(['in', 'out']);
        } else expect(r.walk, JSON.stringify(r)).toBe(r.oracle);
      }
    }
  });
});

describe("the settle: the Corp's follow-up prompts as its choice (ruling 10, option A)", () => {
  type V = 'in' | 'out' | null;
  /** Each legal answer of the open Corp prompt, played by the engine (an answer it refuses is no answer). */
  const next = (s: GameState): GameState[] => {
    const p = activePrompt(s)!;
    return (getLegalActions(s, 'corp') as GameAction[])
      .filter(a => a.type === 'RESOLVE_PROMPT' && a.promptId === p.id)
      .flatMap(a => {
        try {
          return [executeAction(s, a)];
        } catch {
          return [];
        }
      });
  };
  const followUp = (s: GameState, server: string) => {
    const p = activePrompt(s);
    return !!p && p.side === 'corp' && s.activeRun?.server === server && !s.winner;
  };
  /** The brute force by the engine: at a Corp follow-up of the run, `node` combines its answers' stands; elsewhere the walk reads the board. */
  function brute(s: GameState, server: string, node: (vs: V[]) => V, depth = 0): V {
    if (followUp(s, server) && depth < 8) {
      const vs = next(s).map(x => brute(x, server, node, depth + 1));
      if (vs.length) return vs.includes(null) ? null : node(vs);
      return runStands({ ...s, pendingPrompts: [] }, server)?.verdict() ?? null;
    }
    return runStands(s, server)?.verdict() ?? null;
  }
  const or = (vs: V[]): V => (vs.includes('out') ? 'out' : 'in');
  const and = (vs: V[]): V => (vs.every(v => v === 'out') ? 'out' : 'in');
  const first = (vs: V[]): V => vs[0];

  it('equals an OR over the answers by the engine on every answer of the recorded run prompts; AND and first-answer-only differ somewhere', () => {
    const names = ['deal-1601-t12-30062', 'deal-1601-t7-30062', 'deal-2873-t8-30062', 'deal-1641-t21-30062', 'deal-1841-t9-35005', 'report-39-t7-34109-107', 'report-39-t7-34109-108', 'report-39-t1-34109-16'];
    let nodes = 0;
    let andDiffers = 0;
    let firstDiffers = 0;
    for (const name of names) {
      const s = fixture(name);
      const server = s.activeRun!.server;
      for (const after of next(s)) {
        clearCaches();
        const got = settledStand(after, server)?.verdict() ?? null;
        expect(got, `${name}`).toBe(brute(after, server, or));
        if (!followUp(after, server)) continue;
        nodes++;
        if (brute(after, server, and) !== got) andDiffers++;
        if (brute(after, server, first) !== got) firstDiffers++;
      }
    }
    // The boards hold Corp follow-ups (Shred's reveal after Ballista's end, Boto's second subroutine) where the reading matters
    expect(nodes).toBeGreaterThanOrEqual(3);
    expect(andDiffers).toBeGreaterThan(0);
    expect(firstDiffers).toBeGreaterThan(0);
  });

  it('past the cap (3 Corp follow-ups) the verdict is not known, and a follow-up with an answer not known is not known; one short of that it is followed (ruling 12)', () => {
    // Boto's first subroutine with the second to come: its "trash" answer ends the run ("out"), its "no trash" answer
    // opens the second subroutine, a Corp follow-up whose answers separate (one ends the run)
    const s = fixture('report-39-t7-34109-107');
    const server = s.activeRun!.server;
    const before = runTermStats.capped;
    const past = settledStand(s, server, 3);
    expect(runTermStats.capped).toBe(before + 1);
    expect(past?.key).toBe('not known');
    expect(past?.verdict()).toBe('not known');
    // At depth 2 the second subroutine's prompt is past the cap: not known, and so is this follow-up, though its "trash"
    // answer is a known "out" (no "out" beside a "not known": the Corp will not decide that follow-up by this rule)
    const at = settledStand(s, server, 2);
    expect(at?.key).toBe('not known');
    expect(at?.verdict()).toBe('not known');
    expect(runTermStats.capped).toBe(before + 2);
    // One shallower, the second subroutine's prompt is at the cap's last level: followed, a choice node, "out"
    const followed = settledStand(s, server, 1);
    expect(followed?.key.startsWith('["or"')).toBe(true);
    expect(followed?.verdict()).toBe('out');
    expect(runTermStats.capped).toBe(before + 2);
  });

  it("deals 2111 T7 and 2051 T8, Mycoweb's rez step (a chain longer than the cap): one answer known, another not known, so the run term does not decide and the pick is beta's (fails on d1b15d2: 2111 rezzed nothing, 2051 another ice)", () => {
    for (const [name, beta] of [['deal-2111-t7-35053', 'inst-35'], ['deal-2051-t8-35053', 'inst-34']] as const) {
      const s = fixture(name);
      const server = s.activeRun!.server;
      const p = activePrompt(s)!;
      const stands = (getLegalActions(s, 'corp') as GameAction[])
        .filter(a => a.type === 'RESOLVE_PROMPT' && a.promptId === p.id)
        .map(a => {
          clearCaches();
          return settledStand(executeAction(s, a), server)?.verdict();
        });
      expect(stands, name).toContain('not known');
      expect(stands.some(v => v === 'in' || v === 'out'), name).toBe(true);
      const decided = runTermStats.decided;
      expect(pick(corpMove(s)), name).toEqual([beta]);
      expect(runTermStats.decided, name).toBe(decided);
    }
  });

  it("ruling 12.2 at the answered prompt: a known in, a known out and a not known is not decided, not decided among the known two (review R3; fails when the not-known answer is skipped)", () => {
    // Deal 2111 T7 with R&D's Flyswatter swapped for a rezzed Virtual Service Agent (34054, a code gate whose subroutine
    // ends nothing), the Corp at $4 and the Runner at $4 with 2 clicks. Rezzing nothing: Mycoweb's code-gate subroutine
    // resolves Virtual Service Agent's and the Runner gets past the one rezzed Brân inside, in; rezzing the second Brân
    // (inst-32, 4 credits after Mycoweb's discount; 6 on its approach, which the Corp cannot pay): out; rezzing Doomscroll
    // on HQ (inst-35) opens the sentry and code-gate subroutines' choices, 4 follow-ups deep: not known
    const s = fixture('deal-2111-t7-35053');
    const gate = createCardInstance(s, '34054');
    gate.isRezzed = true;
    s.corp.servers.rd.ice = [gate];
    s.runner.credits = 4;
    s.runner.clicks = 2;
    s.corp.credits = 4;
    const server = s.activeRun!.server;
    const p = activePrompt(s)!;
    const stands = Object.fromEntries(
      (getLegalActions(s, 'corp') as GameAction[])
        .filter(a => a.type === 'RESOLVE_PROMPT' && a.promptId === p.id)
        .map(a => {
          clearCaches();
          return [String(pick(a)), settledStand(executeAction(s, a), server)?.verdict()];
        })
    );
    expect(stands).toEqual({ '': 'in', 'inst-35': 'not known', 'inst-32': 'out' });
    const asked = runTermStats.asked;
    const decided = runTermStats.decided;
    // Beta 0137d5f's pick on this board (checked there), today's answer
    expect(pick(corpMove(s))).toEqual(['inst-35']);
    expect(runTermStats.asked).toBeGreaterThan(asked);
    expect(runTermStats.decided).toBe(decided);
  });

  it("a Runner prompt that is not a subroutine's choice is the Runner's side, and counted", () => {
    // Funhouse's encounter ability (end the run unless the Runner takes 1 tag) is the ice's, not a subroutine's choice
    let s = board(st => {
      installIceForTest(st, '30054', 'remote1', true);
    });
    startRunnerTurn(s);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s = runTo(s, x => activePrompt(x)?.side === 'runner');
    const p = activePrompt(s)!;
    expect('source' in p && p.source.cardCode).toBe('30054');
    const before = runTermStats.runnerOther;
    expect(settledStand(s, 'remote1')?.verdict()).toBe('in');
    expect(runTermStats.runnerOther).toBe(before + 1);
  });

  it("human report-49 T12, Lycian's trash under Thunderbolt Armaments: the granted subroutine's prompt is the ice's own, and the answers' stands separate (fails on 14e22de: all \"in\")", () => {
    // Thunderbolt Armaments 34096 grants the encountered ice "End the run unless the Runner trashes 1 of their installed
    // cards" after its other subroutines; its prompt names the identity as source. Only ice has subroutines (9.8.1), and a
    // subroutine gained from an ability that adds it after the others is ordered among the ice's own (9.8.3e): the walk
    // reads the prompt as the subroutine still ahead (ruling 11.2), not as a card's trigger it cannot read
    const s = fixture('report-49-t12-34100-87');
    const server = s.activeRun!.server;
    const p = activePrompt(s)!;
    const before = runTermStats.runnerOther;
    const stands = (getLegalActions(s, 'corp') as GameAction[])
      .filter(a => a.type === 'RESOLVE_PROMPT' && a.promptId === p.id)
      .map(a => {
        const after = executeAction(s, a);
        const q = activePrompt(after)!;
        expect(q.side === 'runner' && 'source' in q && q.source.cardCode).toBe('34096');
        clearCaches();
        return settledStand(after, server)?.verdict();
      });
    // Trashing the one program that leaves the Runner unable to pay the granted subroutine and break on: out; the others in
    expect(stands).toEqual(['in', 'out', 'in']);
    expect(runTermStats.runnerOther).toBe(before);
  });
});

describe('the run reads of the audit of 2026-11-18 (AI-RUN-POSITION-EMPTY, AI-SOLVERUN-CHEAPEST-UNPINNED)', () => {
  const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

  // The audit's board (probes/position-empty.ts). remote1, innermost first: Palisade (unrezzed, the Corp at 0: it cannot
  // be rezzed), Kessleroid (rezzed, the Runner's position), Kessleroid (rezzed, outermost, passed). No breaker, an agenda
  // in the root. The Runner's own ice leaves (as Vicsek's or Arruaceiras Crew's trash): the position stays, empty (rules
  // 6.2.4, 8.5.10), and server.ice[icePosition] is the passed ice outward of it (6.2.6b). The truth is the engine's next
  // state from there, the Movement Phase before the next ice inward
  const emptied = (phase: 'approach_ice' | 'encounter_ice' | 'movement') => {
    const s0 = newGame(3);
    s0.runner.rig = { ...s0.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s0, '30072', 'remote1', false);
    installIceForTest(s0, '35075', 'remote1', true);
    installIceForTest(s0, '35075', 'remote1', true);
    s0.corp.servers.remote1.root.push(createCardInstance(s0, '30036'));
    startRunnerTurn(s0);
    s0.runner.credits = 5;
    const s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    s.corp.credits = 0;
    approachIce(s, 1);
    const mid = s.corp.servers.remote1.ice[1];
    if (phase !== 'approach_ice') beginEncounter(s, mid);
    if (phase === 'movement') {
      s.activeRun!.encounter = null;
      enterMovement(s);
    }
    trashInstalledCorpCard(s, s.corp.servers.remote1, mid);
    expect(s.activeRun).toMatchObject({ phase, positionEmpty: true, icePosition: 1 });
    const truth = structuredClone(s);
    truth.activeRun!.phase = 'movement';
    truth.activeRun!.encounter = null;
    clearCaches();
    return { s, truth };
  };

  for (const phase of ['approach_ice', 'encounter_ice', 'movement'] as const) {
    it(`runStands with the Runner's position empty in the ${phase} phase starts from the next ice inward: in, as the Movement Phase reads it (fails on beta 173bc26 in approach and encounter: out)`, () => {
      const { s, truth } = emptied(phase);
      expect(inCorp(truth, () => runStands(truth, 'remote1')?.verdict())).toBe('in');
      expect(inCorp(s, () => runStands(s, 'remote1')?.verdict())).toBe('in');
    });
  }

  it("runRestWorth with the Runner's position empty at an approach leaves out the passed ice outward of it: the Movement Phase's worth (fails on beta 173bc26: 0, Kessleroid priced as a block)", () => {
    for (const phase of ['approach_ice', 'encounter_ice', 'movement'] as const) {
      const { s, truth } = emptied(phase);
      const worth = runRestWorth(truth);
      expect(worth).toBeGreaterThan(0);
      expect(runRestWorth(s)).toBeCloseTo(worth, 6);
    }
  });

  it("solveRun picks the cheapest set that holds: Kessleroid for 2, not both ice for 5 (audit probes/cheapest-set.ts; fails with the review's mutation H20, the line 'set.cost >= best' removed)", () => {
    // remote1, innermost first: Kessleroid (rez 2), Palisade (rez 3), Palisade (outermost); all unrezzed. The Runner has
    // no breaker and $0 and approaches the outermost; the Corp at $20. Each of {Kessleroid} and {inner Palisade} holds alone
    const s0 = newGame(3);
    s0.runner.rig = { ...s0.runner.rig, programs: [], hardware: [], resources: [] };
    s0.corp.credits = 20;
    const kess = installIceForTest(s0, '35075', 'remote1', false);
    const pal = installIceForTest(s0, '30072', 'remote1', false);
    installIceForTest(s0, '30072', 'remote1', false);
    startRunnerTurn(s0);
    s0.runner.credits = 0;
    const s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    clearCaches();
    const ask = (opts: Parameters<typeof serverHold>[2]) => inCorp(s, () => serverHold(s, 'remote1', opts));
    expect(ask({ when: 'thisRun', mustRez: [kess], further: false, from: s.activeRun!.icePosition! - 2 }).holds).toBe(true);
    expect(ask({ when: 'thisRun', mustRez: [pal], further: false, from: s.activeRun!.icePosition! - 1 }).holds).toBe(true);
    expect(ask({ when: 'thisRun', mustRez: [], further: true })).toMatchObject({ holds: true, rez: [kess], rezCost: 2 });
  });
});

/**
 * V-C item 1 (found rows 72b, 73b; Jeff 2026-11-19 18:15Z "Build the in-run correction"; brief
 * stage-vc/item1-breaker-double-count/build/brief.md, Tests 2 to 6): the run term prices a program trash by the rig's
 * movement alone (promptChain.ts rigMove: the Corp-view board's movement as the program leaves is taken back out). Rules:
 * 1.14.5 (the Corp makes the choices of its ice's subroutines: Ballista's "or end the run" is the Corp's), 6.9.3c and
 * 9.8.7b-c (subroutines resolve in order), 6.1.4 (an ended run goes to its Run Ends Phase). Cards (src/data): Ballista
 * 30062 "[subroutine] Trash 1 installed program or end the run."; Palisade 30072 "While this ice is protecting a remote
 * server, it gets +2 strength. [subroutine] End the run."; Cleaver 30006 (fracter: barrier), Unity 30026 (decoder: code
 * gate); Mayfly 30032 "... When this run ends, trash this program."; Retribution 30065 "Play only if the Runner is
 * tagged. Trash 1 program or piece of hardware."; Read-Write Share 36022 "you may host 1 card from your grip facedown".
 */
describe("the run term's correction: a program trash priced by the rig's movement alone (V-C item 1)", () => {
  const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
  /** The pin's board (tests/exploitPins.test.ts, rez-toll.json: the Corp 8, Offworld Office out of HQ), `edit` places the ice. */
  const pinBoard = (edit: (s: GameState, mk: (code: string, rezzed?: boolean) => CardInstance, agenda: CardInstance) => void): GameState => {
    const s = structuredClone(JSON.parse(readFileSync(new URL('./fixtures/rez-toll.json', import.meta.url), 'utf8')).state as GameState);
    const agenda = s.corp.hq.find(c => cardDef(c).type_code === 'agenda')!;
    s.corp.hq = s.corp.hq.filter(c => c !== agenda);
    s.corp.servers.rd = { ...s.corp.servers.rd, ice: [] };
    s.corp.credits = 8;
    edit(s, (code, rezzed = true) => Object.assign(createCardInstance(s, code), { isRezzed: rezzed }), agenda);
    return s;
  };
  const addProgram = (s: GameState, code: string): CardInstance => {
    const c = Object.assign(createCardInstance(s, code), { isRezzed: true });
    s.runner.rig.programs.push(c);
    s.runner.memoryUnitsUsed += cardDef(c).memory_cost || 0;
    return c;
  };
  const isBallista = (s: GameState) => {
    const p = activePrompt(s);
    return !!p && p.side === 'corp' && 'source' in p && p.source.cardCode === '30062';
  };
  /** Plays the run (both Normal agents, as the batches) to the Corp's Ballista prompt. */
  const toBallista = (s0: GameState): GameState => {
    clearCaches();
    const g = new GameRunner(structuredClone(s0), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 200 && g.state.activeRun && !isBallista(g.state); i++) if (!g.step()) break;
    expect(isBallista(g.state)).toBe(true);
    return g.state;
  };
  /** Plays on from `s` with both Normal agents until the run ends: the points the Runner gained. */
  const stolenInRun = (s: GameState): number => {
    clearCaches();
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
    for (let i = 0; i < 300 && g.state.activeRun && !g.state.winner; i++) if (!g.step()) break;
    return g.state.runner.score - s.runner.score;
  };
  /** The answer's one-step board, and the same board with the programs it removed back in the rig (rigMove's `back`). */
  const boards = (s: GameState, a: GameAction) => {
    const after = executeAction(structuredClone(s), a);
    const left = new Set(after.runner.rig.programs.map(p => p.instanceId));
    const gone = s.runner.rig.programs.filter(p => !left.has(p.instanceId));
    const back: GameState = { ...after, runner: { ...after.runner, rig: { ...after.runner.rig, programs: [...after.runner.rig.programs, ...gone] } } };
    return { after, back, gone };
  };
  const answer = (s: GameState, id: string): GameAction => (getLegalActions(s, 'corp') as GameAction[]).find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId === id)!;

  it('deal 1601 T6, Ballista with Sang Kancil and Marjanah in the rig, an upgrade and a 2-point agenda in the root: ends the run (fails on beta b450b50: trashes Marjanah)', () => {
    // The board as the batch plays deal 1601 on beta b450b50 (scripts/stage-vc/run-term-once-fixtures.ts), decision #87
    expect(pick(corpMove(fixture('deal-1601-t6-30062')))).toBe('end');
  });

  // Red team S2 (adversarial/2026-11-19-run-term-once): a two-answer Ballista board cannot test a trash that keeps the
  // server held (the run term is silent when every answer reads "out", promptChain.ts runAnswer). Three answers: trashing
  // Cleaver keeps the Runner out at Palisade, trashing Unity lets it in, the end is out. The margin for Cleaver over the
  // end falls from 30.5 to 9.4 with the correction: the board shape to watch.
  it("three answers, Palisade inside Ballista, Cleaver and Unity at 8 credits: the Corp trashes Cleaver and nothing is stolen; the 'in' answer (Unity) still loses, though the correction raises its price (both)", { timeout: 60_000 }, () => {
    let cleaver!: CardInstance;
    let unity!: CardInstance;
    const s0 = pinBoard((s, mk, agenda) => {
      s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [mk('30072'), mk('30062')], root: [agenda] } as never;
      cleaver = s.runner.rig.programs.find(c => c.cardCode === '30006')!;
      unity = addProgram(s, '30026');
      s.runner.credits = 8;
      s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 1 };
    });
    const s = toBallista(s0);
    expect(pick(corpMove(s))).toBe(cleaver.instanceId);
    expect(stolenInRun(s)).toBe(0);
    // M2: the correction is signed. Under the re-counted run pace the Corp-view board rises as Unity leaves (+1.33; it fell
    // under the older pace), so rigMove is positive there; the Unity answer loses either way (the pick above)
    const { after, back } = boards(s, answer(s, unity.instanceId));
    expect(inCorp(s, () => corpBoardValue(after, 'corp') - corpBoardValue(back, 'corp'))).toBeGreaterThan(0);
  });

  // Red team M4: the correction keeps the board-blind rig term and drops the board's ice movement, so a trash's margin
  // shrinks as the wall of its type grows. Beta's margin over the end on these boards is 37 to 41, the correction's 7.9 to
  // 12.6 (2 to 5 Offworld Office of 7 cards in HQ); this is the smallest (5 of 7).
  it('a wall mirror: Ballista alone on HQ, Cleaver only, three more rezzed Palisades elsewhere, five Offworld Office of 7 cards in HQ: the Corp still trashes Cleaver (both)', () => {
    const s0 = pinBoard((s, mk, agenda) => {
      // HQ: the fixture's two Offworld Office, three more, and its Urtica Cipher and Whitespace
      const office = s.corp.hq.find(c => c.cardCode === '30067')!;
      s.corp.hq = [agenda, office, mk('30067', false), mk('30067', false), mk('30067', false), ...s.corp.hq.filter(c => c.cardCode === '30045' || c.cardCode === '30074')];
      s.corp.servers.hq = { ...s.corp.servers.hq, ice: [mk('30062')] };
      s.corp.servers.rd = { ...s.corp.servers.rd, ice: [mk('30072')] };
      s.corp.servers['remote-1'] = { ...s.corp.servers['remote-1'], ice: [mk('30072'), mk('30072')], root: [] };
      s.runner.credits = 5;
      s.activeRun = { ...s.activeRun!, server: 'hq', icePosition: 0 };
    });
    expect(s0.corp.hq.filter(c => c.cardCode === '30067')).toHaveLength(5);
    expect(s0.corp.hq).toHaveLength(7);
    const s = toBallista(s0);
    const cleaver = s.runner.rig.programs.find(c => c.cardCode === '30006')!;
    expect(pick(corpMove(s))).toBe(cleaver.instanceId);
  });

  // Red team M1: a program trashed when the run ends (Mayfly, Arissana Rocha Nahu) is gone on the "end the run" answer's
  // one-step board too (engine/runEnd.ts), so the correction reads it there as well, as the brief's rule says (every
  // program that left, whatever sent it). Here the end's price moves by 0.12 and the pick stays beta's.
  it("Mayfly used this run beside Cleaver, the Runner at 0: the Corp ends the run (beta's pick), and the end answer's board has Mayfly gone, so the correction reads it (both)", () => {
    let mayfly!: CardInstance;
    const s0 = pinBoard((s, mk, agenda) => {
      s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [mk('30062')], root: [agenda] } as never;
      mayfly = addProgram(s, '30032');
      s.runner.credits = 0;
      s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 0, trashAtRunEnd: [mayfly.instanceId] };
    });
    const s = toBallista(s0);
    expect(pick(corpMove(s))).toBe('end');
    expect(boards(s, answer(s, 'end')).gone.map(c => c.instanceId)).toEqual([mayfly.instanceId]);
    expect(stolenInRun(s)).toBe(0);
  });

  // Builder point 1: a program that leaves the rig without being trashed by the answer is in `gone` as well. Lethe 36051
  // "[subroutine] Add 1 installed Runner card to the grip." (a Corp choice, 1.14.5) returns a program to the grip.
  // Here Lethe sits outside Palisade: Cleaver to the grip keeps the Runner out at Palisade, the resource lets it in.
  it("Lethe outside Palisade, Cleaver and a resource: the Corp returns Cleaver to the grip, and that answer's board has Cleaver gone from the rig, so the correction reads it (both)", () => {
    const s0 = pinBoard((s, mk, agenda) => {
      s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [mk('30072'), mk('36051')], root: [agenda] } as never;
      s.runner.credits = 8;
      s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 1 };
    });
    clearCaches();
    const g = new GameRunner(structuredClone(s0), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
    const atGrip = (x: GameState) => {
      const p = activePrompt(x);
      return !!p && p.side === 'corp' && 'source' in p && p.source.cardCode === '36051' && p.source.step === 'grip';
    };
    for (let i = 0; i < 200 && g.state.activeRun && !atGrip(g.state); i++) if (!g.step()) break;
    const s = g.state;
    expect(atGrip(s)).toBe(true);
    const cleaver = s.runner.rig.programs.find(c => c.cardCode === '30006')!;
    expect(s.runner.rig.resources.length).toBeGreaterThan(0);
    const a = corpMove(s);
    expect(pick(a)).toEqual([cleaver.instanceId]);
    const { after, gone } = boards(s, a);
    expect(gone.map(c => c.instanceId)).toEqual([cleaver.instanceId]);
    expect(after.runner.grip.some(c => c.instanceId === cleaver.instanceId)).toBe(true);
  });

  it("the fallback is untouched: deal 1601 T22, Retribution (four programs): trashes Marjanah, beta's pick (decision #395)", () => {
    const s = fixture('deal-1601-t22-30065');
    expect(s.activeRun).toBeFalsy();
    expect([pick(corpMove(s))].flat().map(id => title(s, id))).toEqual(['30016']);
  });

  // THE DEBT (registry V5 and V22, docs/ai-priced-quantities.md): the correction is deleted only when BOTH guards fail.
  // With one failing, turn that guard into a plain statement of the fixed owner and keep the correction.
  it('guard, cause 2 (`or end the run`, src/ai/runs.ts): on the pin\'s board Ballista\'s own Corp-view worth rises when the last program leaves', () => {
    let ballista!: CardInstance;
    const s = pinBoard((st, mk, agenda) => {
      ballista = mk('30062');
      st.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [ballista], root: [agenda] } as never;
    });
    expect(s.runner.rig.programs.map(c => c.cardCode)).toEqual(['30006']);
    const without: GameState = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: [] } } };
    clearCaches();
    const now = inCorp(s, () => iceWorth(s, ballista, 'corp'));
    const gone = inCorp(without, () => iceWorth(without, ballista, 'corp'));
    expect(gone, "cause 2 is fixed at its owner (Ballista's 'or end the run' price no longer jumps with the last program). Delete the run term's correction (promptChain.ts rigMove) ONLY if the cause 1 guard fails too; otherwise turn this guard into a plain statement of the fixed owner").toBeGreaterThan(now);
  });

  it("guard, cause 1 (iceCost reads the rig, src/ai/iceValues.ts iceWorthOf): on deal 1601 T6 R&D's Palisade (no 'or end the run' ice) rises on the Corp's view when Marjanah, its fracter, leaves and Sang Kancil stays", () => {
    const s = fixture('deal-1601-t6-30062');
    const palisade = s.corp.servers.rd.ice.find(c => c.cardCode === '30072' && c.isRezzed)!;
    const marjanah = s.runner.rig.programs.find(c => c.cardCode === '30016')!;
    expect(palisade).toBeTruthy();
    const without: GameState = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: s.runner.rig.programs.filter(c => c !== marjanah) } } };
    expect(without.runner.rig.programs.length).toBeGreaterThan(0);
    clearCaches();
    const now = inCorp(s, () => iceWorth(s, palisade, 'corp'));
    const gone = inCorp(without, () => iceWorth(without, palisade, 'corp'));
    expect(gone, "cause 1 is fixed at its owner (an ice's worth no longer moves with the Runner's breakers that the rig's own value prices). Delete the run term's correction (promptChain.ts rigMove) ONLY if the cause 2 guard fails too; otherwise turn this guard into a plain statement of the fixed owner").toBeGreaterThan(now);
  });

  // Red team M6: the correction reads installed programs (public) and the Corp-view board only, never the grip, the stack or
  // a facedown Runner card. Its two inputs (corpBoardValue of the answer's board and of the board with the programs back)
  // and the Corp's pick are the same when those hidden cards are swapped.
  it('hidden information: with cards in the grip and the stack and Read-Write Share hosting two facedown cards, the correction\'s inputs and the pick are the same when the hidden cards are swapped', () => {
    const build = (swap: boolean) => {
      const s0 = pinBoard((s, mk, agenda) => {
        s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [mk('30072'), mk('30062')], root: [agenda] } as never;
        addProgram(s, '30026');
        const rws = addProgram(s, '36022');
        const hosted = swap ? ['30029', '30033'] : ['30021', '30027'];
        rws.hostedCards = hosted.map(code => Object.assign(createCardInstance(s, code), { hostedOnId: rws.instanceId }));
        if (swap) {
          // The grip's cards traded one for one with the stack's (codes that differ first), the stack reversed: the hidden
          // cards move, the deck list less what is public stays the same (the Corp may know it, RULE-HIDDEN-INFO: its steal
          // odds read it)
          const grip = [...s.runner.grip];
          const stack = [...s.runner.stack];
          for (let i = 0; i < grip.length; i++) {
            const k = stack.findIndex(x => x.cardCode !== grip[i].cardCode && !grip.some(g => g.cardCode === x.cardCode));
            if (k < 0) continue;
            [grip[i], stack[k]] = [stack[k], grip[i]];
          }
          s.runner.grip = grip;
          s.runner.stack = stack.reverse();
        }
        s.runner.credits = 8;
        s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 1 };
      });
      return toBallista(s0);
    };
    const [a, b] = [build(false), build(true)];
    expect(a.runner.grip.map(c => c.cardCode)).not.toEqual(b.runner.grip.map(c => c.cardCode));
    expect(a.runner.grip).toHaveLength(b.runner.grip.length);
    const inputs = (s: GameState) =>
      (getLegalActions(s, 'corp') as GameAction[])
        .filter(x => x.type === 'RESOLVE_PROMPT')
        .map(x => {
          const { after, back, gone } = boards(s, x);
          clearCaches();
          return gone.length ? inCorp(s, () => [corpBoardValue(after, 'corp'), corpBoardValue(back, 'corp')]) : null;
        });
    const ia = inputs(a);
    expect(ia.filter(Boolean).length).toBeGreaterThan(0);
    expect(inputs(b)).toEqual(ia);
    expect(pick(corpMove(b))).toEqual(pick(corpMove(a)));
  });
});
