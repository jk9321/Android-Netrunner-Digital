import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createCardInstance, executeAction } from '../src/core';
import { charge, derez, swapIce, syncDerivedStats } from '../src/core/engine/cardEffects';
import { dealDamage } from '../src/core/engine/damage';
import { grantRunSubroutines } from '../src/core/engine/ice';
import { emitSignal, signalReveal } from '../src/core/engine/signals';
import { returnInstalledToHQ, swapInstalledWithHQ } from '../src/core/scripts/liberation/corp/helpers';
import { newViewIds, viewFor } from '../src/core/view';
import { stateFromView } from '../src/core/view/reconstruct';
import {
  BEAT2_HAZARD_DELAY_MS,
  DAMAGE_IMPACT_MS,
  clearTableFx,
  detectTableFx,
  emitTableFx,
  getAiSequenceHoldRemainingMs,
  markedServerOf,
  onGameOverReveal,
  skipGameOverHold,
  useCardCharged,
  useCardDerezzed,
  useCardFlights,
  useCardMoves,
  useCardReveals,
  useClickPulse,
  useCoreHit,
  useCounterDeltas,
  useDamageHits,
  useFlatlineVignette,
  useGameOverFinale,
  useHandHit,
  useHostTethers,
  useIdentityFlip,
  useIdentityPulse,
  useIncomingCard,
  useLockdownPulse,
  useMarkCleared,
  useMarkIdentified,
  useMarkScanServer,
  useMuPulse,
  useRemoteOpened,
  useStatCallout,
  useSubroutineDelta,
  useTagBeams,
} from '../src/ui/tableFx';
import { CardFates } from '../src/ui/components/CardFates';
import { CardView } from '../src/ui/components/CardView';
import { CorpBoard } from '../src/ui/components/CorpBoard';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { GameOverModal } from '../src/ui/components/GameOverModal';
import { DockedHandBar } from '../src/ui/components/HandRow';
import { Pile } from '../src/ui/components/Pile';
import { RunnerBoard } from '../src/ui/components/RunnerBoard';
import { ServerColumn } from '../src/ui/components/ServerColumn';
import { SideStrip } from '../src/ui/components/SideStrip';
import { IdentityPulseRing, resolveTracePlugPoint } from '../src/ui/components/TableFxOverlay';
import { MobileSideStatus } from '../src/ui/mobile/MobileHud';
import { GameStateContext } from '../src/ui/liveValues';
import { TabletopHoverContext } from '../src/ui/tabletopHover';
import { renderAs } from './seatHelpers';
import { installCorpForTest, installIceForTest, newGame, runIntoFirstIce, setIdentity } from './helpers';

const PALISADE = '30072';
const NICO = '30037';
const OFFWORLD = '30067';
const BUILT_TO_LAST = '30059';
const THUNDERBOLT = '34096';
const TELEWORK = '30027';

function readHook<T>(hook: () => T): T {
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

describe('Wired TableHooks animations', () => {
  it('1. Identity trigger pulses identity ring and routes unattributed credit gains from the ID anchor', () => {
    vi.useFakeTimers();
    let s = newGame();
    s.turnNumber = 2;
    setIdentity(s, 'corp', BUILT_TO_LAST);
    const id = installCorpForTest(s, OFFWORLD, 'remote-1');
    const prev = structuredClone(s);
    s = executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' });

    const fx = emitTableFx(prev, s, null);
    expect(fx.hooks.identityFired).toHaveLength(1);
    expect(fx.creditStreams).toContainEqual(expect.objectContaining({ side: 'corp', from: 'corp-identity', to: 'corp-credits' }));
    expect(readHook(() => useIdentityPulse('corp'))).toBeGreaterThan(0);

    const html = renderToStaticMarkup(<IdentityPulseRing side="corp" />);
    expect(html).toContain('data-testid="identity-pulse-corp"');
    expect(html).toContain('fx-id-pulse-corp');

    vi.advanceTimersByTime(800);
    expect(readHook(() => useIdentityPulse('corp'))).toBe(0);
  });

  it('2. Derez sets the card derez hook for plain flip-down without a scan overlay', () => {
    const s = newGame();
    s.turnNumber = 2;
    const iceId = installIceForTest(s, PALISADE, 'hq', true);
    const prev = structuredClone(s);
    const ice = s.corp.servers.hq.ice[0];
    derez(s, ice);

    emitTableFx(prev, s, null);
    expect(readHook(() => useCardDerezzed(iceId))).toBeGreaterThan(0);

    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={ice} size="fit" isFaceDown canPeek />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain('data-derezzed="true"');
  });

  it('3. In-place card reveals emit a RevealFxEvent anchored to the revealed card pile/hand', () => {
    const s = newGame();
    s.turnNumber = 2;
    const prev = structuredClone(s);
    const topRd = s.corp.rd[0];
    signalReveal(s, 'corp', [topRd]);

    emitTableFx(prev, s, null);
    const reveals = readHook(() => useCardReveals());
    expect(reveals).toHaveLength(1);
    expect(reveals[0]).toMatchObject({
      side: 'corp',
      from: 'pile-rd',
      cards: [{ id: topRd.instanceId, code: topRd.cardCode }],
    });
  });

  it('4. Swapped ice emits CardMoveEvent entries with viewer-safe face visibility', () => {
    const s = newGame();
    s.turnNumber = 2;
    const a = installIceForTest(s, PALISADE, 'hq', true);
    const b = installIceForTest(s, PALISADE, 'rd', false);
    const prev = structuredClone(s);
    swapIce(s, a, b);

    emitTableFx(prev, s, null);
    const moves = readHook(() => useCardMoves());
    expect(moves).toHaveLength(2);
    expect(moves.find(m => m.cardId === a)).toMatchObject({ fromServer: 'hq', toServer: 'rd', cardCode: PALISADE });
    // Unrezzed moved ice keeps cardCode null so unrezzed faces never flash during the glide
    expect(moves.find(m => m.cardId === b)).toMatchObject({ fromServer: 'rd', toServer: 'hq', cardCode: null });
  });

  it('5. Counter & hosted-credit deltas render on-card chips (including dropping hosted credits to 0)', () => {
    const s = newGame();
    s.turnNumber = 2;
    const card = createCardInstance(s, TELEWORK);
    card.tokens = { credit: 1 };
    s.runner.rig.resources.push(card);
    const prev = structuredClone(s);
    card.tokens = { credit: 0 };

    emitTableFx(prev, s, null);
    const deltas = readHook(() => useCounterDeltas(card.instanceId));
    expect(deltas).toEqual([expect.objectContaining({ cardId: card.instanceId, counter: 'credit', delta: -1 })]);

    const html = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={card} size="fit" />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(html).toContain(`data-testid="counter-delta-${card.instanceId}"`);
    expect(html).toContain('data-counter-kind="credit"');
    expect(html).toContain('fx-counter-delta');
  });

  it('6. Hosting changes emit chainlink attach/detach HostTetherEvents', () => {
    const s = newGame();
    s.turnNumber = 2;
    const iceId = installIceForTest(s, PALISADE, 'hq', true);
    const trojan = createCardInstance(s, '30004');
    s.runner.rig.programs.push(trojan);

    const prevAttach = structuredClone(s);
    trojan.hostedOnId = iceId;
    emitTableFx(prevAttach, s, null);
    expect(readHook(() => useHostTethers())).toEqual([
      expect.objectContaining({ cardId: trojan.instanceId, hostId: iceId, kind: 'attach' }),
    ]);

    clearTableFx();
    const prevDetach = structuredClone(s);
    trojan.hostedOnId = undefined;
    emitTableFx(prevDetach, s, null);
    expect(readHook(() => useHostTethers())).toEqual([
      expect.objectContaining({ cardId: trojan.instanceId, hostId: iceId, kind: 'detach' }),
    ]);
  });

  it('7. Dynamic subroutine gains emit SubroutineDeltaEvent and highlight newly added rows in EncounterPanel', () => {
    let s = newGame();
    s.turnNumber = 2;
    installIceForTest(s, PALISADE, 'hq', true);
    s = runIntoFirstIce(s, 'hq');
    const prev = structuredClone(s);
    const ice = s.corp.servers.hq.ice[0];
    grantRunSubroutines(s, ice, THUNDERBOLT, 0, 2);

    emitTableFx(prev, s, null);
    expect(readHook(() => useSubroutineDelta(ice.instanceId))).toMatchObject({ iceId: ice.instanceId, delta: 2 });

    const html = renderAs(s, 'runner', () => <EncounterPanel state={s} onAction={() => {}} />);
    expect(html).toContain('data-testid="subroutine-delta-badge"');
    expect(html).toContain('+2 Subs');
    expect(html).toContain('data-sub-gained="true"');
    expect(html).toContain('fx-sub-gained');
  });

  it('8. MU & non-core Hand Size shifts fire immediate MU pill pulse and stat callouts without beams (core damage skips duplicate hand callout)', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    try {
      const s = newGame();
      s.turnNumber = 2;
      const prev = structuredClone(s);
      s.runner.memoryUnitsTotal += 1;
      s.corp.handSizeLimit += 1;

      emitTableFx(prev, s, null);
      // Fires immediately on the MU pill without waiting for a beam to arrive
      expect(readHook(() => useMuPulse())).toBeGreaterThan(0);
      expect(readHook(() => useStatCallout('runner-mu'))).toMatchObject({ label: '+1 MU', tone: 'mu' });
      expect(readHook(() => useStatCallout('corp-hand'))).toMatchObject({ label: '+1 Max', tone: 'mu' });

      const html = renderAs(
        s,
        'runner',
        () => <SideStrip side="runner" state={s} viewer="runner" edge="bottom" onInspect={() => {}} onOpenZone={() => {}} />,
      );
      expect(html).toContain('data-testid="stat-callout-runner-mu"');
      expect(html).toContain('fx-mu-pulse');

      // Core damage shrinking Runner hand size keeps the core damage callout rather than adding a "+/- Max" hand-size callout
      const prevCore = structuredClone(s);
      s.runner.coreDamage += 1;
      syncDerivedStats(s);
      const coreFx = detectTableFx(prevCore, s, null);
      expect(coreFx.callouts.filter(c => c.slot === 'runner-hand' && c.tone === 'mu')).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('run-only credit pool changes surface a Run callout when main credits are unchanged', () => {
    let s = newGame();
    s.turnNumber = 2;
    installCorpForTest(s, NICO, 'remote-1', true);
    installIceForTest(s, PALISADE, 'hq', true);
    s = runIntoFirstIce(s, 'hq');
    const prev = structuredClone(s);
    s.activeRun!.bonusCredits += 3;

    const fx = detectTableFx(prev, s, null);
    expect(fx.callouts).toContainEqual({ slot: 'runner-credits', label: '+3 Run', tone: 'credit-up', side: 'runner' });
  });

  it('keeps in-board FX, card flips, piles, and hand dock layout-stable during animations (issue #88)', () => {
    const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    // Extract keyframes that run inside overflow-auto AutoFit containers and ensure none scale > 1
    for (const name of ['fx-id-pulse', 'fx-card-pulse', 'fx-counter-delta', 'fx-charge-ring', 'fx-remote-open-shell', 'fx-mark-brackets', 'fx-mark-brackets-out']) {
      const m = css.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`));
      expect(m, `missing @keyframes ${name}`).not.toBeNull();
      const scales = [...m![1].matchAll(/scale\(([^)]+)\)/g)].flatMap(match =>
        match[1].split(',').map(v => parseFloat(v.trim())),
      );
      for (const sVal of scales) {
        expect(sVal, `${name} scale(${sVal}) overflows AutoFit containers`).toBeLessThanOrEqual(1);
      }
    }
    expect(css).toMatch(/\.fx-boost-pulse\s*\{[^}]*animation:\s*fx-card-pulse/);
    expect(css).toMatch(/\.fx-breach-wave::after\s*\{[^}]*animation:\s*fx-card-pulse/);
    expect(css).toMatch(/\.fx-mark-pulse\s*\{[^}]*animation:\s*fx-card-pulse/);

    // CardView uses 2D horizontal flip (no transformPerspective) and clips face-down counter pops
    const s = newGame();
    const faceDown = createCardInstance(s, PALISADE);
    const cardHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <CardView card={faceDown} isFaceDown canPeek={false} size="fit" />
      </GameStateContext.Provider>,
    );
    expect(cardHtml).not.toContain('perspective(');
    expect(cardHtml).toContain('overflow-hidden');

    // Fixed-size Pile box is marked data-auto-fit-ignore so topCard/count swaps don't trigger spurious AutoFit passes
    const pileHtml = renderToStaticMarkup(<Pile label="Heap" count={1} side="runner" size="fit-sm" testId="pile-heap" />);
    expect(pileHtml).toContain('data-auto-fit-ignore=""');

    // DockedHandBar locks label height (20px) and empty-hand height so inline callouts & empty hands never jump the boards
    const dockHtml = renderToStaticMarkup(
      <DockedHandBar
        side="runner"
        position="bottom"
        cards={[]}
        handSizeLimit={5}
        isSelectable={false}
        selectedCardId={null}
        onSelect={() => {}}
        discardedIds={new Set()}
      />,
    );
    expect(dockHtml).toContain('data-testid="hand-label-runner"');
    expect(dockHtml).toContain('h-[20px]');
    expect(dockHtml).toContain('min-h-[calc(var(--card-h)+4px)]');

    // CardFates overlay isolates layout and clips overflow
    const fatesHtml = renderToStaticMarkup(<CardFates fates={[]} />);
    expect(fatesHtml).toContain('overflow-hidden');
    expect(fatesHtml).toContain('[contain:layout_style]');
  });

  it('9. Runner mark identification plays 3-central roulette scan, locks brackets + fading Marked toast, and plays drop-off animation at turn end', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    try {
      const s = newGame();
      s.turnNumber = 2;
      s.activePlayer = 'runner';
      expect(markedServerOf(s)).toBeNull();

      const prev = structuredClone(s);
      s.turnFlags['mark:archives'] = 1;
      expect(markedServerOf(s)).toBe('archives');

      const fx = emitTableFx(prev, s, null);
      expect(fx.markIdentified).toEqual({ serverId: 'archives' });
      // During the 3-central scan, a central server is highlighted before locking onto Archives
      expect(readHook(() => useMarkScanServer())).toBe('hq');
      expect(readHook(() => useMarkIdentified())).toBeNull();

      // After roulette completes (~325ms), lock-in pulse + fading Marked toast engage on Archives
      vi.advanceTimersByTime(360);
      expect(readHook(() => useMarkScanServer())).toBeNull();
      expect(readHook(() => useMarkIdentified())).toMatchObject({ serverId: 'archives' });

      const archivesHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <ServerColumn server={s.corp.servers.archives} activePlayer="runner" perspective="runner" />
        </GameStateContext.Provider>,
      );
      expect(archivesHtml).toContain('data-marked-server="true"');
      expect(archivesHtml).toContain('data-testid="mark-brackets"');
      expect(archivesHtml).toContain('data-testid="mark-lock-pulse"');
      expect(archivesHtml).toContain('data-testid="mark-hud-tag"');
      expect(archivesHtml).toContain('Marked');

      const hqHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <ServerColumn server={s.corp.servers.hq} activePlayer="runner" perspective="runner" />
        </GameStateContext.Provider>,
      );
      expect(hqHtml).not.toContain('data-marked-server="true"');
      expect(hqHtml).not.toContain('data-testid="mark-brackets"');

      // When the turn ends and turnFlags clear, mark plays the drop-off bracket animation then clears
      const prevEnd = structuredClone(s);
      delete s.turnFlags['mark:archives'];
      const clearFx = emitTableFx(prevEnd, s, null);
      expect(clearFx.markCleared).toEqual({ serverId: 'archives' });
      expect(readHook(() => useMarkIdentified())).toBeNull();
      expect(readHook(() => useMarkCleared())).toMatchObject({ serverId: 'archives' });
      expect(markedServerOf(s)).toBeNull();

      const clearingHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <ServerColumn server={s.corp.servers.archives} activePlayer="corp" perspective="runner" />
        </GameStateContext.Provider>,
      );
      expect(clearingHtml).toContain('data-testid="mark-brackets-out"');
      expect(clearingHtml).toContain('fx-mark-brackets-out');

      vi.advanceTimersByTime(340);
      expect(readHook(() => useMarkCleared())).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('10. Boomerang chosenCardId renders target badges on both cards and emits an amber target tether', () => {
    const s = newGame();
    s.turnNumber = 2;
    const iceId = installIceForTest(s, PALISADE, 'hq', true);
    const boomerang = createCardInstance(s, '26075');
    s.runner.rig.hardware.push(boomerang);

    const prev = structuredClone(s);
    boomerang.chosenCardId = iceId;
    emitTableFx(prev, s, null);

    expect(readHook(() => useHostTethers())).toEqual([
      expect.objectContaining({ cardId: boomerang.instanceId, hostId: iceId, kind: 'target' }),
    ]);

    const runnerHtml = renderAs(s, 'runner', () => (
      <RunnerBoard gameState={s} viewer="runner" onInspectCard={() => {}} onOpenZone={() => {}} isShiftActive={false} />
    ));
    expect(runnerHtml).toContain(`data-testid="chosen-target-${boomerang.instanceId}"`);
    expect(runnerHtml).toContain('HQ ice 1 · Palisade');

    const ice = s.corp.servers.hq.ice[0];
    const corpHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <ServerColumn
          server={s.corp.servers.hq}
          activePlayer="runner"
          perspective="runner"
          chosenForIce={c => (c.instanceId === ice.instanceId ? [boomerang] : [])}
        />
      </GameStateContext.Provider>,
    );
    expect(corpHtml).toContain(`data-testid="chosen-by-${iceId}"`);
    expect(corpHtml).toContain('Boomerang');
  });

  it('11. Returning an installed Corp card to HQ (Hermes / swap) emits a return flight, never a staged Trashed animation', () => {
    const s = newGame();
    s.turnNumber = 2;
    const cardId = installCorpForTest(s, OFFWORLD, 'remote-1', false);
    const installed = s.corp.servers['remote-1'].root.find(c => c.instanceId === cardId)!;

    // Build masked Runner views before & after Hermes bounces the unrezzed card to HQ
    let runnerIds = newViewIds();
    const prevRunnerView = viewFor(s, 'runner', runnerIds, 'g1');
    runnerIds = prevRunnerView.ids;
    const prevRunnerState = stateFromView(prevRunnerView.view);
    const prevCorpState = structuredClone(s);

    expect(returnInstalledToHQ(s, installed)).toBe(true);

    const nextRunnerView = viewFor(s, 'runner', runnerIds, 'g1');
    const nextRunnerState = stateFromView(nextRunnerView.view);

    // Runner masked view: HQ holds hidden placeholders, yet Hermes must emit `return` -> hand-corp and zero `trash` flights
    const runnerFx = detectTableFx(prevRunnerState, nextRunnerState, 'corp');
    expect(runnerFx.cardFlights.filter(f => f.kind === 'trash')).toEqual([]);
    expect(runnerFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'corp',
        from: 'server:remote-1',
        to: 'hand-corp',
        cardCode: null,
        badge: 'Returned',
      }),
    );

    // Corp view: exact instanceId lands in HQ -> also emits `return` -> hand-corp and zero `trash` flights
    const corpFx = detectTableFx(prevCorpState, s, 'runner');
    expect(corpFx.cardFlights.filter(f => f.kind === 'trash')).toEqual([]);
    expect(corpFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'corp',
        from: 'server:remote-1',
        to: 'hand-corp',
        cardCode: null,
        badge: 'Returned',
      }),
    );

    // Tatu-Bola / Project Yagi-Uda swap in masked Runner view (net HQ count delta is 0): still emits `return`, never `trash`
    const sSwap = newGame();
    sSwap.turnNumber = 2;
    const swapTargetId = installCorpForTest(sSwap, OFFWORLD, 'remote-1', false);
    const swapTarget = sSwap.corp.servers['remote-1'].root.find(c => c.instanceId === swapTargetId)!;
    const incoming = sSwap.corp.hq[0];
    let swapIds = newViewIds();
    const prevSwapView = viewFor(sSwap, 'runner', swapIds, 'g2');
    swapIds = prevSwapView.ids;
    expect(swapInstalledWithHQ(sSwap, swapTarget, incoming)).toBe(true);
    const nextSwapView = viewFor(sSwap, 'runner', swapIds, 'g2');
    const swapFx = detectTableFx(stateFromView(prevSwapView.view), stateFromView(nextSwapView.view), 'corp');
    expect(swapFx.cardFlights.filter(f => f.kind === 'trash')).toEqual([]);
    expect(swapFx.cardFlights).toContainEqual(
      expect.objectContaining({ kind: 'return', side: 'corp', from: 'server:remote-1', to: 'hand-corp', badge: 'Returned' }),
    );
  });

  it('12. Facedown Corp server trash still stages TRASHED, while R&D and Runner rig returns emit return flights', () => {
    // Unrezzed Corp card trashed facedown into Archives in masked Runner view -> still staged `trash`
    const sTrash = newGame();
    sTrash.turnNumber = 2;
    const trashedId = installCorpForTest(sTrash, OFFWORLD, 'remote-1', false);
    let trashIds = newViewIds();
    const prevTrashView = viewFor(sTrash, 'runner', trashIds, 'g3');
    trashIds = prevTrashView.ids;
    const [removed] = sTrash.corp.servers['remote-1'].root.splice(
      sTrash.corp.servers['remote-1'].root.findIndex(c => c.instanceId === trashedId),
      1,
    );
    sTrash.corp.archives.faceDown.push(removed);
    const nextTrashView = viewFor(sTrash, 'runner', trashIds, 'g3');
    const trashFx = detectTableFx(stateFromView(prevTrashView.view), stateFromView(nextTrashView.view), 'corp');
    expect(trashFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'trash',
        side: 'corp',
        from: 'server:remote-1',
        to: 'pile-archives',
        cardCode: null,
        badge: 'Trashed',
        staged: true,
      }),
    );

    // Installed Corp card returned to R&D in masked Runner view -> `return` to pile-rd, no `trash`
    const sRd = newGame();
    sRd.turnNumber = 2;
    const rdIceId = installIceForTest(sRd, PALISADE, 'hq', true);
    let rdIds = newViewIds();
    const prevRdView = viewFor(sRd, 'runner', rdIds, 'g4');
    rdIds = prevRdView.ids;
    const [bouncedIce] = sRd.corp.servers.hq.ice.splice(
      sRd.corp.servers.hq.ice.findIndex(c => c.instanceId === rdIceId),
      1,
    );
    sRd.corp.rd.push(bouncedIce);
    const nextRdView = viewFor(sRd, 'runner', rdIds, 'g4');
    const rdFx = detectTableFx(stateFromView(prevRdView.view), stateFromView(nextRdView.view), 'corp');
    expect(rdFx.cardFlights.filter(f => f.kind === 'trash')).toEqual([]);
    expect(rdFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'corp',
        from: 'server:hq',
        to: 'pile-rd',
        cardCode: PALISADE,
        badge: 'Returned',
      }),
    );

    // Runner rig card returned to Grip and Stack -> `return` flights, no `trash`
    const sRig = newGame();
    sRig.turnNumber = 2;
    const hw = createCardInstance(sRig, TELEWORK);
    sRig.runner.rig.resources.push(hw);
    const prevRig = structuredClone(sRig);
    sRig.runner.rig.resources.pop();
    sRig.runner.grip.push(hw);
    const gripFx = detectTableFx(prevRig, sRig, 'corp');
    expect(gripFx.cardFlights.filter(f => f.kind === 'trash')).toEqual([]);
    expect(gripFx.cardFlights).toContainEqual(
      expect.objectContaining({
        kind: 'return',
        side: 'runner',
        from: 'rig-resources',
        to: 'hand-runner',
        cardCode: TELEWORK,
        badge: 'Returned',
      }),
    );
  });

  it('13. Charging a card plays the Capacitor Implosion glow/ring converging on the power counter before showing +1', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    try {
      const s = newGame();
      s.turnNumber = 2;
      const card = createCardInstance(s, TELEWORK);
      card.tokens = { power: 2 };
      s.runner.rig.resources.push(card);

      const prev = structuredClone(s);
      expect(charge(s, card, 'Flux Capacitor')).toBe(true);
      expect(card.tokens.power).toBe(3);

      emitTableFx(prev, s, null);

      // Immediately: Capacitor Implosion glow + dual ring engage, while +1 delta waits for convergence (~320ms)
      expect(readHook(() => useCardCharged(card.instanceId))).toBeGreaterThan(0);
      expect(readHook(() => useCounterDeltas(card.instanceId))).toBeNull();

      const chargingHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <TabletopHoverContext.Provider value={true}>
            <CardView card={card} size="fit" />
          </TabletopHoverContext.Provider>
        </GameStateContext.Provider>,
      );
      expect(chargingHtml).toContain(`data-testid="charge-fx-${card.instanceId}"`);
      expect(chargingHtml).toContain('fx-charge-glow');
      expect(chargingHtml).toContain('fx-charge-ring');
      expect(chargingHtml).toContain('fx-charge-badge-impact');

      // Right as the ring converges onto the power badge (~320ms), +1 power counter delta pops
      vi.advanceTimersByTime(340);
      expect(readHook(() => useCounterDeltas(card.instanceId))).toEqual([
        expect.objectContaining({ cardId: card.instanceId, counter: 'power', delta: 1 }),
      ]);

      // Spending a power counter should show -1 immediately without playing the charge implosion
      clearTableFx();
      const prevSpend = structuredClone(s);
      card.tokens.power = 2;
      emitTableFx(prevSpend, s, null);
      expect(readHook(() => useCardCharged(card.instanceId))).toBe(0);
      expect(readHook(() => useCounterDeltas(card.instanceId))).toEqual([
        expect.objectContaining({ cardId: card.instanceId, counter: 'power', delta: -1 }),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('14. Creating a new remote server plays the Mirror Unfold animation on that ServerColumn and clears after completion', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    try {
      const s = newGame();
      s.turnNumber = 2;
      const prev = structuredClone(s);
      installCorpForTest(s, OFFWORLD, 'remote-1', false);

      const fx = emitTableFx(prev, s, null);
      expect(fx.openedRemotes).toEqual(['remote-1']);
      expect(readHook(() => useRemoteOpened('remote-1'))).toBeGreaterThan(0);
      expect(readHook(() => useRemoteOpened('hq'))).toBe(0);

      const remoteHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <ServerColumn server={s.corp.servers['remote-1']} activePlayer="corp" perspective="corp" />
        </GameStateContext.Provider>,
      );
      expect(remoteHtml).toContain('fx-remote-open');
      expect(remoteHtml).toContain('data-testid="remote-open-remote-1"');
      expect(remoteHtml).toContain('fx-remote-open-shell');

      const hqHtml = renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <ServerColumn server={s.corp.servers.hq} activePlayer="corp" perspective="corp" />
        </GameStateContext.Provider>,
      );
      expect(hqHtml).not.toContain('fx-remote-open');

      vi.advanceTimersByTime(500);
      expect(readHook(() => useRemoteOpened('remote-1'))).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('15. Effect click losses, hand damage, and core damage trigger unified hit-shake while standard click spends stay quiet', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    try {
      // Standard action click spend (-1 click outside run/prompt/window) stays completely quiet
      const sQuiet = newGame();
      sQuiet.turnNumber = 2;
      sQuiet.activePlayer = 'runner';
      sQuiet.runner.clicks = 4;
      const prevQuiet = structuredClone(sQuiet);
      sQuiet.runner.clicks = 3;
      const quietFx = emitTableFx(prevQuiet, sQuiet, null);
      expect(quietFx.clickPulses).toEqual([]);
      expect(readHook(() => useClickPulse('runner'))).toBeNull();

      // Mid-run effect click loss (e.g. lose-click subroutine / bioroid) pulses crimson + shakes click pill
      clearTableFx();
      let sRun = newGame();
      sRun.turnNumber = 2;
      sRun.activePlayer = 'runner';
      sRun.runner.clicks = 4;
      installIceForTest(sRun, PALISADE, 'hq', true);
      sRun = runIntoFirstIce(sRun, 'hq');
      const prevRunLoss = structuredClone(sRun);
      sRun.runner.clicks -= 1;
      const runLossFx = emitTableFx(prevRunLoss, sRun, null);
      expect(runLossFx.clickPulses).toEqual([{ side: 'runner', kind: 'loss' }]);
      expect(readHook(() => useClickPulse('runner'))).toMatchObject({ kind: 'loss' });
      expect(readHook(() => useStatCallout('runner-clicks'))).toMatchObject({ label: '−1', tone: 'damage' });
      const lossStrip = renderAs(sRun, 'runner', () => (
        <SideStrip side="runner" state={sRun} viewer="runner" edge="bottom" onInspect={() => {}} onOpenZone={() => {}} />
      ));
      expect(lossStrip).toContain('fx-hit-shake');
      expect(lossStrip).toContain('fx-click-loss-fill');
      expect(lossStrip).toContain('fx-click-loss-ring');

      // Creative Commission (costs 1 click to play + loses 1 click via effect -> -2 total, effectLost = 1)
      clearTableFx();
      const sCC = newGame();
      sCC.turnNumber = 2;
      sCC.activePlayer = 'runner';
      sCC.runner.clicks = 4;
      const prevCC = structuredClone(sCC);
      emitSignal(sCC, { type: 'play', side: 'runner', cardCode: '30020', fromHand: true });
      sCC.runner.clicks = 2;
      const ccFx = detectTableFx(prevCC, sCC, null);
      expect(ccFx.clickPulses).toEqual([{ side: 'runner', kind: 'loss' }]);
      expect(ccFx.callouts).toContainEqual(expect.objectContaining({ slot: 'runner-clicks', label: '−1' }));

      // Core + hand damage triggers timed hand-hit shake/flash on DockedHandBar and core-damage pill shake/flash
      clearTableFx();
      const sDmg = newGame();
      sDmg.turnNumber = 2;
      sDmg.activePlayer = 'corp';
      const prevDmg = structuredClone(sDmg);
      dealDamage(sDmg, 'core', 1);
      emitTableFx(prevDmg, sDmg, null);
      vi.advanceTimersByTime(700);
      expect(readHook(() => useHandHit('runner'))).toBeGreaterThan(0);
      expect(readHook(() => useCoreHit())).toBeGreaterThan(0);

      const dockHtml = renderToStaticMarkup(
        <DockedHandBar
          side="runner"
          position="bottom"
          cards={sDmg.runner.grip}
          handSizeLimit={sDmg.runner.handSizeLimit}
          isSelectable={false}
          selectedCardId={null}
          onSelect={() => {}}
          discardedIds={new Set()}
        />,
      );
      expect(dockHtml).toContain('data-testid="hand-damage-flash"');
      expect(dockHtml).toContain('fx-hand-hit-flash');
      expect(dockHtml).toContain('fx-hand-recoil');

      const coreStrip = renderAs(sDmg, 'runner', () => (
        <SideStrip side="runner" state={sDmg} viewer="runner" edge="bottom" onInspect={() => {}} onOpenZone={() => {}} />
      ));
      expect(coreStrip).toContain('data-testid="runner-core-damage"');
      expect(coreStrip).toContain('fx-core-stamp');
      expect(coreStrip).toContain('fx-core-ring');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('16. Overlapping center-staged spotlights (multi-access trash + steal, or simultaneous multi-trash) take side-by-side centerline lanes', () => {
    vi.useFakeTimers();
    try {
      // Case A: Multi-access back-to-back — Card 1 trashed staged (lane 0), then 250ms later Card 2 stolen (lane +1)
      const s = newGame();
      s.turnNumber = 2;
      s.activePlayer = 'runner';
      const trashId = installCorpForTest(s, NICO, 'remote-1', true);
      const agendaId = installCorpForTest(s, OFFWORLD, 'remote-1', false);

      const prev1 = structuredClone(s);
      const [trashed] = s.corp.servers['remote-1'].root.splice(
        s.corp.servers['remote-1'].root.findIndex(c => c.instanceId === trashId),
        1,
      );
      s.corp.archives.faceUp.push(trashed);
      emitTableFx(prev1, s, null);

      let flights = readHook(() => useCardFlights());
      expect(flights).toHaveLength(1);
      expect(flights[0]).toMatchObject({ kind: 'trash', staged: true, stageLane: 0 });

      // 250ms later (while Trashed spotlight is still active), Runner steals the agenda -> takes lane +1 side-by-side
      vi.advanceTimersByTime(250);
      const prev2 = structuredClone(s);
      const [agenda] = s.corp.servers['remote-1'].root.splice(
        s.corp.servers['remote-1'].root.findIndex(c => c.instanceId === agendaId),
        1,
      );
      s.runner.scoreArea.push(agenda);
      s.runner.score += 2;
      emitTableFx(prev2, s, null);

      flights = readHook(() => useCardFlights());
      expect(flights).toHaveLength(2);
      expect(flights.find(f => f.kind === 'trash' && f.staged)?.stageLane).toBe(0);
      expect(flights.find(f => f.kind === 'score')?.stageLane).toBe(1);

      // After both expire, next single spotlight returns cleanly to center (lane 0)
      vi.advanceTimersByTime(2000);
      expect(readHook(() => useCardFlights())).toHaveLength(0);

      // Case B: Simultaneous trash + score in the same step -> symmetrical side-by-side pair (-0.5 and +0.5)
      const sBoth = newGame();
      sBoth.turnNumber = 2;
      const b1 = installCorpForTest(sBoth, NICO, 'remote-1', true);
      const b2 = installCorpForTest(sBoth, OFFWORLD, 'remote-1', true);
      const prevBoth = structuredClone(sBoth);
      const root = sBoth.corp.servers['remote-1'].root;
      const [c1] = root.splice(root.findIndex(c => c.instanceId === b1), 1);
      const [c2] = root.splice(root.findIndex(c => c.instanceId === b2), 1);
      sBoth.corp.archives.faceUp.push(c1);
      sBoth.runner.scoreArea.push(c2);
      sBoth.runner.score += 2;
      emitTableFx(prevBoth, sBoth, null);

      const bothFlights = readHook(() => useCardFlights());
      const scoreFlight = bothFlights.find(f => f.kind === 'score');
      const trashFlight = bothFlights.find(f => f.kind === 'trash' && f.staged);
      expect(scoreFlight?.stageLane).toBe(-0.5);
      expect(scoreFlight?.delayMs ?? 0).toBe(0);
      expect(trashFlight?.stageLane).toBe(0.5);
      expect(trashFlight?.delayMs).toBe(110);
    } finally {
      vi.useRealTimers();
    }
  });

  it('17. Run circuit conduit plug point tracks the bottom of RunnerTraceIndicator up the server stack (and top when mirrored)', () => {
    const box = { left: 100, top: 50 };
    const serverRect = { left: 300, right: 440, top: 80, bottom: 380, width: 140 };
    const outerIceSlot = { left: 309, top: 280, bottom: 368, width: 122, height: 88 };
    const innerIceSlot = { left: 309, top: 184, bottom: 272, width: 122, height: 88 };
    const rootSlot = { left: 309, top: 104, bottom: 176, width: 122, height: 72 };

    // Runner on bottom: plug point stays attached to bottom of the active RunnerTraceIndicator bar (-6px inset) and rises as Runner progresses
    const pOuter = resolveTracePlugPoint(serverRect, outerIceSlot, box, true);
    const pInner = resolveTracePlugPoint(serverRect, innerIceSlot, box, true);
    const pRoot = resolveTracePlugPoint(serverRect, rootSlot, box, true);
    expect(pOuter).toEqual({ x: 203.5, y: 312 });
    expect(pInner).toEqual({ x: 203.5, y: 216 });
    expect(pRoot).toEqual({ x: 203.5, y: 120 });
    expect(pRoot.y).toBeLessThan(pInner.y);
    expect(pInner.y).toBeLessThan(pOuter.y);

    // Mirrored board (Corp on bottom, Runner on top): attaches to top edge (+6px inset) of active indicator
    const pMirrored = resolveTracePlugPoint(serverRect, innerIceSlot, box, false);
    expect(pMirrored).toEqual({ x: 203.5, y: 140 });

    // Fallback when no indicator slot is mounted
    expect(resolveTracePlugPoint(serverRect, null, box, true)).toEqual({ x: 204, y: 308 });
  });

  it('18. Multi-effect cards stagger Beat 2 damage behind Beat 1 spotlight (Fujii Asset Retrieval)', () => {
    const FUJII = '34040';
    vi.useFakeTimers();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      const s = newGame();
      s.turnNumber = 2;
      const fujiiId = installCorpForTest(s, FUJII, 'remote-1', false);
      const fujiiCard = s.corp.servers['remote-1'].root.find(c => c.instanceId === fujiiId)!;
      fujiiCard.advancementCounters = 3;
      const prev = structuredClone(s);

      // Score Fujii Asset Retrieval (non-lethal: Runner has 4 cards in Grip, takes 2 net damage)
      s.corp.servers['remote-1'].root = [];
      s.corp.scoreArea.push(fujiiCard);
      s.corp.score += 2;
      dealDamage(s, 'net', 2, true, { source: fujiiCard });

      const emitted = emitTableFx(prev, s, 'corp');
      expect(emitted.beat2Sound).toBe('damage');
      expect(emitted.beat2SoundDelayMs).toBeGreaterThanOrEqual(BEAT2_HAZARD_DELAY_MS);
      expect(getAiSequenceHoldRemainingMs()).toBeGreaterThan(0);

      // t = 0ms (Beat 1): score spotlight is live; the damage hit mounts now (holding the lost cards in place)
      // with its strike timed for Beat 2, and the Grip hit waits for the impact
      const flights = readHook(() => useCardFlights());
      expect(flights.some(f => f.kind === 'score' && f.cardCode === FUJII)).toBe(true);
      expect(flights.some(f => f.kind === 'trash' && f.from === 'hand-runner')).toBe(false);
      const hits = readHook(() => useDamageHits());
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ damageType: 'net', from: 'centerline', startMs: BEAT2_HAZARD_DELAY_MS, impactMs: BEAT2_HAZARD_DELAY_MS + DAMAGE_IMPACT_MS.net });
      expect(hits[0].lost).toHaveLength(2);
      expect(readHook(() => useHandHit('runner'))).toBe(0);
      expect(readHook(() => useStatCallout('runner-hand'))).toBeNull();

      // Beat 2 starts (700ms): the ghosts are flying, the Grip hasn't been hit yet
      vi.advanceTimersByTime(BEAT2_HAZARD_DELAY_MS);
      expect(readHook(() => useHandHit('runner'))).toBe(0);

      // The net strike lands: Grip recoils + −2 DMG callout pops
      vi.advanceTimersByTime(DAMAGE_IMPACT_MS.net);
      expect(readHook(() => useHandHit('runner'))).toBeGreaterThan(0);
      expect(readHook(() => useStatCallout('runner-hand'))).toMatchObject({ label: '−2 DMG', tone: 'damage' });
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      vi.useRealTimers();
    }
  });

  it('19. Game Over holds Beat 3 for flatline & 7th-point wins, skips cleanly, and stays instant on concede', () => {
    const FUJII = '34040';
    vi.useFakeTimers();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      // A. Fujii -> Flatline: holds GameOverModal, fires crimson vignette at Beat 2 impact, reveals at Beat 3
      const sFlat = newGame();
      sFlat.turnNumber = 4;
      sFlat.runner.grip = sFlat.runner.grip.slice(0, 1);
      const fujiiId = installCorpForTest(sFlat, FUJII, 'remote-1', false);
      const fujiiCard = sFlat.corp.servers['remote-1'].root.find(c => c.instanceId === fujiiId)!;
      fujiiCard.advancementCounters = 3;
      const prevFlat = structuredClone(sFlat);

      sFlat.corp.servers['remote-1'].root = [];
      sFlat.corp.scoreArea.push(fujiiCard);
      sFlat.corp.score += 2;
      dealDamage(sFlat, 'net', 2, true, { source: fujiiCard });

      const flatFx = emitTableFx(prevFlat, sFlat, 'corp');
      expect(flatFx.gameOverHoldMs).toBeGreaterThan(BEAT2_HAZARD_DELAY_MS + 600);
      let revealed = 0;
      onGameOverReveal(() => {
        revealed += 1;
      });

      let finale = readHook(() => useGameOverFinale());
      expect(finale.holding).toBe(true);
      expect(finale.finalPlay).toMatchObject({
        cardCode: FUJII,
        badge: 'FLATLINE',
        headline: 'Fujii Asset Retrieval',
        tone: 'damage',
      });
      expect(finale.finalPlay?.detail).toContain('2 net damage');
      expect(readHook(() => useFlatlineVignette())).toBe(0);
      expect(revealed).toBe(0);

      // Crimson vignette triggers right on Beat 2 Grip impact
      vi.advanceTimersByTime(BEAT2_HAZARD_DELAY_MS + 480);
      expect(readHook(() => useFlatlineVignette())).toBeGreaterThan(0);
      expect(readHook(() => useGameOverFinale()).holding).toBe(true);

      // Beat 3 completes -> GameOverModal releases with dramaticEntrance armed and reveal callback fires
      vi.advanceTimersByTime(flatFx.gameOverHoldMs);
      finale = readHook(() => useGameOverFinale());
      expect(finale.holding).toBe(false);
      expect(finale.dramaticEntrance).toBe(true);
      expect(finale.finalPlay?.cardCode).toBe(FUJII);
      expect(revealed).toBe(1);

      // B. 7th Agenda Point win + click/Space skip releases immediately without dramatic banner wait
      clearTableFx();
      const sWin = newGame();
      sWin.turnNumber = 5;
      sWin.runner.score = 5;
      const offId = installCorpForTest(sWin, OFFWORLD, 'remote-1', false);
      const prevWin = structuredClone(sWin);
      const [offCard] = sWin.corp.servers['remote-1'].root.splice(
        sWin.corp.servers['remote-1'].root.findIndex(c => c.instanceId === offId),
        1,
      );
      sWin.runner.scoreArea.push(offCard);
      sWin.runner.score = 7;
      sWin.winner = 'runner';
      sWin.winReason = 'Runner scored 7 agenda points!';

      const winFx = emitTableFx(prevWin, sWin, 'corp');
      expect(winFx.gameOverHoldMs).toBeGreaterThanOrEqual(800);
      expect(winFx.gameOverHoldMs).toBeLessThan(1200);
      let skippedReveal = 0;
      onGameOverReveal(() => {
        skippedReveal += 1;
      });
      expect(readHook(() => useGameOverFinale())).toMatchObject({
        holding: true,
        dramaticEntrance: true,
        finalPlay: {
          cardCode: OFFWORLD,
          badge: 'STOLEN',
          headline: 'Offworld Office',
          tone: 'score',
        },
      });
      skipGameOverHold();
      expect(readHook(() => useGameOverFinale())).toMatchObject({ holding: false, dramaticEntrance: false });
      expect(skippedReveal).toBe(1);

      // C. Concede stays instant (0ms hold, no Final Play card strip, no dramatic banner)
      clearTableFx();
      const sConc = newGame();
      sConc.turnNumber = 3;
      const prevConc = structuredClone(sConc);
      executeAction(sConc, { type: 'CONCEDE', player: 'runner' });
      const concFx = emitTableFx(prevConc, sConc, 'corp');
      expect(concFx.gameOverHoldMs).toBe(0);
      expect(readHook(() => useGameOverFinale())).toEqual({ holding: false, finalPlay: null, dramaticEntrance: false });
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      vi.useRealTimers();
    }
  });

  it('20. GameOverModal renders Final Play strip and all 4 bespoke victory animations cleanly', () => {
    const flatlineHtml = renderToStaticMarkup(
      <GameOverModal
        winner="corp"
        reason="Runner flatlined"
        corpScore={6}
        runnerScore={5}
        turnNumber={7}
        humanSide="runner"
        dramaticEntrance
        finalPlay={{
          cardCode: '34040',
          cardTitle: 'Fujii Asset Retrieval',
          badge: 'FLATLINE',
          headline: 'Fujii Asset Retrieval',
          detail: 'Dealt 2 net damage (1 card in Grip)',
          tone: 'damage',
        }}
        onInspectCard={() => {}}
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
      />,
    );
    expect(flatlineHtml).toContain('data-testid="game-over-signal-banner"');
    expect(flatlineHtml).toContain('data-victory-kind="flatline"');
    expect(flatlineHtml).toContain('fx-gameover-ecg');
    expect(flatlineHtml).toContain('NET DAMAGE · SIGNAL TERMINATED');
    expect(flatlineHtml).toContain('FLATLINED');
    expect(flatlineHtml).toContain('fx-gameover-aperture');
    expect(flatlineHtml).toContain('fx-gameover-stagger-1');
    expect(flatlineHtml).toContain('fx-gameover-stagger-2');
    expect(flatlineHtml).toContain('fx-gameover-stagger-3');
    expect(flatlineHtml).toContain('data-testid="game-over-final-play"');
    expect(flatlineHtml).toContain('Fujii Asset Retrieval');
    expect(flatlineHtml).toContain('Dealt 2 net damage (1 card in Grip)');

    const runnerWinHtml = renderToStaticMarkup(
      <GameOverModal
        winner="runner"
        reason="Runner scored 7 agenda points!"
        corpScore={4}
        runnerScore={7}
        humanSide="runner"
        dramaticEntrance
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
      />,
    );
    expect(runnerWinHtml).toContain('data-victory-kind="runner_agenda"');
    expect(runnerWinHtml).toContain('DATA EXTRACTION COMPLETE');
    expect(runnerWinHtml.match(/fx-gameover-pip-lock/g)?.length).toBe(7);

    const corpWinHtml = renderToStaticMarkup(
      <GameOverModal
        winner="corp"
        reason="Corp scored 7 agenda points!"
        corpScore={7}
        runnerScore={4}
        humanSide="corp"
        dramaticEntrance
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
      />,
    );
    expect(corpWinHtml).toContain('data-victory-kind="corp_agenda"');
    expect(corpWinHtml).toContain('DIRECTIVE COMPLETE');
    expect(corpWinHtml.match(/fx-gameover-corp-bar/g)?.length).toBe(7);

    const deckoutHtml = renderToStaticMarkup(
      <GameOverModal
        winner="runner"
        reason="Corp decked out (R&D is empty)"
        corpScore={4}
        runnerScore={5}
        humanSide="runner"
        dramaticEntrance
        onDeckSelect={() => {}}
        minimized={false}
        onMinimizedChange={() => {}}
      />,
    );
    expect(deckoutHtml).toContain('data-victory-kind="deckout"');
    expect(deckoutHtml).toContain('R&amp;D DEPLETED');
    expect(deckoutHtml.match(/fx-gameover-stack-bar/g)?.length).toBe(4);
  });

  it('21. Lockdown operations dock in Left-of-Archives slot (not Archives), trigger from corp-lockdown, and fly to Archives on expiry', () => {
    const ARGUS_CRACKDOWN = '26126';
    const SYNC_REROUTING = '26118';
    const HYOUBU = '26110';

    vi.useFakeTimers();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      // A. Play Argus Crackdown: spotlight flies to corp-lockdown (NOT pile-archives), arms incoming handoff, then locks in
      let s = newGame();
      s.turnNumber = 2;
      s.activePlayer = 'corp';
      s.corp.credits = 10;
      const argus = createCardInstance(s, ARGUS_CRACKDOWN);
      s.corp.hq.push(argus);
      const prevPlay = structuredClone(s);

      s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: argus.instanceId });
      expect(s.corp.lockdown?.instanceId).toBe(argus.instanceId);
      expect(s.corp.archives.faceUp.some(c => c.instanceId === argus.instanceId)).toBe(false);

      const playFx = emitTableFx(prevPlay, s, 'corp');
      const playFlight = playFx.cardFlights.find(f => f.kind === 'play' && f.cardCode === ARGUS_CRACKDOWN);
      expect(playFlight).toMatchObject({
        from: 'hand-corp',
        to: 'corp-lockdown',
        badge: 'Lockdown',
        targetCardId: argus.instanceId,
      });
      expect(playFx.lockdownPulse).toBe('lock');
      expect(readHook(() => useIncomingCard(argus.instanceId))).toBe(true);
      expect(readHook(() => useLockdownPulse())).toBeNull();

      // Advance to dock moment: lock pulse fires and incoming card reveals
      vi.advanceTimersByTime(1350);
      expect(readHook(() => useLockdownPulse())).toMatchObject({ kind: 'lock' });
      expect(readHook(() => useIncomingCard(argus.instanceId))).toBe(false);

      // B. Trigger: Argus Crackdown dealing 2 meat damage originates bolt from corp-lockdown + trigger pulse
      clearTableFx();
      const prevDmg = structuredClone(s);
      dealDamage(s, 'meat', 2, true, { source: argus });
      const dmgFx = emitTableFx(prevDmg, s, 'corp');
      expect(dmgFx.damageHit?.from).toBe('corp-lockdown');
      expect(dmgFx.damageHit?.sourceCode).toBe(ARGUS_CRACKDOWN);
      expect(dmgFx.lockdownPulse).toBe('trigger');
      expect(readHook(() => useLockdownPulse())).toMatchObject({ kind: 'trigger' });

      // C. Trigger: SYNC Rerouting tagging on run initiation originates tag beam from corp-lockdown
      clearTableFx();
      let sSync = newGame();
      sSync.turnNumber = 2;
      sSync.activePlayer = 'runner';
      sSync.runner.clicks = 4;
      sSync.runner.credits = 0; // cannot pay 4 -> auto-tagged on run_begins
      const syncCard = createCardInstance(sSync, SYNC_REROUTING);
      sSync.corp.lockdown = syncCard;
      const prevSync = structuredClone(sSync);
      sSync = executeAction(sSync, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
      const syncFx = emitTableFx(prevSync, sSync, 'corp');
      expect(syncFx.tagBeam?.from).toBe('corp-lockdown');
      expect(readHook(() => useTagBeams())[0]?.from).toBe('corp-lockdown');
      expect(readHook(() => useLockdownPulse())).toMatchObject({ kind: 'trigger' });

      // D. Expire at Corp turn start: flies from corp-lockdown -> pile-archives with badge 'Expired' (no bogus HQ discard)
      clearTableFx();
      const prevExp = structuredClone(s);
      delete s.corp.lockdown;
      s.corp.archives.faceUp.push(argus);
      const expFx = emitTableFx(prevExp, s, 'corp');
      const expFlights = expFx.cardFlights.filter(f => f.kind === 'trash');
      expect(expFlights).toHaveLength(1);
      expect(expFlights[0]).toMatchObject({
        from: 'corp-lockdown',
        to: 'pile-archives',
        cardCode: ARGUS_CRACKDOWN,
        badge: 'Expired',
      });

      // E. CorpBoard renders Left-of-Archives Lockdown slot before Archives (including Hyoubu chosenServerId label)
      const sBoard = newGame();
      sBoard.turnNumber = 2;
      const hyoubu = createCardInstance(sBoard, HYOUBU);
      hyoubu.chosenServerId = 'hq';
      sBoard.corp.lockdown = hyoubu;
      const boardHtml = renderAs(sBoard, 'runner', seat => (
        <CorpBoard
          gameState={seat.state}
          seat={seat}
          viewer="runner"
          corpCanAct={false}
          runnerCanAct={true}
          onInspectCard={() => {}}
          onOpenZone={() => {}}
          onAction={() => {}}
          isShiftActive={false}
        />
      ));
      expect(boardHtml).toContain('data-testid="corp-lockdown"');
      expect(boardHtml).toContain('data-testid="corp-lockdown-server"');
      expect(boardHtml).toContain('HQ');
      expect(boardHtml.indexOf('data-testid="corp-lockdown"')).toBeLessThan(boardHtml.indexOf('data-testid="pile-archives"'));
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      vi.useRealTimers();
    }
  });

  it('29. Double-faced identity flip emits in-place flip FX (violet for back, faction for front) and updates MobileSideStatus', () => {
    vi.useFakeTimers();
    const prevWindow = (globalThis as { window?: unknown }).window;
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    try {
      const HOSHIKO = '26066';
      const EARTH_STATION = '26120';
      const MELIES_U = '36036';

      // A. Runner flips Hoshiko Shiro to back face
      const s = newGame();
      s.turnNumber = 2;
      setIdentity(s, 'runner', HOSHIKO);
      const prevFlipBack = structuredClone(s);
      s.runner.identity.flipped = true;

      const backFx = emitTableFx(prevFlipBack, s, 'runner');
      expect(backFx.identityFlips).toEqual([
        expect.objectContaining({ side: 'runner', flipped: true, subtitle: 'Mahou Shoujo' }),
      ]);
      expect(readHook(() => useIdentityFlip('runner'))).toMatchObject({
        side: 'runner',
        flipped: true,
        subtitle: 'Mahou Shoujo',
      });

      const ringBackHtml = renderToStaticMarkup(<IdentityPulseRing side="runner" />);
      expect(ringBackHtml).toContain('data-testid="identity-flip-inboard-runner"');
      expect(ringBackHtml).toContain('fx-id-flip-inboard-violet');

      const mobileHtml = renderToStaticMarkup(
        <MobileSideStatus
          side="runner"
          edge="bottom"
          state={s}
          viewer="runner"
          onInspect={() => {}}
          onOpenZone={() => {}}
        />,
      );
      expect(mobileHtml).toContain('Hoshiko Shiro: Mahou Shoujo');
      expect(mobileHtml).toContain('data-testid="mobile-identity-flip-runner"');
      expect(mobileHtml).toContain('fx-id-flip-inboard-violet');

      // Clears after IDENTITY_FLIP_MS
      vi.advanceTimersByTime(1600);
      expect(readHook(() => useIdentityFlip('runner'))).toBeNull();

      // B. Runner flips Hoshiko Shiro back to front face (faction pink tone)
      const prevFlipFront = structuredClone(s);
      s.runner.identity.flipped = false;
      const frontFx = emitTableFx(prevFlipFront, s, 'runner');
      expect(frontFx.identityFlips).toEqual([
        expect.objectContaining({ side: 'runner', flipped: false, subtitle: 'Untold Protagonist' }),
      ]);
      const ringFrontHtml = renderToStaticMarkup(<IdentityPulseRing side="runner" />);
      expect(ringFrontHtml).toContain('fx-id-flip-inboard-runner');

      // C. Corp Earth Station flip
      clearTableFx();
      const sEarth = newGame();
      sEarth.turnNumber = 2;
      setIdentity(sEarth, 'corp', EARTH_STATION);
      const prevEarth = structuredClone(sEarth);
      sEarth.corp.identity.flipped = true;
      const earthFx = detectTableFx(prevEarth, sEarth, 'corp');
      expect(earthFx.identityFlips).toEqual([
        expect.objectContaining({ side: 'corp', flipped: true, subtitle: 'Ascending to Orbit' }),
      ]);

      // D. Corp Méliès U 3-back resolution (Archives -> Disposal Grounds)
      const sMelies = newGame();
      sMelies.turnNumber = 2;
      setIdentity(sMelies, 'corp', MELIES_U);
      const prevMelies = structuredClone(sMelies);
      sMelies.corp.identity.flipped = true;
      sMelies.corp.secrets = { ...sMelies.corp.secrets, meliesServer: 'archives' };
      const meliesFx = detectTableFx(prevMelies, sMelies, 'corp');
      expect(meliesFx.identityFlips).toEqual([
        expect.objectContaining({ side: 'corp', flipped: true, subtitle: 'Disposal Grounds' }),
      ]);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      vi.useRealTimers();
    }
  });
});
