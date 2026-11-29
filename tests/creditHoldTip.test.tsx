/**
 * Issue #76: a player missed the hosted-credit buttons and thought the game always spent Touchstone first.
 * The first time the hold bar shows, a tip explains it; once dismissed it never shows again (saved in localStorage).
 * Rules 1.10.3c (the player chooses how to divide a payment among allowed locations) is what the bar implements.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocalTable } from '../src/ui/table';
import { SeatContext } from '../src/ui/seat';
import { CreditHoldBar, HOLD_TIP_KEY, resetHoldTipForTests } from '../src/ui/components/CreditHoldBar';
import { GameHeader } from '../src/ui/components/GameHeader';
import { RunOverlay } from '../src/ui/components/RunOverlay';
import { MobileBottomSheet } from '../src/ui/mobile/MobileBottomSheet';
import { TIP_KEYS, dismissTip, resetTipsForTests } from '../src/ui/tips';
import { STARTER_DECKS } from '../src/data/decks';
import { executeAction } from '../src/core';
import { installIceForTest, newGame, runnerInstall, startRunnerTurn } from './helpers';

const AZIMAT = '35029'; // 2 recurring credits
const corpStarter = STARTER_DECKS.find(d => d.side === 'corp')!;
const runnerStarter = STARTER_DECKS.find(d => d.side === 'runner')!;

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
  });
  resetHoldTipForTests();
  resetTipsForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetHoldTipForTests();
  resetTipsForTests();
});

function render(withPayingCard: boolean) {
  const base = newGame(12345);
  startRunnerTurn(base);
  const state = withPayingCard ? runnerInstall(base, AZIMAT)[0] : base;
  const seat = new LocalTable(state, null, { confirm: async () => true, alert: () => {} }).seatFor('runner');
  return renderToStaticMarkup(
    <SeatContext.Provider value={seat}>
      <CreditHoldBar state={seat.state} side="runner" onAction={() => {}} />
    </SeatContext.Provider>,
  );
}

describe('first-time hosted credits tip (#76)', () => {
  it('shows with the hold bar until dismissed', () => {
    const html = render(true);
    expect(html).toContain('data-testid="credit-hold-tip"');
    expect(html).toContain('Got it');
    expect(html).toContain('data-testid="credit-hold-bar-runner"');
  });

  it('stays hidden once the dismissal is saved', () => {
    store.set(HOLD_TIP_KEY, '1');
    const html = render(true);
    expect(html).not.toContain('credit-hold-tip');
    expect(html).toContain('data-testid="credit-hold-bar-runner"');
  });

  it('does not show without a card whose credits can be saved', () => {
    expect(render(false)).toBe('');
  });
});

describe('contextual first-time tips (Track 4)', () => {
  it('shows stops tip on GameHeader during a player priority window and hides once dismissed', () => {
    const state = newGame(12345);
    state.priority = {
      step: 'corp_action',
      holder: 'runner',
      received: true,
      intent: { type: 'END_TURN', player: 'corp' },
    };
    const renderHeader = () =>
      renderToStaticMarkup(
        <GameHeader
          state={state}
          config={{ seed: 1, corpDeck: corpStarter, runnerDeck: runnerStarter, ai: 'corp', difficulty: 'normal' }}
          aiThinking={false}
          stops="auto"
          onStops={() => {}}
          humanSide="runner"
          viewMode="runner"
          onViewMode={() => {}}
          concedingSide="runner"
          onConcede={() => {}}
          onLeave={() => {}}
        />,
      );

    expect(renderHeader()).toContain('data-testid="tip-stops"');
    dismissTip('stops');
    expect(store.get(TIP_KEYS.stops)).toBe('1');
    expect(renderHeader()).not.toContain('data-testid="tip-stops"');
  });

  it('shows corpRez and runnerEncounter tips in RunOverlay when relevant and hides once dismissed', () => {
    const base = newGame(23456);
    startRunnerTurn(base);
    const iceId = installIceForTest(base, '30072', 'hq', true);
    const s = executeAction(base, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const runState = s.activeRun!;
    const seat = { can: () => false, reason: () => null, legal: [], waitingOn: null } as unknown as React.ContextType<typeof SeatContext>;

    // Corp rez window tip
    const rezHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={s}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          onDoneRezzing={() => {}}
          onPassRun={() => {}}
          runnerControls={false}
          canPeekCorp
          onAction={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(rezHtml).toContain('data-testid="tip-corp-rez"');
    dismissTip('corpRez');
    const rezAfter = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={s}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          onDoneRezzing={() => {}}
          onPassRun={() => {}}
          runnerControls={false}
          canPeekCorp
          onAction={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(rezAfter).not.toContain('data-testid="tip-corp-rez"');

    // Runner ice encounter tip
    runState.phase = 'encounter_ice';
    runState.icePosition = 0;
    runState.encounter = { iceId, broken: [false], resolvingIndex: null, boosts: {}, iceStrengthModifier: 0 };
    const encHtml = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={s}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onAction={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(encHtml).toContain('data-testid="tip-runner-encounter"');
    dismissTip('runnerEncounter');
    const encAfter = renderToStaticMarkup(
      <SeatContext.Provider value={seat}>
        <RunOverlay
          state={s}
          onContinueRun={() => {}}
          onJackOut={() => {}}
          runnerControls
          canPeekCorp={false}
          onAction={() => {}}
        />
      </SeatContext.Provider>,
    );
    expect(encAfter).not.toContain('data-testid="tip-runner-encounter"');
  });

  it('shows mobilePeek tip on peekable MobileBottomSheet and hides once dismissed', () => {
    const renderSheet = () =>
      renderToStaticMarkup(
        <MobileBottomSheet open title="Active Run" peeking={false} onTogglePeek={() => {}} testId="run-sheet">
          <div>Body</div>
        </MobileBottomSheet>,
      );

    expect(renderSheet()).toContain('data-testid="tip-mobile-peek"');
    dismissTip('mobilePeek');
    expect(store.get(TIP_KEYS.mobilePeek)).toBe('1');
    expect(renderSheet()).not.toContain('data-testid="tip-mobile-peek"');
  });
});
