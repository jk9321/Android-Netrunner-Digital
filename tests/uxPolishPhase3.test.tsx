import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GameState } from '../src/core';
import { HIDDEN_CORP, createCardInstance, executeAction } from '../src/core';
import { renderAs } from './seatHelpers';
import { emitSignal } from '../src/core/engine/signals';
import { installIceForTest, newGame, runIntoFirstIce } from './helpers';
import {
  LAST_ACTED_MS,
  clearTableFx,
  detectTableFx,
  emitTableFx,
  useBadPubPulse,
  useBreakerBoosted,
  useCardFlights,
  useClickPulse,
  useCreditPulse,
  useCreditStreams,
  useDamageHits,
  useDeckShuffle,
  useIceBroken,
  useLastActed,
  useRemoteCollapses,
  useRunConduitState,
  useRunEnded,
  useRunRedirect,
  useSideMulliganFx,
  useStatCallout,
  useSubroutineToasts,
  useTagBeams,
  useTagFx,
  useTokenHops,
  useVirusPurge,
} from '../src/ui/tableFx';
import { detectOpponentPlayedCard } from '../src/ui/controllerShared';
import { runDestinationLabel } from '../src/ui/cardLabels';
import {
  StatCalloutTag,
  SubroutineToastStack,
  buildCircuitConduitPath,
  decomposeCreditTokens,
} from '../src/ui/components/TableFxOverlay';
import { FiveCreditsIcon } from '../src/ui/components/CreditIcon';
import { SideStrip } from '../src/ui/components/SideStrip';
import { ScoreBoard } from '../src/ui/components/ScoreBoard';
import { ServerColumn } from '../src/ui/components/ServerColumn';
import { PhaseTracker } from '../src/ui/components/PhaseTracker';
import { Pile } from '../src/ui/components/Pile';
import { RigView } from '../src/ui/components/RigView';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { CorpBoard } from '../src/ui/components/CorpBoard';
import { RunnerBoard } from '../src/ui/components/RunnerBoard';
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
    emitSignal(next, { type: 'damage', damageType: 'net', amount: 2, byCorp: true });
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
    emitSignal(flat, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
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

    // Signal-backed play triggers reliably even when damage happens on the same move
    const sigNext = cloneState(prevRun);
    emitSignal(sigNext, { type: 'play', side: 'runner', cardId: 'inst-sg', cardCode: SURE_GAMBLE, fromHand: true });
    emitSignal(sigNext, { type: 'damage', damageType: 'core', amount: 1, byCorp: false });
    expect(detectOpponentPlayedCard(prevRun, sigNext, 'runner')).toMatchObject({
      side: 'runner',
      cardCode: SURE_GAMBLE,
      title: 'Sure Gamble',
      instanceId: 'inst-sg',
    });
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
    expect(scoreHtml).not.toContain('w-1.5 h-1.5 rounded-full');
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

    // Run initiation -> runInitiated fires and arms runConduit
    const sRun = runIntoFirstIce(s0, 'hq');
    const runFx = emitTableFx(s0, sRun, 'runner');
    expect(runFx.runInitiated).toEqual({ serverId: 'hq' });
    expect(renderHookValue(() => useRunConduitState())).toMatchObject({ activeServer: 'hq', entryServer: 'hq' });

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
    emitSignal(sJacked, { type: 'run_end', server: 'hq', kind: 'jack_out' });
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
    emitSignal(sOp, { type: 'play', side: 'corp', cardId: hf.instanceId, cardCode: HEDGE_FUND, fromHand: true });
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
      title: 'Palisade',
      badge: 'Trashed',
      staged: true,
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
      to: `hand-card:${drawn.instanceId}`,
      fallbackTo: 'hand-runner',
      targetCardId: drawn.instanceId,
      cardCode: drawn.cardCode,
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
      to: `card:${cleaver.instanceId}`,
      fallbackTo: 'rig-programs',
      targetCardId: cleaver.instanceId,
      cardCode: '30006',
    });

    const sRunDmg = cloneState(sRunPrev);
    emitSignal(sRunDmg, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    const lost = sRunDmg.runner.grip.pop()!;
    sRunDmg.runner.heap.push(lost);
    const dmgFx = detectTableFx(sRunPrev, sRunDmg, null);
    // A damage loss breaks in place on the damage hit instead of flying to the heap
    expect(dmgFx.cardFlights.some(f => f.kind === 'trash' && f.from === 'hand-runner')).toBe(false);
    expect(dmgFx.damageHit?.lost).toEqual([{ cardId: lost.instanceId, cardCode: lost.cardCode }]);
  });
});

describe('UX Polish Phase 3C — Spliced Backdoor Conduit, Tabletop Sub Toasts, Score Flights, Damage Bolts, Collapse & Shuffle', () => {
  it('maintains persistent spliced backdoor conduit across run initiation, redirect, and ETR/Jack-Out', () => {
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'runner';
    installIceForTest(s0, PALISADE, 'archives');

    // 1. Run initiates on Archives -> direct persistent conduit
    const sRun = runIntoFirstIce(s0, 'archives');
    emitTableFx(s0, sRun, 'runner');
    expect(renderHookValue(() => useRunConduitState())).toMatchObject({
      entryServer: 'archives',
      activeServer: 'archives',
      backdoorFrom: null,
      ending: null,
    });

    // 2. Maintenance Access redirects Archives -> HQ -> keeps entryServer='archives' and sets backdoorFrom='archives'
    const sRedir = cloneState(sRun);
    sRedir.activeRun!.server = 'hq';
    emitTableFx(sRun, sRedir, 'runner');
    expect(renderHookValue(() => useRunConduitState())).toMatchObject({
      entryServer: 'archives',
      backdoorFrom: 'archives',
      activeServer: 'hq',
      ending: null,
    });

    // 3. ETR marks ending='etr' so both entry wire and backdoor splice sever cleanly
    const sEnd = cloneState(sRedir);
    sEnd.activeRun = null;
    emitSignal(sEnd, { type: 'run_end', server: 'hq', kind: 'etr' });
    emitTableFx(sRedir, sEnd, 'corp');
    expect(renderHookValue(() => useRunConduitState())).toMatchObject({
      entryServer: 'archives',
      backdoorFrom: 'archives',
      activeServer: 'hq',
      ending: { kind: 'etr' },
    });
  });

  it('triggers spliced backdoor redirect conduit for Eru Ayase-Pessoa (breachInstead: rd) on both multi-step and 1-step breaches', () => {
    vi.useFakeTimers();
    try {
      const s0 = newGame();
      s0.turnNumber = 2;
      s0.activePlayer = 'runner';
      s0.runner.clicks = 4;

      // 1. Eru starts run on Archives with breachInstead='rd' (approach_server) -> conduit plugs into Archives; label reads Archives -> R&D
      const sEru = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'archives' });
      sEru.activeRun!.breachInstead = 'rd';
      emitTableFx(s0, sEru, 'runner');
      expect(runDestinationLabel(sEru)).toBe('Archives → R&D');
      expect(renderHookValue(() => useRunConduitState())).toMatchObject({
        entryServer: 'archives',
        activeServer: 'archives',
        backdoorFrom: null,
      });

      // 2. Multi-step breach: enters phase='access' -> fires Archives -> R&D backdoor jump & shifts CorpBoard breach wave onto R&D
      const sAccess = cloneState(sEru);
      sAccess.activeRun!.phase = 'access';
      sAccess.activeRun!.breached = true;
      emitSignal(sAccess, { type: 'breach_replace', from: 'archives', to: 'rd' });
      const multiFx = emitTableFx(sEru, sAccess, 'runner');
      expect(multiFx.redirect).toEqual({ fromServer: 'archives', toServer: 'rd', toLabel: 'R&D' });
      expect(renderHookValue(() => useRunConduitState())).toMatchObject({
        entryServer: 'archives',
        backdoorFrom: 'archives',
        activeServer: 'rd',
        ending: null,
      });

      // 3. 1-step breach-and-end (single non-prompt R&D card) -> still fires Archives -> R&D backdoor arc and holds conduit briefly
      clearTableFx();
      emitTableFx(s0, sEru, 'runner');
      const sOneStep = cloneState(sEru);
      sOneStep.activeRun = null;
      emitSignal(sOneStep, { type: 'breach_replace', from: 'archives', to: 'rd' });
      const oneStepFx = emitTableFx(sEru, sOneStep, 'runner');
      expect(oneStepFx.redirect).toEqual({ fromServer: 'archives', toServer: 'rd', toLabel: 'R&D' });
      expect(renderHookValue(() => useRunConduitState())).toMatchObject({
        entryServer: 'archives',
        backdoorFrom: 'archives',
        activeServer: 'rd',
        ending: null,
      });
      vi.advanceTimersByTime(900);
      expect(renderHookValue(() => useRunConduitState())).toBeNull();

      // 4. Unsuccessful Eru run (stopped at approach_server with no access: no breach_replace signal) -> NO backdoor redirect
      clearTableFx();
      const sStopped = cloneState(sEru);
      sStopped.activeRun = null;
      expect(detectTableFx(sEru, sStopped, 'corp').redirect).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('positions desktop SubroutineToastStack over the tabletop, clear of the Activity Log sidebar', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    s = runIntoFirstIce(s, 'hq');
    const nextEnd = executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' });
    emitTableFx(s, nextEnd, 'corp');

    const html = renderToStaticMarkup(<SubroutineToastStack positioned="tabletop" />);
    expect(html).toContain('data-positioned="tabletop"');
    expect(html).toContain('absolute top-2 right-2');
    expect(html).not.toContain('fixed ');
  });

  it('emits Scored/Stolen Agenda -> ScoreBoard flights and Damage Bolts (Net & Core)', () => {
    // 1. Corp scores agenda from Remote 1 -> score flight targeting score-corp
    const s0 = newGame();
    s0.turnNumber = 2;
    const agenda = createCardInstance(s0, '30068'); // Send a Message (3pt) or any agenda
    s0.corp.servers.remote1 = { id: 'remote1', name: 'Remote Server 1', isRemote: true, ice: [], root: [agenda] };
    const sScored = cloneState(s0);
    sScored.corp.servers.remote1.root = [];
    sScored.corp.scoreArea.push(agenda);
    sScored.corp.score += 2;
    const scoreFx = detectTableFx(s0, sScored, null);
    expect(scoreFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'score',
        side: 'corp',
        from: 'server:remote1',
        to: 'score-corp',
        cardCode: agenda.cardCode,
        badge: 'Scored',
      }),
    );

    // 2. Runner steals agenda from R&D -> score flight targeting score-runner
    const sStolen = cloneState(s0);
    const stolenAg = createCardInstance(sStolen, '30068');
    sStolen.runner.scoreArea.push(stolenAg);
    sStolen.runner.score += 2;
    const stealFx = detectTableFx(s0, sStolen, null);
    expect(stealFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'score',
        side: 'runner',
        to: 'score-runner',
        badge: 'Stolen',
      }),
    );

    // 3. Net damage during encounter -> rose bolt from ice card -> hand-runner
    let sIce = newGame();
    sIce.turnNumber = 2;
    installIceForTest(sIce, PALISADE, 'hq');
    sIce = runIntoFirstIce(sIce, 'hq');
    const iceId = sIce.corp.servers.hq.ice[0].instanceId;
    const sNet = cloneState(sIce);
    emitSignal(sNet, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    sNet.runner.grip.pop();
    const netFx = emitTableFx(sIce, sNet, 'corp');
    expect(netFx.damageHit).toMatchObject({
      damageType: 'net',
      from: `card:${iceId}`,
      fallbackFrom: 'server:hq',
      to: 'hand-runner',
    });
    expect(renderHookValue(() => useDamageHits())).toHaveLength(1);

    // 4. Core damage -> violet bolt
    clearTableFx();
    const sCore = cloneState(sIce);
    emitSignal(sCore, { type: 'damage', damageType: 'core', amount: 1, byCorp: true });
    sCore.runner.coreDamage += 1;
    sCore.runner.grip.pop();
    const coreFx = detectTableFx(sIce, sCore, 'corp');
    expect(coreFx.damageHit).toMatchObject({ damageType: 'core', to: 'hand-runner' });
  });

  it('detects collapsing Remotes, R&D/Stack mills, recursion/RFG flights, and deck shuffle riffle in Pile', () => {
    // 1. Remote 1 collapses when its last card is trashed
    const s0 = newGame();
    s0.turnNumber = 2;
    const asset = createCardInstance(s0, PALISADE);
    s0.corp.servers.remote1 = { id: 'remote1', name: 'Remote Server 1', isRemote: true, ice: [], root: [asset] };
    const sCollapsed = cloneState(s0);
    delete sCollapsed.corp.servers.remote1;
    sCollapsed.corp.archives.faceUp.push(asset);
    const colFx = emitTableFx(s0, sCollapsed, 'corp');
    expect(colFx.collapsedRemotes).toEqual(['remote1']);
    expect(renderHookValue(() => useRemoteCollapses())).toEqual([
      expect.objectContaining({ serverId: 'remote1' }),
    ]);

    // 2. R&D mill -> pile-rd -> pile-archives (badge: Milled)
    clearTableFx();
    const sMill = cloneState(s0);
    const milled = sMill.corp.rd.shift()!;
    sMill.corp.archives.faceUp.push(milled);
    const millFx = detectTableFx(s0, sMill, null);
    expect(millFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'trash',
        side: 'corp',
        from: 'pile-rd',
        to: 'pile-archives',
        badge: 'Milled',
      }),
    );

    // 3. Archives -> R&D shuffle-back -> return flight + Corp deck shuffle riffle
    clearTableFx();
    const sRecPrev = cloneState(s0);
    const archived = createCardInstance(sRecPrev, HEDGE_FUND);
    sRecPrev.corp.archives.faceUp.push(archived);
    const sRecNext = cloneState(sRecPrev);
    sRecNext.corp.archives.faceUp = [];
    sRecNext.corp.rd.push(archived);
    emitSignal(sRecNext, { type: 'shuffle', side: 'corp' });
    const recFx = emitTableFx(sRecPrev, sRecNext, null);
    expect(recFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'corp',
        from: 'pile-archives',
        to: 'pile-rd',
        badge: 'Shuffled',
      }),
    );
    expect(recFx.shuffledDecks).toContain('corp');
    expect(renderHookValue(() => useDeckShuffle('corp'))).toMatchObject({ side: 'corp' });
    const rdHtml = renderToStaticMarkup(<Pile label="R&D" count={20} side="corp" testId="pile-rd" />);
    expect(rdHtml).toContain('data-testid="deck-shuffle-corp"');
    expect(rdHtml).toContain('fx-riffle-l');

    // 4. RFG flights -> relevant side's Removed pill (zone-corp-removed / zone-runner-removed)
    const sRfg = cloneState(sRecPrev);
    sRfg.corp.archives.faceUp = [];
    sRfg.removedFromGame.push(archived);
    const rfgFx = detectTableFx(sRecPrev, sRfg, null);
    expect(rfgFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'corp',
        from: 'pile-archives',
        to: 'zone-corp-removed',
        fallbackTo: 'pile-archives',
        badge: 'Removed',
      }),
    );

    // 5. Runner RFG card -> zone-runner-removed & played RFG Operation -> zone-corp-removed
    const sRunnerRfgPrev = cloneState(s0);
    const rEvent = createCardInstance(sRunnerRfgPrev, SURE_GAMBLE);
    sRunnerRfgPrev.runner.heap.push(rEvent);
    const sRunnerRfgNext = cloneState(sRunnerRfgPrev);
    sRunnerRfgNext.runner.heap = [];
    sRunnerRfgNext.removedFromGame.push(rEvent);
    expect(detectTableFx(sRunnerRfgPrev, sRunnerRfgNext, null).cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'runner',
        from: 'pile-heap',
        to: 'zone-runner-removed',
        fallbackTo: 'pile-heap',
        badge: 'Removed',
      }),
    );

    const sOpRfgPrev = cloneState(s0);
    sOpRfgPrev.activePlayer = 'corp';
    const sOpRfgNext = cloneState(sOpRfgPrev);
    const rfgOp = createCardInstance(sOpRfgNext, HEDGE_FUND);
    sOpRfgNext.removedFromGame.push(rfgOp);
    emitSignal(sOpRfgNext, { type: 'play', side: 'corp', cardId: rfgOp.instanceId, cardCode: HEDGE_FUND, fromHand: true });
    expect(detectTableFx(sOpRfgPrev, sOpRfgNext, 'corp').cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'play',
        side: 'corp',
        from: 'hand-corp',
        to: 'zone-corp-removed',
        fallbackTo: 'pile-archives',
        badge: 'Removed',
      }),
    );

    // 6. CorpBoard renders in-flow collapsing remote slot so neighboring servers glide smoothly instead of overlapping
    clearTableFx();
    emitTableFx(s0, sCollapsed, 'corp');
    const collapsedBoardHtml = renderAs(sCollapsed, 'corp', seat => (
      <CorpBoard
        gameState={seat.state}
        seat={seat}
        viewer="corp"
        corpCanAct
        runnerCanAct={false}
        isShiftActive={false}
        onInspectCard={() => {}}
        onOpenZone={() => {}}
        onAction={() => {}}
      />
    ));
    expect(collapsedBoardHtml).toContain('data-testid="remote-collapse-remote1"');
    expect(collapsedBoardHtml).toContain('fx-remote-collapse-slot');
  });
});

describe('UX Polish Phase 3D — Tactile Credit Streams, Tag Laser, Bad Pub, Advancement Hop, Virus Purge, Clicks & Mulligan', () => {
  it('decomposes credit gains into official 5-credit clusters and 1-credit coins and renders FiveCreditsIcon', () => {
    expect(decomposeCreditTokens(9)).toEqual([
      { value: 5, five: true },
      { value: 1, five: false },
      { value: 1, five: false },
      { value: 1, five: false },
      { value: 1, five: false },
    ]);
    expect(decomposeCreditTokens(12)).toEqual([
      { value: 5, five: true },
      { value: 5, five: true },
      { value: 1, five: false },
      { value: 1, five: false },
    ]);
    expect(decomposeCreditTokens(3)).toEqual([
      { value: 1, five: false },
      { value: 1, five: false },
      { value: 1, five: false },
    ]);

    const iconHtml = renderToStaticMarkup(<FiveCreditsIcon />);
    expect(iconHtml).toContain('aria-label="5 credits"');
    expect(iconHtml.match(/<path /g)?.length).toBe(5);
  });

  it('emits gain-only credit streams (never on spend), amber Tag laser + lock/clear FX, Bad Pub & Advancement hops, and omits overlapping Advanced pill', () => {
    // 1. Gain credits emits creditStream; spending emits NO creditStream
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'corp';
    const sGain = cloneState(s0);
    sGain.corp.credits += 9;
    const hfGain = createCardInstance(sGain, HEDGE_FUND);
    sGain.corp.archives.faceUp.push(hfGain);
    emitSignal(sGain, { type: 'play', side: 'corp', cardId: hfGain.instanceId, cardCode: HEDGE_FUND, fromHand: true });
    const gainFx = emitTableFx(s0, sGain, 'corp');
    expect(gainFx.creditStreams).toEqual([
      expect.objectContaining({ side: 'corp', from: 'centerline', to: 'corp-credits', amount: 9 }),
    ]);
    expect(renderHookValue(() => useCreditStreams())).toHaveLength(1);
    expect(renderHookValue(() => useCreditPulse('corp'))).toBeGreaterThan(0);

    clearTableFx();
    const sSpend = cloneState(s0);
    sSpend.corp.credits -= 4;
    const spendFx = detectTableFx(s0, sSpend, 'corp');
    expect(spendFx.creditStreams).toHaveLength(0);

    // 2. Tag added -> amber target-lock laser + lock ring in SideStrip; Tag removed -> cyan clear jam
    clearTableFx();
    const sTag = cloneState(s0);
    sTag.runner.tags = 1;
    const tagFx = emitTableFx(s0, sTag, 'corp');
    expect(tagFx.tagBeam).toMatchObject({ to: 'runner-tags', amount: 1 });
    expect(renderHookValue(() => useTagBeams())).toHaveLength(1);
    expect(renderHookValue(() => useTagFx())).toMatchObject({ kind: 'lock' });
    const runnerStripLock = renderToStaticMarkup(
      <SideStrip side="runner" state={sTag} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(runnerStripLock).toContain('data-testid="tag-lock-ring"');

    const sTagClr = cloneState(sTag);
    sTagClr.runner.tags = 0;
    emitTableFx(sTag, sTagClr, 'runner');
    expect(renderHookValue(() => useTagFx())).toMatchObject({ kind: 'clear' });
    const runnerStripClr = renderToStaticMarkup(
      <SideStrip side="runner" state={sTagClr} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(runnerStripClr).toContain('data-testid="tag-clear-jam"');

    // 3. Bad Publicity added -> badpub token hop + badpub ring on Corp SideStrip
    clearTableFx();
    const sBp = cloneState(s0);
    sBp.corp.badPublicity = 1;
    const bpFx = emitTableFx(s0, sBp, 'corp');
    expect(bpFx.tokenHops).toContainEqual(expect.objectContaining({ kind: 'badpub', to: 'corp-bad-publicity' }));
    expect(renderHookValue(() => useTokenHops())).toHaveLength(1);
    expect(renderHookValue(() => useBadPubPulse())).toBeGreaterThan(0);
    const corpStripBp = renderToStaticMarkup(
      <SideStrip side="corp" state={sBp} viewer="runner" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(corpStripBp).toContain('fx-badpub-ring');

    // 4. Advancing a card emits Advancement token hop AND CardView omits overlapping "Advanced" text badge
    clearTableFx();
    const sAdvPrev = newGame();
    sAdvPrev.turnNumber = 2;
    const ice = createCardInstance(sAdvPrev, PALISADE);
    sAdvPrev.corp.servers.hq.ice.push(ice);
    const sAdvNext = cloneState(sAdvPrev);
    sAdvNext.corp.servers.hq.ice[0].advancementCounters = 1;
    const advFx = emitTableFx(sAdvPrev, sAdvNext, 'corp');
    expect(advFx.tokenHops).toContainEqual(
      expect.objectContaining({
        kind: 'advance',
        from: 'corp-clicks-pill',
        to: `card:${ice.instanceId}`,
        fallbackTo: 'server:hq',
      }),
    );
    const srvHtml = renderAs(sAdvNext, 'runner', seat => (
      <TabletopHoverContext.Provider value={true}>
        <GameStateContext.Provider value={seat.state}>
          <ServerColumn server={seat.state.corp.servers.hq} activePlayer="corp" perspective="runner" />
        </GameStateContext.Provider>
      </TabletopHoverContext.Provider>
    ));
    expect(srvHtml).not.toContain(`data-testid="last-acted-${ice.instanceId}"`);
  });

  it('detects Virus Purge sweep in RigView, Bonus Click halo in SideStrip, and Turn 0 Mulligan sweep', () => {
    // 1. Corp 3-click Virus Purge wipes virus counters -> RigView renders cyan sweep
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'corp';
    s0.corp.clicks = 3;
    const leech = createCardInstance(s0, '30006');
    leech.tokens = { virus: 3 };
    s0.runner.rig.programs.push(leech);
    const sPurged = cloneState(s0);
    sPurged.corp.clicks = 0;
    sPurged.runner.rig.programs[0].tokens = { virus: 0 };
    emitSignal(sPurged, { type: 'purge', removed: 3 });
    const purgeFx = emitTableFx(s0, sPurged, 'corp');
    expect(purgeFx.virusPurged).toBe(true);
    expect(renderHookValue(() => useVirusPurge())).not.toBeNull();
    const rigHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={sPurged}>
        <RigView rig={sPurged.runner.rig} />
      </GameStateContext.Provider>,
    );
    expect(rigHtml).toContain('data-testid="virus-purge-sweep"');
    expect(rigHtml).toContain('fx-purge-sweep');

    // 1b. Flyswatter ('35079') rezzed during a run purges: the engine's purge signal fires virusPurged even with 0 virus
    //     counters; a rez with no purge signal, or the Runner spending their own virus counter, does not false-trigger.
    clearTableFx();
    const sFly = newGame();
    sFly.turnNumber = 2;
    sFly.activePlayer = 'runner';
    sFly.runner.clicks = 4;
    const fly = createCardInstance(sFly, '35079');
    fly.isRezzed = false;
    sFly.corp.servers.hq.ice.push(fly);
    const sFlyRun = executeAction(sFly, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const sFlyRez = cloneState(sFlyRun);
    sFlyRez.corp.servers.hq.ice[0].isRezzed = true;
    emitSignal(sFlyRez, { type: 'purge', removed: 0 });
    expect(detectTableFx(sFlyRun, sFlyRez, 'corp').virusPurged).toBe(true);

    const sFlyNoRunRez = cloneState(sFly);
    sFlyNoRunRez.corp.servers.hq.ice[0].isRezzed = true;
    expect(detectTableFx(sFly, sFlyNoRunRez, 'corp').virusPurged).toBe(false);

    const sRunnerSpendPrev = cloneState(s0);
    sRunnerSpendPrev.activePlayer = 'runner';
    const sRunnerSpendNext = cloneState(sRunnerSpendPrev);
    sRunnerSpendNext.runner.rig.programs[0].tokens = { virus: 0 };
    expect(detectTableFx(sRunnerSpendPrev, sRunnerSpendNext, 'runner').virusPurged).toBe(false);

    // 2. Bonus clicks gained mid-turn -> SideStrip renders fx-click-halo + click callout
    clearTableFx();
    const sClkPrev = newGame();
    sClkPrev.turnNumber = 2;
    sClkPrev.activePlayer = 'corp';
    sClkPrev.corp.clicks = 2;
    const sClkNext = cloneState(sClkPrev);
    sClkNext.corp.clicks = 4;
    emitTableFx(sClkPrev, sClkNext, null);
    expect(renderHookValue(() => useClickPulse('corp'))).toMatchObject({ kind: 'gain' });
    const clkStrip = renderToStaticMarkup(
      <SideStrip side="corp" state={sClkNext} viewer="corp" onInspect={() => {}} onOpenZone={() => {}} />,
    );
    expect(clkStrip).toContain('fx-click-halo');
    expect(clkStrip).toContain('fx-click-gain-fill');
    expect(clkStrip).toContain('data-testid="stat-callout-corp-clicks"');

    // 3. Turn 0 Mulligan (only when hand changes — never on Keep)
    clearTableFx();
    const sMulPrev = newGame();
    sMulPrev.turnNumber = 0;
    const mulPrompt = { id: 'p-mul-1', kind: 'mulligan' as const, side: 'runner' as const, message: 'Keep or mulligan?' };
    sMulPrev.pendingPrompts = [mulPrompt];
    // Keep: identical hand -> no mulligan FX
    const sKept = cloneState(sMulPrev);
    sKept.pendingPrompts = [];
    expect(detectTableFx(sMulPrev, sKept, null).mulligan).toBeNull();

    // Actual mulligan: 5 fresh cards -> mulligan FX fires
    const sMulled = cloneState(sMulPrev);
    sMulled.pendingPrompts = [];
    const oldHand = sMulled.runner.grip.splice(0);
    sMulled.runner.stack.push(...oldHand);
    sMulled.runner.grip = sMulled.runner.stack.splice(0, 5);
    emitSignal(sMulled, { type: 'mulligan', side: 'runner' });
    const mulFx = emitTableFx(sMulPrev, sMulled, null);
    expect(mulFx.mulligan).toMatchObject({ side: 'runner' });
    expect(mulFx.mulligan?.newHandCardIds).toHaveLength(5);
    expect(mulFx.mulligan?.oldHandCardCodes).toHaveLength(5);
    expect(mulFx.mulligan?.newHandCardCodes).toHaveLength(5);
    expect(renderHookValue(() => useSideMulliganFx('runner'))).toMatchObject({ side: 'runner' });

    // Opponent hidden-hand mulligan (e.g. Corp AI mulligans when playing Runner) fires from the signal alone; Keep does not
    const sOppMulPrev = newGame();
    sOppMulPrev.turnNumber = 0;
    sOppMulPrev.pendingPrompts = [{ id: 'p-mul-corp', kind: 'mulligan' as const, side: 'corp' as const, message: 'Keep or mulligan?' }];
    sOppMulPrev.corp.hq = Array.from({ length: 5 }, (_, i) => ({
      instanceId: `hidden-hq-${i}`,
      cardCode: HIDDEN_CORP,
      isRezzed: false,
      faceUp: false,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    }));
    const sOppKept = cloneState(sOppMulPrev);
    sOppKept.pendingPrompts = [];
    sOppKept.log.push({ id: 'log-keep-corp', turnNumber: 0, player: 'corp', message: 'Corp kept their opening hand.' });
    expect(detectTableFx(sOppMulPrev, sOppKept, 'corp').mulligan).toBeNull();

    const sOppMulled = cloneState(sOppMulPrev);
    sOppMulled.pendingPrompts = [];
    emitSignal(sOppMulled, { type: 'mulligan', side: 'corp' });
    expect(emitTableFx(sOppMulPrev, sOppMulled, 'corp').mulligan).toEqual({ side: 'corp', newHandCardIds: [] });
    // Corp mulligan must not clobber an active Runner mulligan on its own side channel
    expect(renderHookValue(() => useSideMulliganFx('corp'))).toMatchObject({ side: 'corp' });
    expect(renderHookValue(() => useSideMulliganFx('runner'))).toMatchObject({ side: 'runner' });

    // Corp Turn 1 mandatory draw arriving mid-mulligan defers card #6 behind card #5 as a delayed draw flight
    clearTableFx();
    const sCorpMulPrev = newGame();
    sCorpMulPrev.turnNumber = 0;
    sCorpMulPrev.pendingPrompts = [{ id: 'p-mul-c1', kind: 'mulligan' as const, side: 'corp' as const, message: 'Keep or mulligan?' }];
    const sCorpMulled = cloneState(sCorpMulPrev);
    sCorpMulled.pendingPrompts = [{ id: 'p-mul-r1', kind: 'mulligan' as const, side: 'runner' as const, message: 'Keep or mulligan?' }];
    const oldCorpHand = sCorpMulled.corp.hq.splice(0);
    sCorpMulled.corp.rd.push(...oldCorpHand);
    sCorpMulled.corp.hq = sCorpMulled.corp.rd.splice(0, 5);
    emitSignal(sCorpMulled, { type: 'mulligan', side: 'corp' });
    emitTableFx(sCorpMulPrev, sCorpMulled, 'runner');

    const sTurn1 = cloneState(sCorpMulled);
    sTurn1.turnNumber = 1;
    sTurn1.pendingPrompts = [];
    const mandatoryCard = sTurn1.corp.rd.shift()!;
    sTurn1.corp.hq.push(mandatoryCard);
    emitTableFx(sCorpMulled, sTurn1, 'runner');
    expect(renderHookValue(() => useCardFlights()).some(f => f.kind === 'draw' && f.targetCardId === mandatoryCard.instanceId)).toBe(true);
  });

  it('routes Option D damage FX as Backfeed during ice encounters and Hazard Packets from exact origins outside encounters', () => {
    // 1. Ice subroutine during active run -> backfeed down run conduit from card:<iceId>
    let sIce = newGame();
    sIce.turnNumber = 2;
    installIceForTest(sIce, PALISADE, 'hq');
    sIce = runIntoFirstIce(sIce, 'hq');
    const iceId = sIce.corp.servers.hq.ice[0].instanceId;
    const sIceDmg = cloneState(sIce);
    emitSignal(sIceDmg, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    sIceDmg.runner.grip.pop();
    const iceFx = detectTableFx(sIce, sIceDmg, 'corp');
    expect(iceFx.damageHit).toMatchObject({
      damageType: 'net',
      from: `card:${iceId}`,
      fallbackFrom: 'server:hq',
      to: 'hand-runner',
    });

    // 2. Scored agenda dealing damage -> strike from the centerline spotlight (fallback score-corp)
    const s0 = newGame();
    s0.turnNumber = 2;
    s0.activePlayer = 'corp';
    const ag = createCardInstance(s0, '30068');
    s0.corp.servers.remote1 = { id: 'remote1', name: 'Remote Server 1', isRemote: true, ice: [], root: [ag] };
    const sAgScore = cloneState(s0);
    sAgScore.corp.servers.remote1.root = [];
    sAgScore.corp.scoreArea.push(ag);
    sAgScore.corp.score += 2;
    emitSignal(sAgScore, { type: 'damage', damageType: 'net', amount: 2, byCorp: true });
    sAgScore.runner.grip.pop();
    sAgScore.runner.grip.pop();
    const scoreDmgFx = detectTableFx(s0, sAgScore, 'corp');
    expect(scoreDmgFx.damageHit).toMatchObject({
      damageType: 'net',
      from: 'centerline',
      fallbackFrom: 'score-corp',
      to: 'hand-runner',
      amount: 2,
    });

    // 3. Stolen agenda dealing damage during run access -> packets from centerline spotlight (overrides activeRun)
    const sAccess = cloneState(sIce);
    sAccess.activeRun!.phase = 'access';
    sAccess.activeRun!.encounter = null;
    const sStealDmg = cloneState(sAccess);
    const stolenAg = createCardInstance(sStealDmg, '30068');
    sStealDmg.runner.scoreArea.push(stolenAg);
    sStealDmg.runner.score += 2;
    emitSignal(sStealDmg, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    sStealDmg.runner.grip.pop();
    const stealDmgFx = detectTableFx(sAccess, sStealDmg, 'corp');
    expect(stealDmgFx.damageHit).toMatchObject({
      damageType: 'net',
      from: 'centerline',
      fallbackFrom: 'score-runner',
      to: 'hand-runner',
    });

    // 4. Corp Operation dealing Core damage -> violet packets from centerline spotlight
    const sOpDmg = cloneState(s0);
    const op = createCardInstance(sOpDmg, HEDGE_FUND);
    sOpDmg.corp.archives.faceUp.push(op);
    emitSignal(sOpDmg, { type: 'play', side: 'corp', cardId: op.instanceId, cardCode: HEDGE_FUND, fromHand: true });
    emitSignal(sOpDmg, { type: 'damage', damageType: 'core', amount: 2, byCorp: true });
    sOpDmg.runner.coreDamage += 2;
    sOpDmg.runner.grip.pop();
    sOpDmg.runner.grip.pop();
    const opDmgFx = detectTableFx(s0, sOpDmg, 'corp');
    expect(opDmgFx.damageHit).toMatchObject({
      damageType: 'core',
      from: 'centerline',
      fallbackFrom: 'corp-identity',
      amount: 2,
    });

    // 5. Already-scored agenda spending a hosted counter -> packets from score-corp
    const sScoredBase = cloneState(s0);
    const scoredKnife = createCardInstance(sScoredBase, '30068');
    scoredKnife.tokens = { agenda: 3 };
    sScoredBase.corp.scoreArea.push(scoredKnife);
    const sKnifeFire = cloneState(sScoredBase);
    sKnifeFire.corp.scoreArea[0].tokens = { agenda: 2 };
    emitSignal(sKnifeFire, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    sKnifeFire.runner.grip.pop();
    expect(detectTableFx(sScoredBase, sKnifeFire, 'corp').damageHit).toMatchObject({
      from: 'score-corp',
    });

    // 6. Off-board Corp Identity trigger -> packets from corp-identity (not hand-corp)
    const sIdDmg = cloneState(s0);
    emitSignal(sIdDmg, { type: 'damage', damageType: 'net', amount: 1, byCorp: true });
    sIdDmg.runner.grip.pop();
    expect(detectTableFx(s0, sIdDmg, 'corp').damageHit).toMatchObject({
      from: 'corp-identity',
      fallbackFrom: 'server:hq',
    });

    // 7. The engine names the source (signal sourceId): packets from that card, wherever it sits, over any guess
    const sSrcBase = cloneState(s0);
    const asset = createCardInstance(sSrcBase, '30037');
    asset.isRezzed = true;
    sSrcBase.corp.servers.remote2 = { id: 'remote2', name: 'Remote Server 2', isRemote: true, ice: [], root: [asset] };
    const sSrcDmg = cloneState(sSrcBase);
    emitSignal(sSrcDmg, { type: 'damage', damageType: 'net', amount: 3, byCorp: true, sourceId: asset.instanceId, sourceCode: '30037' });
    sSrcDmg.runner.grip.splice(0, 3);
    expect(detectTableFx(sSrcBase, sSrcDmg, 'corp').damageHit).toMatchObject({
      from: `card:${asset.instanceId}`,
      fallbackFrom: 'server:remote2',
      amount: 3,
    });

    // 8. A scored agenda named as the source still starts at the centerline showcase, not its old server
    const sSrcScore = cloneState(s0);
    sSrcScore.corp.servers.remote1.root = [];
    sSrcScore.corp.scoreArea.push(ag);
    sSrcScore.corp.score += 2;
    emitSignal(sSrcScore, { type: 'damage', damageType: 'net', amount: 1, byCorp: true, sourceId: ag.instanceId, sourceCode: ag.cardCode });
    sSrcScore.runner.grip.pop();
    expect(detectTableFx(s0, sSrcScore, 'corp').damageHit).toMatchObject({ from: 'centerline', fallbackFrom: 'score-corp' });

    // 8b. A Corp identity named as the source strikes from the identity, with its own art (Bangun)
    const sIdSrc = cloneState(s0);
    const corpId = sIdSrc.corp.identity;
    emitSignal(sIdSrc, { type: 'damage', damageType: 'meat', amount: 1, byCorp: true, sourceId: corpId.instanceId, sourceCode: corpId.cardCode });
    sIdSrc.runner.grip.pop();
    expect(detectTableFx(s0, sIdSrc, 'corp').damageHit).toMatchObject({ damageType: 'meat', from: 'corp-identity', sourceCode: corpId.cardCode });

    // 9. Runner self-damage (byCorp false): no strike, only the break (Jeff 12-11)
    const sSelfBase = cloneState(s0);
    sSelfBase.pendingPrompts = [{ id: 'p-x', kind: 'discard', side: 'runner', message: 'x', count: 1 } as never];
    const sSelf = cloneState(sSelfBase);
    emitSignal(sSelf, { type: 'damage', damageType: 'core', amount: 1, byCorp: false });
    sSelf.runner.grip.pop();
    expect(detectTableFx(sSelfBase, sSelf, 'runner').damageHit).toMatchObject({ damageType: 'core', from: null });
  });

  it('exposes corp-identity and board header tab mask anchors and symmetric reverse conduit geometry', () => {
    const s = newGame();
    const corpHtml = renderAs(s, 'corp', seat => (
      <CorpBoard
        gameState={seat.state}
        seat={seat}
        viewer="corp"
        corpCanAct
        runnerCanAct={false}
        isShiftActive={false}
        onInspectCard={() => {}}
        onOpenZone={() => {}}
        onAction={() => {}}
      />
    ));
    expect(corpHtml).toContain('data-testid="corp-identity"');
    expect(corpHtml).toContain('data-board-tab="corp"');

    const runnerHtml = renderAs(s, 'runner', seat => (
      <RunnerBoard
        gameState={seat.state}
        viewer="runner"
        isShiftActive={false}
        onInspectCard={() => {}}
        onOpenZone={() => {}}
      />
    ));
    expect(runnerHtml).toContain('data-board-tab="runner"');

    // Forward and reverse conduit paths share the exact same horizontal seam bus Y
    const fwd = buildCircuitConduitPath(100, 420, 480, 220, 300);
    const rev = buildCircuitConduitPath(480, 220, 100, 420, 300);
    expect(fwd).toContain('300');
    expect(rev).toContain('300');
    expect(fwd.startsWith('M 100 420')).toBe(true);
    expect(rev.startsWith('M 480 220')).toBe(true);
  });
});
