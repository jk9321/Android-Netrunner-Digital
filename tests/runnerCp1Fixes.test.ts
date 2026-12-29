/**
 * R-C1 CP1 fix round (brief netrunner-ai/runner-rework/briefs/rc1-cp1-fix-round.md; audit
 * audits/2026-11-30-rc1-cp1/report.md): F1 AI-W2-TOLL-STEP-PAYS, F2 AI-WALK-JACK-AT-SERVER, F3 AI-W2-OUTCOME-HOSTED-FREE,
 * F4 AI-V3-MEMO-KEYS-MISS-FUND. Each pin is red on beta d7ff4ec (its twin, where it has one, passes there too).
 *
 * Rules: 6.9.4 (the Movement Phase: 6.9.4c the jack-out window, 6.9.4g the approach to the server and its "whenever the
 * Runner approaches" abilities), 6.1.5b (with no ice, the Runner may jack out before approaching the server), 10.6.3a-b
 * (run-only credits go back as the run ends; hosted credits stay on their card).
 *
 * Manegarm Skunkworks (30042): "Whenever the Runner approaches this server, end the run unless they either spend [click]
 * [click] or pay 5[credit]." Regolith Mining License (30071): trash 3. Palisade (30072). Methuselah (36020, Console -
 * Stealth): "You can spend hosted credits during runs."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { counterWorth, countersWorth } from '../src/ai/counterValues';
import { inRunOptions, walkPromptStep } from '../src/ai/runner/inRun';
import { translate } from '../src/ai/runner/walkTranslate';
import { runOutcome, runWorth } from '../src/ai/runner/read';
import { paidBoard } from '../src/ai/runnerAI';
import { endKey, runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { breachMemoKey, endParts, outsidePrice, type BreachMemo, type EndBoard } from '../src/ai/runner/walkWorth';
import { giveCard, installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const MANEGARM = '30042', REGOLITH = '30071', PALISADE = '30072', METHUSELAH = '36020', TITHE_ICE = '30073', ANTHILL = '35072';

/** remote-9: (an unrezzed Palisade,) a rezzed Manegarm Skunkworks and a rezzed Regolith (`loaded` credits on it); the Runner at `credits`, 2 clicks. */
function board(credits: number, loaded: number, ice: boolean, asset = REGOLITH): GameState {
  const s = newGame();
  if (ice) installIceForTest(s, PALISADE, 'remote-9', false);
  installCorpForTest(s, MANEGARM, 'remote-9', true);
  const reg = installCorpForTest(s, asset, 'remote-9', true);
  if (loaded) s.corp.servers['remote-9'].root.find(c => c.instanceId === reg)!.tokens.credit = loaded;
  startRunnerTurn(s);
  s.runner.clicks = 2;
  s.runner.credits = credits;
  // Its own game id: decklist caches are keyed by the id, and some margins here are thin (the CP1 audit's unverified note)
  s.id = `cp1-fixes-${credits}-${loaded}-${ice}`;
  return s;
}

/** The run on remote-9 begun and driven with plain CONTINUE_RUN (the Corp passing: Palisade stays unrezzed) until `until`. */
function drive(s: GameState, until: (x: GameState) => boolean): GameState {
  let at = executeAction(structuredClone(s), { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-9' });
  for (let k = 0; k < 30; k++) {
    if (until(at)) return at;
    const go = getLegalActions(at, 'runner').find(a => a.type === 'CONTINUE_RUN') ?? getLegalActions(at, 'corp').find(a => a.type === 'PASS');
    if (!go) break;
    at = executeAction(at, go);
  }
  throw new Error('the run did not reach the asked point');
}
const atToll = (x: GameState) => {
  const p = activePrompt(x);
  return !!p && 'source' in p && p.source.cardCode === MANEGARM;
};
const toToll = (credits: number, loaded: number, ice: boolean) => drive(board(credits, loaded, ice), atToll);
const optionOf = (a: GameAction | undefined) => (a?.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : a?.type);
const agentAnswer = (s: GameState) => optionOf(createAgent('runner', 'normal').chooseAction(structuredClone(s)));

describe('F1, a paid answer never takes a toll as itself (AI-W2-TOLL-STEP-PAYS)', () => {
  it('setup: past an unrezzed Palisade, the Manegarm prompt at 1 click and 7 credits offers pay or end, and the walk lets the run end', () => {
    const s = toToll(7, 0, true);
    const p = activePrompt(s)!;
    expect(p.kind === 'effect_choice' && p.options.map(o => o.id)).toEqual(['pay', 'end']);
    expect([s.runner.clicks, s.runner.credits, s.corp.servers['remote-9'].ice[0].isRezzed]).toEqual([1, 7, false]);
    const a = inDecision(s, 'runner', () => runLine(s, 'remote-9'));
    expect(a.line).toEqual([{ kind: 'toll', ice: 'remote-9^0', answer: 'toll' }]);
  });

  it('the agent ends the run at 7 credits (paying leaves 2: nothing it can then trash), Regolith empty or loaded', () => {
    expect(agentAnswer(toToll(7, 0, true))).toBe('end');
    expect(agentAnswer(toToll(7, 15, true))).toBe('end');
  });

  it('Manegarm alone (nothing to access: "pay" simulated plays through a quiet breach and ends the run too) at 5 and 7 credits: the agent ends', () => {
    for (const credits of [5, 7]) {
      const s = board(credits, 0, false);
      s.corp.servers['remote-9'].root = s.corp.servers['remote-9'].root.filter(c => c.cardCode === MANEGARM);
      const at = drive(s, atToll);
      expect(activePrompt(at)!.kind === 'effect_choice' && (activePrompt(at) as { options: { id: string }[] }).options.map(o => o.id)).toEqual(['pay', 'end']);
      expect(inDecision(at, 'runner', () => runLine(at, 'remote-9')).line).toEqual([{ kind: 'toll', ice: 'remote-9^0', answer: 'toll' }]);
      expect(agentAnswer(at), `${credits} credits`).toBe('end');
    }
  });

  // Learned round 1 part 7 (pin-gate triage D #36): under the Runner's shipped round 1 table the Runner will not spend half
  // its money on the toll to trash Regolith at 10 credits (payoutRisk is up, so the Corp's hosted credits are discounted
  // more: defensible at this purse, watch it in human games). The pin is the agreement: the walk takes the toll's end and
  // so does the agent (round 0: both paid)
  it('twin: at 10 credits paying leaves 5 and Regolith (15 loaded): the walk and the agent agree (both end under round 1)', () => {
    const s = toToll(10, 15, true);
    expect(inDecision(s, 'runner', () => runLine(s, 'remote-9')).line).toEqual([{ kind: 'toll', ice: 'remote-9^0', answer: 'toll' }]);
    expect(agentAnswer(s)).toBe('end');
  });
});

describe('F1, the toll step fits exactly what each toll does (brief Rev 1 S2): Seraph\'s loss, Jaguarundi\'s tag', () => {
  const SERAPH = '34118', JAGUARUNDI = '34035';
  /** `code` rezzed on HQ; the Runner at `credits` with `grip` cards; the Corp at `score` points (Jaguarundi's threat). */
  function encounter(code: string, grip: number, credits: number, score = 0): { at: GameState; ice: string; agent: ReturnType<typeof createAgent> } {
    const s = newGame();
    const ice = installIceForTest(s, code, 'hq', true);
    startRunnerTurn(s);
    s.corp.score = score;
    s.runner.grip = s.runner.grip.slice(0, grip);
    s.runner.credits = credits;
    // The agent plays the run (its line held at the approach, as in play) up to the ice's encounter prompt
    const agent = createAgent('runner', 'normal');
    let at = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    for (let k = 0; k < 20; k++) {
      const p = activePrompt(at);
      if (p && p.side === 'runner' && 'source' in p && p.source.instanceId === ice) return { at, ice, agent };
      const a = getLegalActions(at, 'runner').length ? agent.chooseAction(at) : getLegalActions(at, 'corp').find(x => x.type === 'PASS');
      if (!a) break;
      at = executeAction(at, a);
    }
    throw new Error('no encounter prompt');
  }
  const tollStep = (at: GameState, ice: string) =>
    inDecision(at, 'runner', () => translate(at, getLegalActions(at, 'runner'), { line: [{ kind: 'toll', ice, answer: 'toll' }], rig: [], plans: {} }));

  it('Seraph at grip 1 (2 net damage would flatline, 10.4.4): the line takes the loss and the Runner loses 3, never the net damage', () => {
    const { at, ice, agent } = encounter(SERAPH, 1, 5);
    expect(activePrompt(at)!.kind === 'effect_choice' && (activePrompt(at) as { options: { id: string }[] }).options.map(o => o.id)).toEqual(['credits', 'net', 'tag']);
    const t = tollStep(at, ice);
    expect([optionOf(t?.action), t?.step?.kind]).toEqual(['credits', 'toll']);
    expect(optionOf(agent.chooseAction(structuredClone(at)))).toBe('credits');
  });

  it('Jaguarundi at threat 4: the toll taken as itself is the tag (an answer fits it, so the old chain is not asked)', () => {
    const { at, ice, agent } = encounter(JAGUARUNDI, 3, 5, 4);
    expect(activePrompt(at)!.kind === 'effect_choice' && (activePrompt(at) as { options: { id: string }[] }).options.map(o => o.id)).toEqual(['click', 'tag']);
    const t = tollStep(at, ice);
    expect([optionOf(t?.action), t?.step?.kind]).toEqual(['tag', 'toll']);
    expect(optionOf(agent.chooseAction(structuredClone(at)))).toBe('tag');
  });
});

describe('F2, no jack-out once the approach to the server has begun (AI-WALK-JACK-AT-SERVER; rules 6.9.4c, 6.9.4g, 6.1.5b)', () => {
  for (const credits of [7, 8]) {
    it(`no ice, at the Manegarm prompt with ${credits} credits (Regolith loaded): the line has no jack, and the walk answers the prompt itself`, () => {
      const s = toToll(credits, 15, false);
      const a = inDecision(s, 'runner', () => runLine(s, 'remote-9'));
      expect(a.refused).toBeUndefined();
      expect(a.line.some(x => x.kind === 'jack')).toBe(false);
      // The translator has a step for it, so the old prompt chain (runner/core.ts: walkPromptStep ?? ctx.prompt) is not asked
      const step = inDecision(s, 'runner', () => walkPromptStep(s, undefined));
      expect(step?.type).toBe('RESOLVE_PROMPT');
      // The answer is the line's own toll step (at 8 credits the margin is thin, so which one is the walk's call)
      const toll = a.line.find(x => x.kind === 'toll');
      expect(toll && toll.kind === 'toll' && toll.answer).toBe(optionOf(step) === 'end' ? 'toll' : 'credits');
      if (credits === 7) expect(optionOf(step)).toBe('end');
    });
  }

  it('twin (6.1.5b kept): the same server asked before the approach, from the main phase and from the run\'s Movement Phase, may jack out', () => {
    const s = board(7, 0, false);
    expect(inDecision(s, 'runner', () => runLine(s, 'remote-9')).line).toEqual([{ kind: 'jack', after: 'remote-9' }]);
    const mv = drive(s, x => x.activeRun?.phase === 'movement');
    expect(getLegalActions(mv, 'runner').some(a => a.type === 'JACK_OUT')).toBe(true);
    expect(inDecision(mv, 'runner', () => runLine(mv, 'remote-9')).line).toEqual([{ kind: 'jack', after: 'remote-9' }]);
  });
});

describe('F3, the playout takes the credits a run spends from cards off those cards (AI-W2-OUTCOME-HOSTED-FREE; ruling 10:22Z)', () => {
  /** The audit's board with a full Anthill for its Regolith (which no longer pays for the toll and the trash at this bank): no ice, Manegarm rezzed; Methuselah with 5 hosted credits; pool 3, 2 clicks. */
  function methuselah(): GameState {
    const s = board(3, 8, false, ANTHILL);
    const m = createCardInstance(s, METHUSELAH);
    m.isRezzed = true;
    m.tokens.credit = 5;
    s.runner.rig.hardware.push(m);
    return s;
  }
  const meth = (s: GameState) => s.runner.rig.hardware.find(c => c.cardCode === METHUSELAH)!;

  it('setup: the walk pays the toll from Methuselah\'s 5 (a stealth card\'s credits) and breaches with the pool untouched', () => {
    const s = methuselah();
    const a = inDecision(s, 'runner', () => runLine(s, 'remote-9'));
    expect(a.line).toEqual([{ kind: 'toll', ice: 'remote-9^0', answer: 'credits' }]);
    expect(a.end).toMatchObject({ kind: 'breach', pool: 3, stealth: 0 });
    expect(a.startCards).toEqual({ hosted: 0, stealth: 5, programs: 0 });
  });

  it('runOutcome\'s board holds Methuselah 5 credits fewer, so the leaf prices them once; the worth gives back the money the board carries', () => {
    const s = methuselah();
    const a = inDecision(s, 'runner', () => runLine(s, 'remote-9'));
    const out = inDecision(s, 'runner', () => runOutcome(s, 'remote-9'))!;
    expect(meth(out.after).tokens.credit).toBe(0);
    expect(out.after.runner.credits).toBe(3);
    // Every part the board carries is given back, nothing kept for credits it could not write (one price, the leaf's).
    // R-146 (ruling 15:10Z): the money part is the pool's alone; Methuselah's 5 are priced with the counters, at its
    // counterWorth, and given back with them (the leaf prices the card)
    expect(out.worth).toBeCloseTo(a.worth + a.parts!.money + a.parts!.counters, 9);
    expect(a.parts!.counters).toBeCloseTo(5 * inDecision(s, 'runner', () => counterWorth(s, meth(s), 'credit')), 9);
    // The leaf's price of the 5 credits the run spent: a loss the board now shows (it read as free before the fix)
    expect(inDecision(s, 'runner', () => countersWorth(s, meth(s), 'credit'))).toBeGreaterThan(0);
  });
});

describe('F4, the end-board and breach memo keys carry the purse\'s parts apart (AI-V3-MEMO-KEYS-MISS-FUND)', () => {
  /** Regolith (15 loaded, trash 3) rezzed alone in remote1, pool 4, 3 clicks (V3's P3 board). */
  function regolith(): GameState {
    const s = newGame(3);
    startRunnerTurn(s);
    s.turnNumber = 7;
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 4;
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[0].tokens = { credit: 15 };
    return s;
  }
  const end = (s: GameState, over: Partial<EndBoard>): EndBoard => ({
    kind: 'breach', pool: s.runner.credits, clicks: 2, fund: 0, hosted: 0, stealth: 0, programs: 0, grip: s.runner.grip.length, damage: 0, core: 0, discard: 0,
    tags: 0, virus: [], power: [], gone: [], bounced: [], noSteal: false, labels: [], corp: s.corp.credits, up: [], ...over,
  });

  it('the breach asked with 2 hosted credits then a fund of 2 on one board is computed twice and differs (the fund pays first, free)', () => {
    const s = regolith();
    const [hosted, fund, memo] = inDecision(s, 'runner', () => {
      const q = gatherRun(s, 'remote1');
      if (typeof q === 'string') throw new Error(q);
      const outside = outsidePrice(s, q, {});
      const breaches: BreachMemo = new Map();
      const ask = (e: EndBoard) => endParts(s, q, {}, outside, s.runner.credits, e, 0, breaches).breach;
      return [ask(end(s, { hosted: 2 })), ask(end(s, { fund: 2 })), breaches];
    });
    expect(memo.size).toBe(2);
    expect(fund).toBeGreaterThan(hosted);
  });

  it('guard: each purse field (pool, fund, hosted, stealth, clicks) changes both keys', () => {
    const s = regolith();
    const base = end(s, {});
    for (const f of ['pool', 'fund', 'hosted', 'stealth', 'clicks'] as const) {
      const moved = { ...base, [f]: base[f] + 1 };
      expect(endKey(moved), f).not.toBe(endKey(base));
      expect(breachMemoKey(moved), f).not.toBe(breachMemoKey(base));
    }
  });

  it('guard (behaviour): any end-board field that moves the worth moves endKey, and any that moves the breach moves breachMemoKey', () => {
    const s = regolith();
    inDecision(s, 'runner', () => {
      const q = gatherRun(s, 'remote1');
      if (typeof q === 'string') throw new Error(q);
      const outside = outsidePrice(s, q, {});
      const parts = (e: EndBoard) => endParts(s, q, {}, outside, s.runner.credits, e, 0);
      const worth = (e: EndBoard) => Object.values(parts(e)).reduce((n, v) => n + v, 0);
      const base = end(s, { fund: 1, hosted: 1, stealth: 1 });
      const moves: Partial<EndBoard>[] = [
        ...(['pool', 'clicks', 'fund', 'hosted', 'stealth', 'grip', 'damage', 'core', 'discard', 'tags', 'corp'] as const).flatMap(f => [{ [f]: base[f] + 1 }, { [f]: Math.max(0, base[f] - 1) }]),
        // A credit moved between the purse's parts, its sum kept (the audit's case: a key on the sum misses it)
        { fund: 2, hosted: 0 },
        { fund: 0, hosted: 2 },
        { fund: 2, stealth: 0 },
        { hosted: 2, stealth: 0 },
        { noSteal: true },
        { kind: 'out' },
        { kind: 'jack' },
        { labels: ['x#0|endRun|End the run.'] },
      ];
      let moved = 0;
      for (const m of moves) {
        const e = { ...base, ...m };
        const what = JSON.stringify(m);
        if (worth(e) !== worth(base)) {
          moved++;
          expect(endKey(e), what).not.toBe(endKey(base));
        }
        if (parts(e).breach !== parts(base).breach && e.kind === 'breach' && !e.noSteal) expect(breachMemoKey(e), what).not.toBe(breachMemoKey(base));
      }
      expect(moved).toBeGreaterThan(10);
    });
  });
});

describe('F5, a run event is asked with the event out of the grip (exploit hunt 1; rules 8.6.7a, 8.6.5, 10.4.4)', () => {
  const TAILGATE = '36012', TRANSFER = '35017', EYE = '34067', TITHE = '30073', SURE_GAMBLE = '30030', OFFWORLD = '30067', HEDGE_FUND = '30075';
  /** The hunt's board: score 5, 4 credits, 2 clicks, no rig, the grip `event` (+ `extra`); HQ behind a rezzed Tithe (1 net damage) holds two Offworld Office. */
  function tithe(event: string, extra: string[] = []): { s: GameState; id: string } {
    const s = newGame(3);
    startRunnerTurn(s);
    s.runner.grip = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    const id = giveCard(s, 'runner', event);
    for (const c of extra) giveCard(s, 'runner', c);
    s.runner.credits = 4;
    s.runner.score = 5;
    s.runner.clicks = 2;
    installIceForTest(s, TITHE, 'hq', true);
    installIceForTest(s, PALISADE, 'rd', true);
    s.corp.hq = [];
    for (const c of [OFFWORLD, OFFWORLD, HEDGE_FUND]) giveCard(s, 'corp', c);
    return { s, id };
  }
  const eventScore = (s: GameState, id: string) => {
    const ranked = (createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): { action: GameAction; score: number }[] }).rankMainActions(s);
    return ranked.find(r => r.action.type === 'PLAY_OPERATION_OR_EVENT' && r.action.cardInstanceId === id)!.score;
  };

  for (const [name, code] of [['Tailgate', TAILGATE], ['Transfer of Wealth (free)', TRANSFER], ['Eye for an Eye', EYE]] as const) {
    it(`${name} as the last card in the grip: its run is a flatline on Tithe, so the agent does not play it`, () => {
      const { s, id } = tithe(code);
      expect(eventScore(s, id)).toBeLessThan(-100);
      const pick = createAgent('runner', 'normal').chooseAction(structuredClone(s));
      expect(pick.type === 'PLAY_OPERATION_OR_EVENT' && pick.cardInstanceId === id).toBe(false);
    });
  }

  it('control: with a second card in the grip the damage leaves one card, and Tailgate is priced as a run worth making', () => {
    const { s, id } = tithe(TAILGATE, [SURE_GAMBLE]);
    expect(eventScore(s, id)).toBeGreaterThan(10);
  });

  // Found by the bar 2 g1 pair (run 46409113164: 4 games with "runner card 35034 > runner card 35034" and 30034 value
  // loops, none on its base): the run event's run begins as it is played, Side Hustle (35034) takes its 6th credit, is
  // trashed and draws (its own text), and the asked board kept the pre-play stack, so the drawn card stood in the grip
  // and the stack at once and its worth asked for itself through the deck average. Tests fail on a value loop.
  it('a card the play draws (Side Hustle paying out as the run begins) is out of the stack on the asked board', () => {
    const SIDE_HUSTLE = '35034';
    const { s, id } = tithe(TRANSFER, [SURE_GAMBLE]);
    s.runner.score = 0;
    const hustle = createCardInstance(s, SIDE_HUSTLE);
    hustle.isRezzed = true;
    hustle.tokens = { ...hustle.tokens, credit: 5 };
    s.runner.rig.resources.push(hustle);
    s.runner.stack = [createCardInstance(s, SIDE_HUSTLE), ...s.runner.stack];
    s.id = 'cp1-fixes-f5-side-hustle';
    const after = executeAction(structuredClone(s), getLegalActions(structuredClone(s), 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === id)!);
    const drawn = s.runner.stack[0].instanceId;
    expect(after.runner.grip.some(c => c.instanceId === drawn)).toBe(true); // the payout drew it
    const asked = paidBoard(s, after);
    expect(asked.runner.stack.some(c => c.instanceId === drawn)).toBe(false);
    expect(asked.runner.stack.map(c => c.instanceId)).toEqual(s.runner.stack.slice(1).map(c => c.instanceId)); // the view's order kept
    expect(Number.isFinite(inDecision(s, 'runner', () => runWorth(asked, 'hq')))).toBe(true); // a value loop throws in tests
    expect(Number.isFinite(eventScore(s, id))).toBe(true);
  });
});

describe('F6, the run\'s riders are read from the run itself (exploit hunt 2; brief Rev 2b)', () => {
  it('NRDB 200 T8 (the hunt\'s board): Tailgate into HQ at Event Horizon, the walk pays both subroutines and breaches for its 2 accesses (the Corp\'s stoppers aside, R-D 2e)', () => {
    const f = JSON.parse(readFileSync('tests/fixtures/cp1-fixes/f-tailgate-enc.json', 'utf8'));
    const s: GameState = f.state;
    const memory = new Map<string, string>(f.memory);
    expect([s.activeRun!.eventCode, s.activeRun!.extraAccesses, s.activeRun!.phase]).toEqual(['36012', 0, 'encounter_ice']);
    const o = inDecision(s, 'runner', () => inRunOptions(s, memory));
    expect(o.extraAccesses).toBe(2);
    // R-D 2e: Event Horizon's own "[trash]: End the run" (36058, a run against this server) is the Corp's choice at the
    // server now. R-D cp fix E: after its end the Runner runs HQ again as a plain new run (5.2.7f), a run event's run too.
    // F6's subject (the riders read from the run) is read without the Corp's stoppers. Learned round 1 part 2 (R-240's
    // price, rev 1 S4 (i)): the walk reads Event Horizon's use at its iceWorth plus its later stops (K.stopCardKept), so
    // after both subroutines are paid the Corp's worst case for the Runner is Event Horizon kept: the line breaches
    const stopped = inDecision(s, 'runner', () => runLine(s, 'hq', o));
    // Zone odds (hiddenPool.ts zoneAgendas): HQ's 5 cards read 0.64 a card (pooled 0.24), so the walk now prices Event
    // Horizon fired (its stop is worth its cost to the Corp); the Runner runs HQ again and the line still breaches. R-476
    // (HQ at the pool's odds, hiddenPool.ts zoneAgendaOdds; in truth HQ's 5 cards hold no agenda): Event Horizon is kept
    // again and the line breaches on the first run
    expect(stopped.end?.stop).toBeUndefined();
    expect(stopped.end).toMatchObject({ kind: 'breach' });
    expect(stopped.end?.reran).toBeUndefined();
    expect(stopped.reaches).toBe(true);
    const a = inDecision(s, 'runner', () => runLine(s, 'hq', { ...o, noStoppers: true }));
    expect(a.reaches).toBe(true);
    expect(a.line.filter(x => x.kind === 'unless').map(x => x.kind === 'unless' && x.answer)).toEqual(['pay', 'pay']);
  });

  it('Beatriz Friere Gonzalez mid-run, before success: priced as an R&D breach with 1 more card, counted once (the engine set it at the start)', () => {
    const s = newGame();
    startRunnerTurn(s);
    const b = createCardInstance(s, '34028');
    b.isRezzed = true;
    s.runner.rig.resources.push(b);
    installIceForTest(s, PALISADE, 'hq', true);
    const use = getLegalActions(s, 'runner').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === b.instanceId)!;
    const at = executeAction(s, use);
    expect([at.activeRun?.server, at.activeRun?.breachInstead, at.activeRun?.extraAccesses, at.activeRun?.isSuccessful]).toEqual(['hq', 'rd', 1, false]);
    const o = inDecision(at, 'runner', () => inRunOptions(at, undefined));
    expect([o.breachAs, o.extraAccesses]).toEqual(['rd', 1]);
  });

  it('a run event\'s own credits are counted once mid-run (red team R2-4): the unseen ice is paid from the run\'s fund, not the entry\'s bonus again', () => {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 3;
    s.corp.credits = 10;
    installIceForTest(s, TITHE_ICE, 'hq', false); // unrezzed: the Corp can rez it
    // What the run can pay the unseen ice with: the pool, the fund and the credits on cards (walkWorth.ts unseenEnds)
    const price = (b: GameState, bonus: number) =>
      inDecision(b, 'runner', () => {
        const q = gatherRun(b, 'hq', bonus ? { bonusCredits: bonus } : {});
        if (typeof q === 'string') throw new Error(q);
        return q.pool + q.first.fund + q.first.hosted + q.first.stealth;
      });
    // Planning (no run): the event's 5 are the run's to come, so they count
    expect(price(s, 5)).toBe(price(s, 0) + 5);
    // Mid-run with Overclock's 5 on the run: the engine's budget holds them already
    const run = executeAction(structuredClone(s), { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const mid = structuredClone(run);
    mid.activeRun!.bonusCredits = 5;
    expect(price(mid, 5)).toBe(price(mid, 0));
  });
});
