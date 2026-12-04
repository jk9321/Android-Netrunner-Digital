import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GameState } from '../src/core';
import { createCardInstance, executeAction } from '../src/core';
import { renderAs } from './seatHelpers';
import { installIceForTest, newGame, runIntoFirstIce } from './helpers';
import {
  LAST_ACTED_MS,
  clearTableFx,
  detectTableFx,
  emitTableFx,
  useBreakerBoosted,
  useCardFlights,
  useIceBroken,
  useLastActed,
  useRunEnded,
  useRunInitiated,
  useRunRedirect,
  useStatCallout,
  useSubroutineToasts,
} from '../src/ui/tableFx';
import { detectOpponentPlayedCard } from '../src/ui/controllerShared';
import { StatCalloutTag, SubroutineToastStack, buildCircuitConduitPath } from '../src/ui/components/TableFxOverlay';
import { ScoreBoard } from '../src/ui/components/ScoreBoard';
import { ServerColumn } from '../src/ui/components/ServerColumn';
import { PhaseTracker } from '../src/ui/components/PhaseTracker';
import { Pile } from '../src/ui/components/Pile';
import { RigView } from '../src/ui/components/RigView';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { GameStateContext } from '../src/ui/liveValues';
import { TabletopHoverContext } from '../src/ui/tabletopHover';

const PALISADE = '30072'; // Barrier, str 2, 1 sub (End the run)
const HEDGE_FUND = '30075'; // Corp Operation
const SURE_GAMBLE = '30030'; // Runner Event
const OVERCLOCK = '30029'; // Runner Run Event

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

/** Minimal synchronous reader for external-store hooks in Node tests. */
function renderHookValue<T>(hook: () => T): T {
  let out!: T;
  const Probe = () => {
    out = hook();
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return out;
}

afterEach(() => {
  clearTableFx();
  vi.useRealTimers();
});

describe('UX Polish Phase 3 — detectTableFx (prose-free, viewer-safe)', () => {
  it('detects damage, flatline, core damage, tags, bad publicity, credits, draws, and agenda score', () => {
    const prev = newGame();
    prev.turnNumber = 2;
    prev.corp.credits = 5;
    prev.runner.credits = 5;
    prev.runner.tags = 0;
    prev.runner.coreDamage = 0;
    prev.corp.badPublicity = 0;
    prev.corp.score = 0;
    prev.runner.score = 0;

    // Damage + core damage + tag + bad pub + credit spend + Corp draw + score
    const next = cloneState(prev);
    next.log.push({ id: 'dmg-1', turnNumber: 2, player: 'corp', message: 'opaque', event: 'damage' });
    next.runner.grip.splice(0, 2);
    next.runner.coreDamage = 1;
    next.runner.tags = 2;
    next.corp.badPublicity = 1;
    next.corp.credits = 9;
    next.runner.credits = 3;
    const drawn = next.corp.rd.shift()!;
    next.corp.hq.push(drawn);
    next.corp.score = 2;

    const fx = detectTableFx(prev, next, null);
    expect(fx.callouts).toEqual(
      expect.arrayContaining([
        { slot: 'runner-core', label: '+1 Core', tone: 'core', side: 'runner' },
        { slot: 'runner-hand', label: '−2 DMG', tone: 'damage', side: 'runner' },
        { slot: 'runner-tags', label: '+2 Tags', tone: 'tag', side: 'runner' },
        { slot: 'corp-badpub', label: '+1 Bad Pub', tone: 'badpub', side: 'corp' },
        { slot: 'corp-credits', label: '+4', tone: 'credit-up', side: 'corp' },
        { slot: 'runner-credits', label: '−2', tone: 'credit-down', side: 'runner' },
        { slot: 'corp-hand', label: '+1 Card', tone: 'draw', side: 'corp' },
        { slot: 'corp-score', label: '+2 PTS', tone: 'score', side: 'corp' },
      ]),
    );

    // Flatline overrides numeric DMG label
    const flat = cloneState(prev);
    flat.log.push({ id: 'dmg-flat', turnNumber: 2, player: 'corp', message: 'opaque', event: 'damage' });
    flat.winner = 'corp';
    const flatFx = detectTableFx(prev, flat, null);
    expect(flatFx.callouts).toContainEqual({ slot: 'runner-hand', label: 'Flatline', tone: 'damage', side: 'runner' });
  });

  it('suppresses credit and draw callouts during Turn 0 setup/mulligan', () => {
    const prev = newGame();
    prev.turnNumber = 0;
    const next = cloneState(prev);
    next.corp.credits = 10;
    const drawn = next.corp.rd.shift()!;
    next.corp.hq.push(drawn);

    const fx = detectTableFx(prev, next, null);
    expect(fx.callouts.find(c => c.slot === 'corp-credits')).toBeUndefined();
    expect(fx.callouts.find(c => c.slot === 'corp-hand')).toBeUndefined();
  });

  it('detects unbroken subroutines firing once on ETR and ignores fully-broken encounters', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    s = runIntoFirstIce(s, 'hq');

    // Unbroken Palisade ends the run when Runner continues
    const prevUnbroken = cloneState(s);
    const nextEnded = executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' });
    const fxFired = detectTableFx(prevUnbroken, nextEnded, 'corp');
    expect(fxFired.subroutineToast).toEqual({
      iceTitle: 'Palisade',
      subs: ['End the run.'],
    });

    // Fully broken encounter emits no subroutine toast
    const prevBroken = cloneState(s);
    prevBroken.activeRun!.encounter!.broken = [true];
    const nextPassed = cloneState(prevBroken);
    nextPassed.activeRun!.encounter = null;
    nextPassed.activeRun!.phase = 'movement';
    const fxBroken = detectTableFx(prevBroken, nextPassed, 'corp');
    expect(fxBroken.subroutineToast).toBeNull();
  });

  it('tracks sequential per-card opponent Last Acted entries that fade off in chronological order and stack repeat counts', () => {
    vi.useFakeTimers();

    const s0 = newGame();
    s0.turnNumber = 1;
    const ice1 = createCardInstance(s0, PALISADE);
    ice1.isRezzed = false;
    const ice2 = createCardInstance(s0, PALISADE);
    ice2.isRezzed = false;

    // Move 1 (t=0): Corp AI installs ice1 on HQ
    const s1 = cloneState(s0);
    s1.corp.servers.hq.ice.push(ice1);
    emitTableFx(s0, s1, 'corp');
    expect(renderHookValue(() => useLastActed(ice1.instanceId))?.label).toBe('Installed');

    // Move 2 (t=400ms): Corp AI installs ice2 on R&D — ice1 stays lit!
    vi.advanceTimersByTime(400);
    const s2 = cloneState(s1);
    s2.corp.servers.rd.ice.push(ice2);
    emitTableFx(s1, s2, 'corp');
    expect(renderHookValue(() => useLastActed(ice1.instanceId))?.label).toBe('Installed');
    expect(renderHookValue(() => useLastActed(ice2.instanceId))?.label).toBe('Installed');

    // Move 3 (t=600ms): Corp AI advances ice2 twice in succession -> Advanced x2
    vi.advanceTimersByTime(200);
    const s3 = cloneState(s2);
    s3.corp.servers.rd.ice[0].advancementCounters = 1;
    emitTableFx(s2, s3, 'corp');
    expect(renderHookValue(() => useLastActed(ice2.instanceId))).toMatchObject({ label: 'Advanced', count: 1 });

    const s4 = cloneState(s3);
    s4.corp.servers.rd.ice[0].advancementCounters = 2;
    emitTableFx(s3, s4, 'corp');
    expect(renderHookValue(() => useLastActed(ice2.instanceId))).toMatchObject({ label: 'Advanced', count: 2 });

    // At t=1360ms (> LAST_ACTED_MS after Move 1, < LAST_ACTED_MS after Move 3):
    // ice1 has faded off while ice2 stays lit!
    vi.advanceTimersByTime(LAST_ACTED_MS - 590);
    expect(renderHookValue(() => useLastActed(ice1.instanceId))).toBeNull();
    expect(renderHookValue(() => useLastActed(ice2.instanceId))).toMatchObject({ label: 'Advanced', count: 2 });

    // After another LAST_ACTED_MS, ice2 fades off too
    vi.advanceTimersByTime(LAST_ACTED_MS);
    expect(renderHookValue(() => useLastActed(ice2.instanceId))).toBeNull();
  });

  it('detects cross-server run redirect (e.g., Archives -> HQ)', () => {
    const prev = newGame();
    prev.turnNumber = 2;
    prev.activePlayer = 'runner';
    prev.activeRun = {
      server: 'archives',
      phase: 'approach_server',
      icePosition: null,
      isSuccessful: false,
      isJackedOut: false,
      accessQueue: [],
      encounter: null,
      icePassed: 0,
      trashAtRunEnd: [],
      runEffects: [],
      extraAccesses: 0,
      accessedCount: 0,
      bonusCredits: 0,
      persistentIds: [],
      persistentServers: {},
      accessed: [],
      breached: false,
      eventCode: null,
      runBoosts: {},
      accessOnly: false,
    };
    const next = cloneState(prev);
    next.activeRun!.server = 'hq';

    const fx = emitTableFx(prev, next, 'runner');
    expect(fx.redirect).toEqual({ fromServer: 'archives', toServer: 'hq', toLabel: 'HQ' });
    expect(renderHookValue(() => useRunRedirect())).toMatchObject({
      fromServer: 'archives',
      toServer: 'hq',
      toLabel: 'HQ',
    });
  });
});

describe('UX Polish Phase 3 — detectOpponentPlayedCard (local AI + online without action)', () => {
  it('detects Corp operation and Runner events without action, while ignoring discards and damage', () => {
    // Corp plays Hedge Fund (online: no action argument)
    const prevCorp = newGame();
    prevCorp.turnNumber = 1;
    prevCorp.activePlayer = 'corp';
    const nextCorp = cloneState(prevCorp);
    const hf = createCardInstance(nextCorp, HEDGE_FUND);
    nextCorp.corp.archives.faceUp.push(hf);
    expect(detectOpponentPlayedCard(prevCorp, nextCorp, 'corp')).toMatchObject({
      side: 'corp',
      cardCode: HEDGE_FUND,
      title: 'Hedge Fund',
    });

    // Runner plays Sure Gamble (online: no action argument)
    const prevRun = newGame();
    prevRun.turnNumber = 1;
    prevRun.activePlayer = 'runner';
    const nextRun = cloneState(prevRun);
    const sg = createCardInstance(nextRun, SURE_GAMBLE);
    nextRun.runner.heap.push(sg);
    expect(detectOpponentPlayedCard(prevRun, nextRun, 'runner')).toMatchObject({
      side: 'runner',
      cardCode: SURE_GAMBLE,
      title: 'Sure Gamble',
    });

    // Runner plays run event (Overclock) via activeRun.eventCode
    const nextRunEvent = cloneState(prevRun);
    nextRunEvent.activeRun = {
      server: 'hq',
      phase: 'initiation',
      icePosition: null,
      isSuccessful: false,
      isJackedOut: false,
      accessQueue: [],
      encounter: null,
      icePassed: 0,
      trashAtRunEnd: [],
      runEffects: [],
      extraAccesses: 0,
      accessedCount: 0,
      bonusCredits: 0,
      persistentIds: [],
      persistentServers: {},
      accessed: [],
      breached: false,
      eventCode: OVERCLOCK,
      runBoosts: {},
      accessOnly: false,
    };
    expect(detectOpponentPlayedCard(prevRun, nextRunEvent, 'runner')).toMatchObject({
      side: 'runner',
      cardCode: OVERCLOCK,
      title: 'Overclock',
    });

    // Damage discard of an Event must NOT trigger opponent-played toast
    const dmgRun = cloneState(prevRun);
    dmgRun.log.push({ id: 'dmg-e', turnNumber: 1, player: 'corp', message: 'dmg', event: 'damage' });
    dmgRun.runner.heap.push(createCardInstance(dmgRun, SURE_GAMBLE));
    expect(detectOpponentPlayedCard(prevRun, dmgRun, 'runner')).toBeNull();

    // End-of-turn discard of an Event must NOT trigger toast
    const eotPrev = cloneState(prevRun);
    eotPrev.turnStep = { kind: 'end_turn', side: 'runner', stage: 'discarding' };
    const eotNext = cloneState(eotPrev);
    eotNext.runner.heap.push(createCardInstance(eotNext, SURE_GAMBLE));
    expect(detectOpponentPlayedCard(eotPrev, eotNext, 'runner')).toBeNull();
  });
});

describe('UX Polish Phase 3 — UI components (Slim HUD Tags, Trace Rail, 5-dot Run Bar, Pile Tumbler)', () => {
  it('renders board-matched Slim HUD Tags (Corp Obsidian Glass vs Runner terminal) and ScoreBoard fx-score-cue', () => {
    const prev = newGame();
    prev.turnNumber = 2;
    const next = cloneState(prev);
    next.corp.credits += 3;
    next.runner.tags += 1;
    next.corp.score += 2;
    emitTableFx(prev, next, null);

    expect(renderHookValue(() => useStatCallout('corp-credits'))?.label).toBe('+3');
    const corpTagHtml = renderToStaticMarkup(<StatCalloutTag slot="corp-credits" boardSide="corp" />);
    expect(corpTagHtml).toContain('data-callout-style="corp"');
    expect(corpTagHtml).toContain('rounded-full');
    expect(corpTagHtml).toContain('+3');
    expect(corpTagHtml).toContain('aria-label="credit"');
    expect(corpTagHtml).not.toContain('₡');

    const runnerTagHtml = renderToStaticMarkup(<StatCalloutTag slot="runner-tags" boardSide="runner" />);
    expect(runnerTagHtml).toContain('data-callout-style="runner"');
    expect(runnerTagHtml).toContain('rounded-[2px]');
    expect(runnerTagHtml).toContain('+1 Tag');

    const scoreHtml = renderToStaticMarkup(<ScoreBoard corpScore={2} runnerScore={0} centerline />);
    expect(scoreHtml).toContain('fx-score-cue');
    expect(scoreHtml).toContain('+2 PTS');
  });

  it('renders non-overlapping left-edge trace rail on active server and redirect HUD tag on redirect target', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    s = runIntoFirstIce(s, 'hq');

    const serverHtml = renderAs(s, 'runner', seat => (
      <GameStateContext.Provider value={seat.state}>
        <ServerColumn
          server={seat.state.corp.servers.hq}
          activePlayer="runner"
          perspective="runner"
          run={seat.state.activeRun}
        />
      </GameStateContext.Provider>
    ));
    expect(serverHtml).toContain('data-server-id="hq"');
    expect(serverHtml).toContain('data-testid="runner-trace-rail"');
    expect(serverHtml).toContain('data-testid="runner-trace-indicator"');
    expect(serverHtml).toContain('Encountering');

    // Simulate redirect to HQ -> destination server renders Redirected HUD tag
    const prevRun = cloneState(s);
    prevRun.activeRun!.server = 'archives';
    emitTableFx(prevRun, s, 'runner');
    const redirHtml = renderAs(s, 'runner', seat => (
      <GameStateContext.Provider value={seat.state}>
        <ServerColumn
          server={seat.state.corp.servers.hq}
          activePlayer="runner"
          perspective="runner"
          run={seat.state.activeRun}
        />
      </GameStateContext.Provider>
    ));
    expect(redirHtml).toContain('data-testid="redirect-hud-tag"');
    expect(redirHtml).toContain('Redirected → HQ');
  });

  it('renders 5-dot run step progress bar in PhaseTracker during runs, StatTumbler in Pile, and SubroutineToastStack', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    const idleTracker = renderToStaticMarkup(<PhaseTracker state={s} expanded />);
    expect(idleTracker).not.toContain('data-testid="run-step-dots"');

    s = runIntoFirstIce(s, 'hq');
    const runTracker = renderToStaticMarkup(<PhaseTracker state={s} expanded />);
    expect(runTracker).toContain('data-testid="run-step-dots"');
    expect(runTracker).toContain('data-step-dot="active"');

    const pileHtml = renderToStaticMarkup(<Pile label="R&D" count={18} side="corp" testId="pile-rd" />);
    expect(pileHtml).toContain('tabular-nums');
    expect(pileHtml).toContain('>18<');

    // Subroutine toast stack renders when an unbroken sub fires
    const prevEnc = cloneState(s);
    const nextEnd = executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' });
    emitTableFx(prevEnc, nextEnd, 'corp');
    expect(renderHookValue(() => useSubroutineToasts())).toHaveLength(1);
    const toastHtml = renderToStaticMarkup(<SubroutineToastStack />);
    expect(toastHtml).toContain('data-testid="subroutine-toast"');
    expect(toastHtml).toContain('Subroutine Fired · Palisade');
    expect(toastHtml).toContain('End the run.');
  });

  it('renders inset Last Acted badge on Runner rig installs inside RigView without clipping', () => {
    const prev = newGame();
    prev.turnNumber = 1;
    const next = cloneState(prev);
    const prog = createCardInstance(next, '30006'); // Cleaver
    next.runner.rig.programs.push(prog);
    emitTableFx(prev, next, 'runner');

    const rigHtml = renderToStaticMarkup(
      <TabletopHoverContext.Provider value={true}>
        <GameStateContext.Provider value={next}>
          <RigView rig={next.runner.rig} />
        </GameStateContext.Provider>
      </TabletopHoverContext.Provider>,
    );
    expect(rigHtml).toContain(`data-testid="last-acted-${prog.instanceId}"`);
    expect(rigHtml).toContain('top-1 left-1/2');
    expect(rigHtml).toContain('Installed');
  });
});

describe('UX Polish Phase 3B — Circuit Conduit Jack-In, Run End, Break Slash, Boost & Card Flights', () => {
  it('builds orthogonal rounded Circuit Conduit paths for both board orientations', () => {
    // Runner on bottom -> Server above
    const upPath = buildCircuitConduitPath(100, 420, 320, 180, 300);
    expect(upPath).toContain('M 100 420');
    expect(upPath).toContain('Q 100 300');
    expect(upPath).toContain('Q 320 300');
    expect(upPath).toContain('L 320 180');

    // Runner on top (Corp POV mirrored) -> Server below
    const downPath = buildCircuitConduitPath(100, 140, 320, 380, 260);
    expect(downPath).toContain('M 100 140');
    expect(downPath).toContain('Q 100 260');
    expect(downPath).toContain('L 320 380');

    // Nearly aligned vertically -> straight line
    expect(buildCircuitConduitPath(200, 400, 205, 160, 280)).toBe('M 200 400 L 205 160');
  });

  it('detects runInitiated (jack-in), jack_out vs etr runEnded, and renders ServerColumn trace-end & breach wave', () => {
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'runner';
    installIceForTest(s0, PALISADE, 'hq');

    // Run initiation -> runInitiated fires
    const sRun = runIntoFirstIce(s0, 'hq');
    emitTableFx(s0, sRun, 'runner');
    expect(renderHookValue(() => useRunInitiated())).toMatchObject({ serverId: 'hq' });

    // ETR ends run from encounter_ice -> runEnded kind = 'etr'
    const sEtr = executeAction(sRun, { type: 'CONTINUE_RUN', player: 'runner' });
    emitTableFx(sRun, sEtr, 'corp');
    expect(renderHookValue(() => useRunEnded())).toMatchObject({ serverId: 'hq', kind: 'etr' });
    const etrHtml = renderAs(sEtr, 'runner', seat => (
      <GameStateContext.Provider value={seat.state}>
        <ServerColumn server={seat.state.corp.servers.hq} activePlayer="runner" perspective="runner" run={null} />
      </GameStateContext.Provider>
    ));
    expect(etrHtml).toContain('data-testid="runner-trace-end"');
    expect(etrHtml).toContain('data-run-end-kind="etr"');

    // Jack out from movement -> runEnded kind = 'jack_out'
    const sMove = cloneState(sRun);
    sMove.activeRun!.phase = 'movement';
    sMove.activeRun!.encounter = null;
    const sJacked = cloneState(sMove);
    sJacked.activeRun = null;
    emitTableFx(sMove, sJacked, 'runner');
    expect(renderHookValue(() => useRunEnded())).toMatchObject({ serverId: 'hq', kind: 'jack_out' });

    // Breach root -> fx-breach-wave on ServerColumn root
    const sAccess = cloneState(sRun);
    sAccess.activeRun!.phase = 'access';
    sAccess.activeRun!.encounter = null;
    const breachHtml = renderAs(sAccess, 'runner', seat => (
      <GameStateContext.Provider value={seat.state}>
        <ServerColumn server={seat.state.corp.servers.hq} activePlayer="runner" perspective="runner" run={seat.state.activeRun} />
      </GameStateContext.Provider>
    ));
    expect(breachHtml).toContain('fx-breach-wave');
  });

  it('detects breaker boost and newly broken subroutines and renders EncounterPanel break slash', () => {
    let s = newGame();
    s.turnNumber = 2;
    installIceForTest(s, PALISADE, 'hq');
    s = runIntoFirstIce(s, 'hq');
    const iceId = s.corp.servers.hq.ice[0].instanceId;

    const sBoost = cloneState(s);
    sBoost.activeRun!.encounter!.boosts['breaker-1'] = 2;
    emitTableFx(s, sBoost, null);
    expect(renderHookValue(() => useBreakerBoosted('breaker-1'))).toBeGreaterThan(0);

    const sBroke = cloneState(sBoost);
    sBroke.activeRun!.encounter!.broken = [true];
    emitTableFx(sBoost, sBroke, null);
    expect(renderHookValue(() => useIceBroken(iceId))).toMatchObject({ iceId, indices: [0] });

    const encHtml = renderAs(sBroke, 'both', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(encHtml).toContain('data-testid="sub-break-slash-0"');
    expect(encHtml).toContain('fx-sub-slash');
  });

  it('emits viewer-safe card flights for draw, install, trash (server/rig/hand), and played operations/events', () => {
    // 1. Corp plays Operation (Hedge Fund) -> play flight from hand-corp -> pile-archives (NOT duplicated as trash)
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'corp';
    const sOp = cloneState(s0);
    const hf = createCardInstance(sOp, HEDGE_FUND);
    sOp.corp.archives.faceUp.push(hf);
    const opFx = emitTableFx(s0, sOp, 'corp');
    expect(opFx.cardFlights).toContainEqual({
      kind: 'play',
      side: 'corp',
      from: 'hand-corp',
      to: 'pile-archives',
      cardCode: HEDGE_FUND,
      title: 'Hedge Fund',
    });
    expect(opFx.cardFlights.filter(f => f.kind === 'trash')).toHaveLength(0);
    expect(renderHookValue(() => useCardFlights()).some(f => f.kind === 'play')).toBe(true);

    // 2. Corp server trash -> trash flight from server:hq -> pile-archives
    clearTableFx();
    const sSrvPrev = newGame();
    sSrvPrev.turnNumber = 2;
    const ice = createCardInstance(sSrvPrev, PALISADE);
    ice.isRezzed = true;
    sSrvPrev.corp.servers.hq.ice.push(ice);
    const sSrvNext = cloneState(sSrvPrev);
    sSrvNext.corp.servers.hq.ice = [];
    sSrvNext.corp.archives.faceUp.push(ice);
    const trashFx = detectTableFx(sSrvPrev, sSrvNext, null);
    expect(trashFx.cardFlights).toContainEqual({
      kind: 'trash',
      side: 'corp',
      from: 'server:hq',
      to: 'pile-archives',
      cardCode: PALISADE,
      badge: 'Trashed',
    });

    // 3. Runner draw + install + Grip damage discard -> draw, install, and trash flights
    const sRunPrev = newGame();
    sRunPrev.turnNumber = 2;
    sRunPrev.activePlayer = 'runner';
    const sRunDraw = cloneState(sRunPrev);
    const drawn = sRunDraw.runner.stack.shift()!;
    sRunDraw.runner.grip.push(drawn);
    const drawFx = detectTableFx(sRunPrev, sRunDraw, null);
    expect(drawFx.cardFlights).toContainEqual({
      kind: 'draw',
      side: 'runner',
      from: 'pile-stack',
      to: 'hand-runner',
      cardCode: null,
      delayMs: 0,
    });

    const sRunInst = cloneState(sRunPrev);
    const cleaver = createCardInstance(sRunInst, '30006');
    sRunInst.runner.rig.programs.push(cleaver);
    const instFx = detectTableFx(sRunPrev, sRunInst, null);
    expect(instFx.cardFlights).toContainEqual({
      kind: 'install',
      side: 'runner',
      from: 'hand-runner',
      to: 'rig-programs',
      cardCode: '30006',
    });

    const sRunDmg = cloneState(sRunPrev);
    sRunDmg.log.push({ id: 'dmg-f', turnNumber: 2, player: 'corp', message: 'dmg', event: 'damage' });
    const lost = sRunDmg.runner.grip.pop()!;
    sRunDmg.runner.heap.push(lost);
    const dmgFx = detectTableFx(sRunPrev, sRunDmg, null);
    expect(dmgFx.cardFlights).toContainEqual({
      kind: 'trash',
      side: 'runner',
      from: 'hand-runner',
      to: 'pile-heap',
      cardCode: lost.cardCode,
      badge: 'Damage',
      delayMs: 0,
    });
  });
});
