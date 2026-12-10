import { describe, expect, it } from 'vitest';
import { AlarmTracker, type Alarm, type AlarmKind } from '../scripts/alarms';
import { MISPLAY_READING, MisplayWatch } from '../scripts/alarmsMisplay';
import type { LedgerSummary } from '../scripts/deckLedger';
import { GameAction, GameState, Prompt, createCardInstance } from '../src/core';
import { installIceForTest, newGame } from './helpers';

/**
 * The misplay scanner's alarms (scripts/alarmsMisplay.ts; misplay-scan/step0-design.md 3D rev 1). Each reads the engine
 * state and the action only, so each case hands the watch a before/after pair built by hand, the way the engine's
 * steps would, and checks what fires.
 */
const HANSEI = '30048'; // Hansei Review: trash a card from HQ, gain credits
const LUMINAL = '30036'; // agenda
const PALISADE = '30072'; // ice
const HEDGE = '30075'; // operation
const RED_TEAM = '30018'; // a Runner resource (any card naming a prompt source will do)

function watch() {
  const fired: Alarm[] = [];
  const w = new MisplayWatch((kind, turn, side, note, detail, data) => {
    const a: Alarm = { kind, turn, side, note, ...(detail ? { detail } : {}), ...(data ? { data } : {}) };
    fired.push(a);
    return a;
  });
  return { w, fired, of: (k: AlarmKind) => fired.filter(a => a.kind === k) };
}

/** A Corp-turn board on turn `turn` with `hq` card codes in HQ (R&D keeps the sample deck's cards). */
function corpBoard(turn: number, hq: string[] = []): GameState {
  const s = newGame();
  s.turnNumber = turn;
  s.activePlayer = 'corp';
  s.corp.clicks = 3;
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  // R&D of operations only, so a draw brings no agenda or ice into HQ
  s.corp.rd = Array.from({ length: 20 }, () => createCardInstance(s, HEDGE));
  return s;
}
const next = (s: GameState, edit: (n: GameState) => void) => {
  const n = structuredClone(s);
  edit(n);
  return n;
};
const effectPrompt = (s: GameState, side: 'corp' | 'runner', cardCode: string): Prompt =>
  ({ id: `p${s.nextPromptId}`, side, message: '', kind: 'effect_choice', options: [], source: { cardCode, instanceId: 'x', step: 's' } }) as Prompt;
/**
 * Moves the Corp to the Runner's turn and back (one engine step each way). `runnerTurn` gets the Runner's first board and
 * returns its last (stepping the watch itself for any step it plays); `edit` makes a plain end board.
 */
function roundTrip(w: MisplayWatch, s: GameState, runnerTurn: (r: GameState) => GameState = r => r): GameState {
  const r = next(s, n => {
    n.activePlayer = 'runner';
    n.runner.clicks = 4;
    n.runsThisTurn = [];
  });
  w.step(s, r, { type: 'END_TURN', player: 'corp' } as GameAction);
  const end = runnerTurn(r);
  const c = next(end, n => {
    n.activePlayer = 'corp';
    n.turnNumber++;
    n.runsThisTurn = [];
  });
  w.step(end, c, { type: 'END_TURN', player: 'runner' } as GameAction);
  return c;
}

describe('Corp draw and HQ alarms', () => {
  it("'Corp drew from thin R&D': an optional draw leaving R&D under the reading rule, named by its source; once a turn", () => {
    const { w, of } = watch();
    const s = corpBoard(9);
    s.corp.rd = s.corp.rd.slice(0, MISPLAY_READING.thinRd);
    const a = next(s, n => n.corp.hq.push(n.corp.rd.shift()!));
    w.step(s, a, { type: 'DRAW_CARD', player: 'corp' });
    const b = next(a, n => n.corp.hq.push(n.corp.rd.shift()!));
    w.step(a, b, { type: 'DRAW_CARD', player: 'corp' });
    expect(of('Corp drew from thin R&D')).toEqual([{ kind: 'Corp drew from thin R&D', turn: 9, side: 'corp', note: `click draw drew 1, R&D now ${MISPLAY_READING.thinRd - 1}`, detail: 'click draw' }]);
  });

  it('a draw that leaves R&D at the reading rule does not fire', () => {
    const { w, of } = watch();
    const s = corpBoard(9);
    s.corp.rd = s.corp.rd.slice(0, MISPLAY_READING.thinRd + 1);
    w.step(s, next(s, n => n.corp.hq.push(n.corp.rd.shift()!)), { type: 'DRAW_CARD', player: 'corp' });
    expect(of('Corp drew from thin R&D')).toEqual([]);
  });

  it("an agenda trashed from HQ by the Corp's own card, with a non-agenda beside it: thrown away and trashed (detail agenda)", () => {
    const { w, fired } = watch();
    const s = corpBoard(5, [LUMINAL, HEDGE]);
    s.pendingPrompts = [effectPrompt(s, 'corp', HANSEI)];
    const agenda = s.corp.hq[0];
    const after = next(s, n => {
      n.corp.archives.faceUp.push(n.corp.hq.shift()!);
      n.pendingPrompts = [];
    });
    w.step(s, after, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_cards', cardInstanceIds: [agenda.instanceId] } });
    // thrown away is read as the Runner's turn begins, the agenda still in Archives
    roundTrip(w, after);
    expect(fired.map(a => [a.kind, a.turn, a.detail])).toEqual([
      ['Corp trashed own card from HQ', 5, 'agenda'],
      ['Corp agenda thrown away', 5, 'Hansei Review (answer)'],
    ]);
  });

  it('an agenda that leaves Archives again before the Runner\'s turn (shuffled into R&D) is not thrown away', () => {
    const { w, of } = watch();
    const s = corpBoard(5, [LUMINAL, HEDGE]);
    s.pendingPrompts = [effectPrompt(s, 'corp', HANSEI)];
    const agenda = s.corp.hq[0];
    const after = next(s, n => {
      n.corp.archives.faceUp.push(n.corp.hq.shift()!);
      n.pendingPrompts = [];
    });
    w.step(s, after, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_cards', cardInstanceIds: [agenda.instanceId] } });
    const shuffled = next(after, n => n.corp.rd.push(n.corp.archives.faceUp.pop()!));
    w.step(after, shuffled, { type: 'USE_ABILITY', player: 'corp', cardInstanceId: 'none', abilityIndex: 0 });
    roundTrip(w, shuffled);
    expect(of('Corp agenda thrown away')).toEqual([]);
  });

  it("ice trashed from HQ with no iced remote is 'ice, no iced remote'; with one it is 'ice'", () => {
    for (const iced of [false, true]) {
      const { w, of } = watch();
      const s = corpBoard(5, [PALISADE, HEDGE]);
      if (iced) installIceForTest(s, PALISADE, 'remote-1');
      w.step(s, next(s, n => n.corp.archives.faceUp.push(n.corp.hq.shift()!)), { type: 'USE_ABILITY', player: 'corp', cardInstanceId: 'none', abilityIndex: 0 });
      expect(of('Corp trashed own card from HQ').map(a => a.detail)).toEqual([iced ? 'ice' : 'ice, no iced remote']);
    }
  });

  it('a played operation, a Runner action and a step in a run are not the Corp trashing from HQ', () => {
    const { w, fired } = watch();
    const s = corpBoard(5, [HEDGE, LUMINAL]);
    w.step(s, next(s, n => n.corp.archives.faceUp.push(n.corp.hq.shift()!)), { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: s.corp.hq[0].instanceId });
    const t = corpBoard(5, [LUMINAL, HEDGE]);
    w.step(t, next(t, n => n.corp.archives.faceUp.push(n.corp.hq.shift()!)), { type: 'PASS', player: 'runner' } as GameAction);
    expect(fired).toEqual([]);
  });

  it("'Corp drew into discard': optional draws in a turn ending with a hand-size discard; the discard itself is no HQ trash", () => {
    const { w, fired } = watch();
    const s = corpBoard(7, [HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    w.step(s, s, undefined); // the turn's first step
    const a = next(s, n => n.corp.hq.push(n.corp.rd.shift()!, n.corp.rd.shift()!));
    w.step(s, a, { type: 'USE_ABILITY', player: 'corp', cardInstanceId: 'none', abilityIndex: 0 });
    const d = next(a, n => (n.pendingPrompts = [{ id: 'd1', side: 'corp', message: '', kind: 'discard', count: 2 } as Prompt]));
    const after = next(d, n => {
      n.corp.archives.faceDown.push(n.corp.hq.shift()!, n.corp.hq.shift()!);
      n.pendingPrompts = [];
    });
    w.step(d, after, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: 'd1', choice: { kind: 'discard', cardInstanceIds: [] } });
    roundTrip(w, after);
    expect(fired.map(f => [f.kind, f.note])).toEqual([['Corp drew into discard', 'drew 2 (use_ability 2), discarded 2 at hand size']]);
  });

  it("an agenda discarded at hand size while HQ held a non-agenda is 'Corp agenda thrown away'", () => {
    const { w, of } = watch();
    const s = corpBoard(7, [LUMINAL, HEDGE]);
    s.pendingPrompts = [{ id: 'd1', side: 'corp', message: '', kind: 'discard', count: 1 } as Prompt];
    const after = next(s, n => n.corp.archives.faceDown.push(n.corp.hq.shift()!));
    w.step(s, after, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: 'd1', choice: { kind: 'discard', cardInstanceIds: [] } });
    w.done(after);
    expect(of('Corp agenda thrown away').map(a => a.detail)).toEqual(['hand-size discard']);
    expect(of('Corp trashed own card from HQ')).toEqual([]);
  });

  it('a hand-size discard: agendas past the non-agendas HQ held are forced (no alarm); an agenda chosen over a non-agenda fires', () => {
    const discard = (hq: string[], out: number[]) => {
      const { w, of } = watch();
      const s = corpBoard(7, hq);
      s.pendingPrompts = [{ id: 'd1', side: 'corp', message: '', kind: 'discard', count: out.length } as Prompt];
      const ids = out.map(i => s.corp.hq[i].instanceId);
      const after = next(s, n => {
        n.corp.archives.faceDown.push(...n.corp.hq.filter(c => ids.includes(c.instanceId)));
        n.corp.hq = n.corp.hq.filter(c => !ids.includes(c.instanceId));
        n.pendingPrompts = [];
      });
      w.step(s, after, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: 'd1', choice: { kind: 'discard', cardInstanceIds: ids } });
      w.done(after);
      return of('Corp agenda thrown away');
    };
    // 3 agendas, 1 Hedge Fund, discard 2: Hedge Fund and one agenda is the best; 1 agenda forced
    expect(discard([LUMINAL, LUMINAL, LUMINAL, HEDGE], [0, 3])).toEqual([]);
    const two = discard([LUMINAL, LUMINAL, LUMINAL, HEDGE], [0, 1]);
    expect(two.map(a => a.note)).toEqual(['Luminal Transubstantiation, Luminal Transubstantiation to Archives by hand-size discard: 2 card(s) left HQ with 1 non-agenda(s) in it, 1 agenda(s) forced']);
  });

  it('a card trashing itself from HQ as its cost (the acting card) is neither thrown away nor trashed by the Corp', () => {
    const { w, fired } = watch();
    const s = corpBoard(5, [LUMINAL, HEDGE]);
    w.step(s, next(s, n => n.corp.archives.faceUp.push(n.corp.hq.shift()!)), { type: 'USE_ABILITY', player: 'corp', cardInstanceId: s.corp.hq[0].instanceId, abilityIndex: 0 });
    expect(fired).toEqual([]);
  });

  it("'Corp decked': at the end, the last turns' R&D sizes and draws, detail the biggest source past the turn-start draw", () => {
    const { w, of } = watch();
    let s = corpBoard(3, [LUMINAL]);
    s.corp.rd = s.corp.rd.slice(0, 4);
    for (let t = 0; t < 2; t++) {
      const drawn = next(s, n => {
        n.corp.hq.push(n.corp.rd.shift()!);
        n.corp.clicks--;
      });
      w.step(s, drawn, { type: 'DRAW_CARD', player: 'corp' });
      s = roundTrip(w, drawn);
    }
    const end = next(s, n => {
      n.corp.rd = [];
      n.winner = 'runner';
      n.winReason = 'Corp decked out (R&D is empty)';
    });
    w.done(end);
    const [a] = of('Corp decked');
    expect(a.detail).toBe('click draw');
    expect(a.note).toBe('1 agenda(s) in HQ; on the clock from T4 at 0-0; R&D at turn start: T3 4, T4 3, T5 2; draws in those turns: click draw 2');
    // the whole game's ledger: R&D 4 -> 3 is a drain of 1 a turn, so T4's 3 cards are CLOCK_TURNS turns: on the clock
    const ledger = a.data as LedgerSummary;
    expect(ledger.out).toEqual({ 'drawn: click draw': 2 });
    expect(ledger.rounds.map(r => [r.turn, r.rd, r.clicks])).toEqual([[3, 4, { draw: 1 }], [4, 3, { draw: 1 }], [5, 2, {}]]);
    expect([ledger.clockTurn, ledger.clicksAfterClock, ledger.agendasInHqAtEnd, ledger.turnsAgendaNoIcedRemote]).toEqual([4, { draw: 1 }, 1, 3]);
    expect([ledger.halfTurn, ledger.halfScore]).toEqual([5, [0, 0]]);
  });

  it("'no iced remote': from the reading rule's turn with an agenda in HQ, once a game; detail says if ice was in HQ", () => {
    const { w, of } = watch();
    let s = corpBoard(MISPLAY_READING.icedRemoteTurn - 1, [LUMINAL, PALISADE]);
    w.step(s, s, undefined);
    s = roundTrip(w, s);
    roundTrip(w, s);
    expect(of('no iced remote').map(a => [a.turn, a.detail])).toEqual([[MISPLAY_READING.icedRemoteTurn, 'ice in HQ']]);
  });

  it("'Corp held agendas': once, at the reading rule's count of turns begun with an agenda, an iced remote and money that advanced no agenda", () => {
    const { w, of } = watch();
    let s = corpBoard(2, [LUMINAL]);
    s.corp.credits = 9;
    installIceForTest(s, PALISADE, 'remote-1');
    w.step(s, s, undefined);
    for (let t = 0; t < MISPLAY_READING.stallTurns + 2; t++) {
      // the second turn advances a card: not a stall turn
      if (t === 1) {
        const adv = next(s, n => n.corp.clicks--);
        w.step(s, adv, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: 'x' } as GameAction);
        s = adv;
      }
      s = roundTrip(w, s);
    }
    expect(of('Corp held agendas').map(a => a.turn)).toEqual([2 + MISPLAY_READING.stallTurns]);
  });

  it("'Corp idle' after the reading rule's turns with no install, advance or score on idle money; 'credits floating' after its turns", () => {
    const { w, of } = watch();
    let s = corpBoard(2);
    s.corp.credits = MISPLAY_READING.floatCredits;
    w.step(s, s, undefined);
    for (let t = 0; t < MISPLAY_READING.floatTurns; t++) s = roundTrip(w, s);
    expect(of('Corp idle').map(a => a.turn)).toEqual([2]);
    expect(of('credits floating').filter(a => a.side === 'corp').map(a => a.turn)).toEqual([2]);
  });
});

describe('Runner alarms', () => {
  /** Runner turns on an empty board: the Corp idles, the Runner's turn edited by `turn` (k counts from 0). */
  function runnerTurns(n: number, setup: (s: GameState) => void, turn: (r: GameState, k: number) => void) {
    const { w, of } = watch();
    let s = corpBoard(2);
    s.corp.credits = 0;
    setup(s);
    w.step(s, s, undefined);
    for (let k = 0; k < n; k++) s = roundTrip(w, s, r => next(r, e => turn(e, k)));
    return of;
  }

  it("'Runner idle': the reading rule's turns with no run or install and credits not falling; a run resets it", () => {
    const of = runnerTurns(MISPLAY_READING.idleTurns, s => (s.runner.credits = 5), () => {});
    expect(of('Runner idle').map(a => [a.turn, a.detail])).toEqual([[2, 'HQ and R&D have no rezzed ice']]);
    const ran = runnerTurns(MISPLAY_READING.idleTurns, s => (s.runner.credits = 5), (r, k) => (r.runsThisTurn = k === 1 ? [{ server: 'hq', successful: false }] : []));
    expect(ran('Runner idle')).toEqual([]);
  });

  it("'tag kept': turns ended tagged though each began with a click and the credits to clear one; poor turns don't count", () => {
    const of = runnerTurns(MISPLAY_READING.tagKeptTurns, s => ((s.runner.tags = 1), (s.runner.credits = 2)), () => {});
    expect(of('tag kept').map(a => a.turn)).toEqual([2]);
    const poor = runnerTurns(MISPLAY_READING.tagKeptTurns, s => ((s.runner.tags = 1), (s.runner.credits = 1)), () => {});
    expect(poor('tag kept')).toEqual([]);
  });

  it("'hosted credits idle': the reading rule's credits on Runner cards, unspent for its turns, detail the card", () => {
    const of = runnerTurns(
      MISPLAY_READING.hostedTurns,
      s => {
        const c = createCardInstance(s, RED_TEAM);
        c.tokens.credit = MISPLAY_READING.hostedCredits;
        s.runner.rig.resources.push(c);
      },
      () => {},
    );
    expect(of('hosted credits idle').map(a => a.detail)).toEqual(['Red Team']);
  });

  it("'tag churn': a tag taken by a Runner prompt answer and one removed on the next Runner turn, the reading rule's times", () => {
    const { w, of } = watch();
    let s = corpBoard(2);
    w.step(s, s, undefined);
    for (let k = 0; k < MISPLAY_READING.churnTimes + 1; k++) {
      s = roundTrip(w, s, first => {
        let r = first;
        // the start of the Runner's turn: remove last turn's tag
        if (r.runner.tags > 0) {
          const removed = next(r, n => n.runner.tags--);
          w.step(r, removed, { type: 'REMOVE_TAG', player: 'runner' });
          r = removed;
        }
        // the end of the Runner's turn: take a tag by choice
        const asked = next(r, n => (n.pendingPrompts = [effectPrompt(n, 'runner', RED_TEAM)]));
        const took = next(asked, n => {
          n.runner.tags++;
          n.pendingPrompts = [];
        });
        w.step(asked, took, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: asked.pendingPrompts[0].id, choice: { kind: 'effect_choice', optionId: 'tag' } });
        return took;
      });
    }
    const churn = of('tag churn');
    expect(churn.map(a => a.detail)).toEqual(['Red Team (answer)']);
    expect(churn[0].note).toBe(`${MISPLAY_READING.churnTimes} times a tag taken by choice was removed on the next turn (Red Team (answer) ${MISPLAY_READING.churnTimes})`);
  });

  it("'paid then ended': an 'unless pays' answer during an encounter, then the same ice ends the run; a jack out does not count", () => {
    for (const jack of [false, true]) {
      const { w, of } = watch();
      const s = corpBoard(4);
      s.activePlayer = 'runner';
      const ice = installIceForTest(s, PALISADE, 'hq');
      s.runner.credits = 5;
      s.activeRun = { server: 'hq', encounter: { iceId: ice, broken: [false], boosts: {}, resolvingIndex: 0, iceStrengthModifier: 0 } } as unknown as GameState['activeRun'];
      s.pendingPrompts = [effectPrompt(s, 'runner', PALISADE)];
      const paid = next(s, n => {
        n.runner.credits -= 2;
        n.pendingPrompts = [];
      });
      w.step(s, paid, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_choice', optionId: 'pay' } });
      const ended = next(paid, n => {
        n.activeRun = null;
        n.runsThisTurn = [{ server: 'hq', successful: false }];
      });
      w.step(paid, ended, jack ? { type: 'JACK_OUT', player: 'runner' } : { type: 'CONTINUE_RUN', player: 'runner' });
      expect(of('paid then ended').map(a => a.note)).toEqual(jack ? [] : ['paid 2 to Palisade, then it ended the run; had 5 (pool + hosted)']);
    }
  });
});

describe('AlarmTracker carries the misplay alarms', () => {
  it("fires them into its own list (a decked game's done())", () => {
    const t = new AlarmTracker(() => 0, false);
    const s = corpBoard(3);
    t.step(s, s, undefined);
    t.done(next(s, n => ((n.winner = 'runner'), (n.winReason = 'Corp decked out (R&D is empty)'))));
    expect(t.alarms.map(a => a.kind)).toEqual(['Corp decked']);
  });

  it("'plan vs engine' only while the replay's judge hook is set (scripts/scan/judgeHook.ts); unset, nothing is judged", () => {
    const g = globalThis as { __scanJudge?: unknown };
    const s = corpBoard(3);
    const without = new AlarmTracker(() => 0, false);
    without.step(s, s, undefined);
    expect(without.alarms).toEqual([]);
    g.__scanJudge = () => [{ turn: 3, server: 'hq', kind: 'breach', diffs: ['pool: 3 -> 2'], gaps: [], filed: 'unfiled', ice: ['Palisade'] }];
    try {
      const t = new AlarmTracker(() => 0, false);
      t.step(s, s, undefined);
      expect(t.alarms.map(a => [a.kind, a.detail, a.note])).toEqual([['plan vs engine', 'unfiled', 'run on hq [Palisade] ended breach: pool: 3 -> 2']]);
    } finally {
      delete g.__scanJudge;
    }
  });
});
