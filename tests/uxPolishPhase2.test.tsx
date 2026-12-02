import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { executeAction } from '../src/core';
import { renderAs } from './seatHelpers';
import { installIceForTest, installProgramForTest, newGame, runIntoFirstIce } from './helpers';
import { planBreakerEncounter, serverRunPreview } from '../src/ui/encounterPlan';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { CardView } from '../src/ui/components/CardView';
import { GameStateContext } from '../src/ui/liveValues';
import { PromptPanel } from '../src/ui/components/PromptPanel';
import { LogFeed, matchesLogCategory } from '../src/ui/components/LogFeed';
import { Pile } from '../src/ui/components/Pile';
import type { LogEntry } from '../src/core/types/state';

const PHAROS = '30063'; // Barrier, str 5, 3 subs
const PALISADE = '30072'; // Barrier, str 2, 1 sub
const CLEAVER = '30006'; // Fracter, str 3, breakMax 2 (1c), boost +1 (2c)
const MAYFLY = '30032'; // AI, str 1, breakMax 1 (1c), boost +1 (1c)
const HANTU = '35008'; // Killer, counter-only boost (no credit boost)
const BUMI = '35041'; // Sentry, str 3, 2 subs
const BRAN = '30039'; // Barrier - Bioroid, str 6, 3 subs

describe('UX Polish Phase 2 — encounterPlan & EncounterPanel shortcuts', () => {
  it('planBreakerEncounter computes boosts, multi-sub break steps, and total pass cost', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq');
    installProgramForTest(s, MAYFLY);
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');

    const ice = s.corp.servers.hq.ice[0];
    const mayfly = s.runner.rig.programs[0];
    const plan = planBreakerEncounter(s, ice, mayfly);
    expect(plan).not.toBeNull();
    expect(plan!.matchesType).toBe(true);
    expect(plan!.strGap).toBe(4);
    expect(plan!.boostsNeeded).toBe(4);
    expect(plan!.boostStrGain).toBe(4);
    expect(plan!.boostCredits).toBe(4);
    expect(plan!.breakSteps).toEqual([[0], [1], [2]]);
    expect(plan!.breakCredits).toBe(3);
    expect(plan!.totalCredits).toBe(7);
    expect(plan!.canBoostToMatch).toBe(true);
    expect(plan!.canBreakAll).toBe(false);
  });

  it('planBreakerEncounter respects breakMax = 2 (Cleaver on 3-sub Brân 1.0)', () => {
    let s = newGame();
    installIceForTest(s, BRAN, 'hq');
    installProgramForTest(s, CLEAVER);
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');

    const ice = s.corp.servers.hq.ice[0];
    const cleaver = s.runner.rig.programs[0];
    const plan = planBreakerEncounter(s, ice, cleaver);
    expect(plan).not.toBeNull();
    // Cleaver str 3 vs Brân 1.0 str 6 -> 3 boosts (+3 str, 6c); 3 subs / breakMax 2 -> 2 steps ([0,1], [2]) = 2c; total = 8c
    expect(plan!.boostsNeeded).toBe(3);
    expect(plan!.boostCredits).toBe(6);
    expect(plan!.breakSteps).toEqual([[0, 1], [2]]);
    expect(plan!.breakCredits).toBe(2);
    expect(plan!.totalCredits).toBe(8);
    expect(plan!.canBoostToMatch).toBe(true);
  });

  it('skips credit boost shortcut for counter-only breakers like Hantu', () => {
    let s = newGame();
    installIceForTest(s, BUMI, 'hq');
    installProgramForTest(s, HANTU);
    s.runner.credits = 10;
    s = runIntoFirstIce(s, 'hq');

    const plan = planBreakerEncounter(s, s.corp.servers.hq.ice[0], s.runner.rig.programs[0]);
    expect(plan).not.toBeNull();
    expect(plan!.canBoostToMatch).toBe(false);
    expect(plan!.totalCredits).toBe(Infinity);
  });

  it('renders Boost to match, Pass cost pill, and Break all in EncounterPanel at the right stages', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq');
    installProgramForTest(s, MAYFLY);
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');
    const mayflyId = s.runner.rig.programs[0].instanceId;

    // Before boosting: shows Boost to match and Pass: 7c, not Break all
    const beforeHtml = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(beforeHtml).toContain('data-testid="boost-to-match-');
    expect(beforeHtml).toContain('Boost to match (+4 str,');
    expect(beforeHtml).toContain('data-testid="breaker-pass-cost-');
    expect(beforeHtml).toContain('Pass:');
    expect(beforeHtml).not.toContain('data-testid="break-all-');

    // Read-only (Corp watching): hides shortcuts and Pass pill
    const corpHtml = renderAs(s, 'corp', seat => <EncounterPanel state={seat.state} onAction={() => {}} readOnly />);
    expect(corpHtml).not.toContain('data-testid="boost-to-match-');
    expect(corpHtml).not.toContain('data-testid="breaker-pass-cost-');

    // After boosting 4 times to match: hides Boost to match and shows Break all
    for (let i = 0; i < 4; i++) {
      s = executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: mayflyId });
    }
    const matchedHtml = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(matchedHtml).not.toContain('data-testid="boost-to-match-');
    expect(matchedHtml).toContain('data-testid="break-all-');
    expect(matchedHtml).toContain('Break all (');
  });
});

describe('UX Polish Phase 2 — serverRunPreview viewer safety', () => {
  it('never leaks unrezzed hidden ice titles and summarizes rezzed break cost', () => {
    const s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    installIceForTest(s, PHAROS, 'hq', false);
    installProgramForTest(s, CLEAVER);
    s.runner.credits = 5;

    const preview = serverRunPreview(s, s.corp.servers.hq, false);
    expect(preview).toContain('2 ice (1 rezzed, 1 unrezzed)');
    expect(preview).toContain('Palisade (STR 2): Cleaver 1c');
    expect(preview).not.toContain('Pharos');
  });

  it('summarizes unprotected servers cleanly', () => {
    const s = newGame();
    expect(serverRunPreview(s, s.corp.servers.rd, false)).toBe('Unprotected (0 ice)');
  });
});

describe('UX Polish Phase 2 — board STR badges & PromptPanel encounter context', () => {
  it('renders neutral STR badge on installed rezzed ice and installed breakers, not unrezzed or hand cards', () => {
    const s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    installIceForTest(s, PHAROS, 'rd', false);
    installProgramForTest(s, CLEAVER);

    const rezzedIceHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <CardView card={s.corp.servers.hq.ice[0]} size="fit" sideways />
      </GameStateContext.Provider>,
    );
    expect(rezzedIceHtml).toContain('data-testid="card-strength-badge"');
    expect(rezzedIceHtml).toContain('STR 2');

    const unrezzedIceHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <CardView card={s.corp.servers.rd.ice[0]} isFaceDown canPeek size="fit" sideways />
      </GameStateContext.Provider>,
    );
    expect(unrezzedIceHtml).not.toContain('data-testid="card-strength-badge"');

    const installedBreakerHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <CardView card={s.runner.rig.programs[0]} size="fit" />
      </GameStateContext.Provider>,
    );
    expect(installedBreakerHtml).toContain('data-testid="card-strength-badge"');
    expect(installedBreakerHtml).toContain('STR 3');

    const handBreakerHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <CardView card={s.runner.rig.programs[0]} size="fit" notInstalled />
      </GameStateContext.Provider>,
    );
    expect(handBreakerHtml).not.toContain('data-testid="card-strength-badge"');
  });

  it('shows encounter ice strength, unbroken sub count, and spendable credits in docked PromptPanel during an encounter', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq');
    s.runner.credits = 6;
    s = runIntoFirstIce(s, 'hq');
    s.activeRun!.bonusCredits = 2;
    s.pendingPrompts.push({
      id: 'p-mid-run',
      kind: 'effect_choice',
      side: 'runner',
      message: 'Pick an option',
      source: { cardCode: PHAROS, instanceId: s.corp.servers.hq.ice[0].instanceId, step: 'test' },
      options: [{ id: 'ok', label: 'Continue' }],
    });

    const html = renderAs(s, 'runner', seat => (
      <PromptPanel
        state={seat.state}
        onAnswer={() => {}}
        docked
        runContext={{ serverName: 'HQ', phase: 'encounter_ice' }}
      />
    ));
    expect(html).toContain('data-testid="prompt-run-encounter-strip"');
    expect(html).toContain('Pharos');
    expect(html).toContain('STR 5');
    expect(html).toContain('3/3 unbroken');
    expect(html).toContain('Spendable:');
  });
});

describe('UX Polish Phase 2 — LogFeed filter chips, hybrid animation & Pile HTML validity', () => {
  const sampleLogs: LogEntry[] = [
    { id: 'l-1', turnNumber: 1, player: 'corp', message: 'Corp installs a card in Server 1.', event: 'install' },
    { id: 'l-2', turnNumber: 1, player: 'runner', message: 'Runner initiated a run on R&D!' },
    { id: 'l-3', turnNumber: 1, player: 'corp', message: 'Corp did 2 net damage.', event: 'damage' },
    {
      id: 'l-4',
      turnNumber: 1,
      player: 'runner',
      message: 'Runner accessed Offworld Office.',
      event: 'access',
      secret: { from: 'corp', publicMessage: 'Runner accessed a card from R&D.' },
    },
  ];

  it('categorizes log entries accurately using typed events and viewer-safe wording', () => {
    expect(matchesLogCategory(sampleLogs[0], sampleLogs[0].message, 'all')).toBe(true);
    expect(matchesLogCategory(sampleLogs[0], sampleLogs[0].message, 'run')).toBe(false);
    expect(matchesLogCategory(sampleLogs[1], sampleLogs[1].message, 'run')).toBe(true);
    expect(matchesLogCategory(sampleLogs[2], sampleLogs[2].message, 'damage')).toBe(true);
    expect(matchesLogCategory(sampleLogs[2], sampleLogs[2].message, 'access')).toBe(false);
    expect(matchesLogCategory(sampleLogs[3], sampleLogs[3].secret!.publicMessage, 'access')).toBe(true);
  });

  it('renders filter chips without a Copy button and styles Corp vs Runner themes', () => {
    const runnerHtml = renderToStaticMarkup(<LogFeed logs={sampleLogs} viewer="runner" themeSide="runner" />);
    expect(runnerHtml).toContain('data-testid="log-filter-bar"');
    expect(runnerHtml).toContain('data-testid="log-filter-all"');
    expect(runnerHtml).toContain('data-testid="log-filter-run"');
    expect(runnerHtml).toContain('data-testid="log-filter-access"');
    expect(runnerHtml).toContain('data-testid="log-filter-damage"');
    expect(runnerHtml).not.toContain('Copy');

    const corpHtml = renderToStaticMarkup(<LogFeed logs={sampleLogs} viewer="corp" themeSide="corp" />);
    expect(corpHtml).toContain('Activity Log');
    expect(corpHtml).toContain('Runner accessed a card from R&amp;D.');
    expect(corpHtml).not.toContain('Offworld Office');
  });

  it('Pile does not nest a <button> inside another <button> when rendering a face-up topCard with onInspect', () => {
    const s = newGame();
    installProgramForTest(s, CLEAVER);
    const topCard = s.runner.rig.programs[0];
    const html = renderToStaticMarkup(
      <Pile label="Heap" count={3} side="runner" topCard={topCard} onClick={() => {}} onInspect={() => {}} testId="pile-heap" />,
    );
    expect(html).toContain('data-testid="pile-heap"');
    expect(html).toContain('role="button"');
    // Only the inner CardView quick-inspect button is a native <button>; outer pile wrapper is a <div role="button">
    expect(html.match(/<button\b/g)?.length ?? 0).toBe(1);
  });
});
