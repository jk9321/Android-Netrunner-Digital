import { describe, it, expect } from 'vitest';
import { renderAs } from './seatHelpers';
import { createCardInstance, executeAction, GameAction, RunFlag } from '../src/core';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { PromptPanel } from '../src/ui/components/PromptPanel';
import { RunOverlay } from '../src/ui/components/RunOverlay';
import { activeRunEventReadout } from '../src/ui/liveValues';
import { installIceForTest, installProgramForTest, newGame, runIntoFirstIce } from './helpers';

const PHAROS = '30063';
const MAYFLY = '30032';

describe('Encounter panel', () => {
  it('marks broken subroutines inline and makes remaining subroutines checkable above a unified Break all bar', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq');
    installProgramForTest(s, MAYFLY);
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');
    const mayfly = s.runner.rig.programs[0].instanceId;
    const boost: GameAction = { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: mayfly };
    for (let i = 0; i < 4; i++) s = executeAction(s, boost);
    s = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: mayfly, subroutineIndices: [0] });

    let viewMayfly = '';
    const html = renderAs(s, 'runner', seat => {
      viewMayfly = seat.state.runner.rig.programs[0].instanceId;
      return <EncounterPanel state={seat.state} onAction={() => {}} />;
    });
    // Broken sub #0 is rendered non-interactive with data-broken="true"; remaining subs #1 and #2 are checkable buttons
    expect(html).toContain('data-testid="encounter-sub-0" data-broken="true"');
    expect(html).toContain('data-testid="encounter-sub-1" aria-pressed="false"');
    expect(html).toContain('data-testid="encounter-sub-2" aria-pressed="false"');
    // No combinatorial Break 1 / Break 2 / Break 1+2 button wall
    expect(html).not.toContain('Break 1+2');
    // Single unified Break all commit button covers the remaining 2 subroutines
    expect(html).toContain(`data-testid="break-all-${viewMayfly}"`);
    expect(html.replace(/<[^>]+>/g, '')).toContain('Break all (2credit)');
  });

  it('offers 1-click Boost + Break all when below strength and affordable, and prompts to tap subs when only a subset is affordable', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq'); // str 5, 3 subs
    installProgramForTest(s, MAYFLY); // str 1, +1 str (1c), 1c/sub -> 4c boost + 3c break = 7c total
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');
    let viewMayfly = '';
    const fullHtml = renderAs(s, 'runner', seat => {
      viewMayfly = seat.state.runner.rig.programs[0].instanceId;
      return <EncounterPanel state={seat.state} onAction={() => {}} />;
    });
    expect(fullHtml).toContain(`data-testid="boost-and-break-${viewMayfly}"`);
    expect(fullHtml).toContain('Boost + Break all (');

    // With 5c (enough to boost 4c + break 1 sub 1c, not all 3 = 7c), hints to tap specific subs
    s.runner.credits = 5;
    const partialHtml = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(partialHtml).toContain('Tap subs to pick (need 7c for all, have 5c)');
  });
});

describe('Encounter panel: counter-spending breakers', () => {
  const HANTU = '35008';
  const BUMI = '35041'; // sentry, strength 3
  const buttons = (s: ReturnType<typeof newGame>) =>
    [...renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />).matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m =>
      m[2].replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'"),
    );

  it('offers Hantu’s virus-counter boost in its focused bar, then checkable subs + Break all (no credit boost)', () => {
    let s = newGame();
    installIceForTest(s, BUMI, 'hq');
    installProgramForTest(s, HANTU);
    const hantu = s.runner.rig.programs[0];
    hantu.tokens.virus = 2;
    s.runner.credits = 2;
    s = runIntoFirstIce(s, 'hq');
    // Strength 2 < 3: only the counter ability is usable (rules 3.9.5g, 1.16.9).
    expect(buttons(s)).toContain('Spend 1 virus: +2 strength (2 left)');
    s = executeAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: hantu.instanceId, abilityIndex: 0 });
    const after = buttons(s);
    expect(after.some(t => t.includes('Break all (2credit)'))).toBe(true);
    expect(after.some(t => /^\+\d+ strength \(\d+credit\)$/.test(t))).toBe(false);
  });

  it('labels Unity’s boost with the strength it gives (+X, X = installed icebreakers)', () => {
    const UNITY = '30026';
    const DIVINER = '30046'; // Code Gate, strength 3
    let s = newGame();
    installIceForTest(s, DIVINER, 'hq');
    installProgramForTest(s, UNITY);
    installProgramForTest(s, '30006'); // Cleaver
    installProgramForTest(s, '30015'); // Carmen
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');
    expect(buttons(s)).toContain('+3 strength (1credit)');
  });
});

describe('Encounter panel: a card with two abilities', () => {
  it('names each of Arruaceiras Crew’s abilities, with its cost, instead of two buttons with its title', () => {
    const ABLATIVE = '34034'; // barrier, strength 1
    let s = newGame();
    installIceForTest(s, ABLATIVE, 'hq');
    s = runIntoFirstIce(s, 'hq');
    const crew = createCardInstance(s, '34073');
    crew.isRezzed = true;
    s.runner.rig.resources.push(crew);
    s.runner.credits = 5;
    s.activeRun!.encounter!.flags = { [`arruaceiras:${crew.instanceId}`]: 1 }; // -2 strength already
    const html = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    const texts = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m => m[2].replace(/<[^>]+>/g, ''));
    expect(texts).toContain('Arruaceiras Crew: Take 1 tag: the encountered ice gets -2 strength this encounter');
    expect(texts).toContain('Arruaceiras Crew: Trash the encountered ice if its strength is 0 or less (2 credits, trash)');
  });
});

describe('Encounter panel: the ice’s own break ability shows its real cost', () => {
  const buttons = (s: ReturnType<typeof newGame>) =>
    [...renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />).matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m => ({
      html: m[2],
      text: m[2].replace(/<[^>]+>/g, ''),
    }));

  it('N-Pot’s break button shows its credit cost, not a click', () => {
    const NPOT = '35064'; // "Pay 3 [credit]: Break 1 subroutine on this ice"
    let s = newGame();
    installIceForTest(s, NPOT, 'hq');
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');
    const breaks = buttons(s).filter(b => b.text.includes('Break all'));
    expect(breaks.map(b => b.text)).toEqual(['Break all (9credit)']);
    expect(breaks.some(b => b.html.includes('aria-label="click"'))).toBe(false);
  });

  it('a bioroid’s break button still shows a click', () => {
    const BRAN = '30039'; // Brân 1.0, Barrier - Bioroid (2 subs, 1 click each)
    let s = newGame();
    installIceForTest(s, BRAN, 'hq');
    s = runIntoFirstIce(s, 'hq');
    const breaks = buttons(s).filter(b => b.text.includes('Break all'));
    expect(breaks.length).toBe(1);
    expect(breaks[0].html.includes('aria-label="click"')).toBe(true);
    expect(breaks[0].text.includes('credit')).toBe(false);
  });
});

describe('Encounter panel: breaker sorting, wrong-type collapse, and pinned subroutines', () => {
  const PALISADE = '30072'; // Barrier, str 2
  const CLEAVER = '30006'; // Fracter (2 MU)
  const UNITY = '30026'; // Decoder (1 MU)
  const ECHELON = '30025'; // Killer (1 MU)
  const HANTU = '35008'; // Killer with virus-counter paid ability

  it('sorts exact-subtype breakers ahead of AI breakers and collapses pure wrong-type breakers', () => {
    let s = newGame();
    const consoleCard = createCardInstance(s, '30023'); // Pantograph (+1 MU -> 5 MU total)
    consoleCard.isRezzed = true;
    s.runner.rig.hardware.push(consoleCard);
    installIceForTest(s, PALISADE, 'hq');
    // Install wrong-type and AI breakers BEFORE the exact Barrier breaker (Cleaver, 2 MU) — 5 MU total
    installProgramForTest(s, UNITY);
    installProgramForTest(s, ECHELON);
    installProgramForTest(s, MAYFLY);
    installProgramForTest(s, CLEAVER);
    s.runner.credits = 10;
    s = runIntoFirstIce(s, 'hq');

    const idsByCode: Record<string, string> = {};
    const html = renderAs(s, 'runner', seat => {
      for (const p of seat.state.runner.rig.programs) idsByCode[p.cardCode] = p.instanceId;
      return <EncounterPanel state={seat.state} onAction={() => {}} />;
    });
    // Cleaver (exact Barrier match) sorts ahead of Mayfly (AI / any-type)
    const cleaverIdx = html.indexOf(`data-scroll-item-id="breaker-${idsByCode[CLEAVER]}"`);
    const mayflyIdx = html.indexOf(`data-scroll-item-id="breaker-${idsByCode[MAYFLY]}"`);
    expect(cleaverIdx).toBeGreaterThan(-1);
    expect(mayflyIdx).toBeGreaterThan(-1);
    expect(cleaverIdx).toBeLessThan(mayflyIdx);
    // Pure wrong-type breakers (Unity, Echelon) collapse into a single compact toggle row
    expect(html).not.toContain(`data-scroll-item-id="breaker-${idsByCode[UNITY]}"`);
    expect(html).not.toContain(`data-scroll-item-id="breaker-${idsByCode[ECHELON]}"`);
    expect(html).toContain('data-testid="wrong-type-breakers-toggle"');
    expect(html).toContain('2 other breakers (wrong type)');
    expect(html).toContain('Unity, Echelon');
  });

  it('uses "breakers (wrong type)" without "other" when no installed breaker matches the ice', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    installProgramForTest(s, UNITY);
    installProgramForTest(s, ECHELON);
    s.runner.credits = 10;
    s = runIntoFirstIce(s, 'hq');

    const html = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(html).toContain('2 breakers (wrong type)');
    expect(html).not.toContain('other breakers');
  });

  it('keeps an off-type breaker expanded when it has a usable paid ability during the encounter', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    installProgramForTest(s, HANTU);
    s.runner.rig.programs[0].tokens.virus = 1;
    s.runner.credits = 5;
    s = runIntoFirstIce(s, 'hq');

    let viewHantuId = '';
    const html = renderAs(s, 'runner', seat => {
      viewHantuId = seat.state.runner.rig.programs[0].instanceId;
      return <EncounterPanel state={seat.state} onAction={() => {}} />;
    });
    // Hantu is a Killer facing a Barrier, but its virus-counter ability is legal so it must NOT be hidden
    expect(html).toContain(`data-scroll-item-id="breaker-${viewHantuId}"`);
    expect(html).not.toContain('data-testid="wrong-type-breakers-toggle"');
  });

  it('pinnedSubroutines omits the 46% cap when the Runner has no breakers or encounter actions', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    s = runIntoFirstIce(s, 'hq');

    const html = renderAs(s, 'runner', seat => (
      <EncounterPanel state={seat.state} onAction={() => {}} compact pinnedSubroutines />
    ));
    expect(html).toContain('data-testid="encounter-pinned-header"');
    expect(html).toContain('data-testid="encounter-subroutines"');
    expect(html).not.toContain('max-h-[46%]');
  });
});

describe('Active run-event readout & tightened RunOverlay header', () => {
  const PALISADE = '30072';
  const RAINDROPS = '33068';
  const SPREE = '34086';
  const BAHIA = '34030';
  const BRAVADO = '26074';
  const DEPTHS = '33023';
  const BOTULUS = '30004';

  const makeRun = (eventCode: string | null) => {
    const s = newGame();
    installIceForTest(s, PALISADE, 'hq');
    const started = runIntoFirstIce(s, 'hq');
    const copy = structuredClone(started);
    copy.activeRun!.eventCode = eventCode;
    return copy;
  };

  it('computes live readouts for Raindrops Cut Stone, Spree, Bahia Bands, Bravado, and Into the Depths', () => {
    // Plain run & accessOnly -> null
    expect(activeRunEventReadout(makeRun(null))).toBeNull();
    const accessOnly = makeRun(RAINDROPS);
    accessOnly.activeRun!.accessOnly = true;
    expect(activeRunEventReadout(accessOnly)).toBeNull();

    // Raindrops Cut Stone
    const sRain = makeRun(RAINDROPS);
    const rainCard = createCardInstance(sRain, RAINDROPS);
    sRain.runner.heap.push(rainCard);
    sRain.activeRun!.runEffects.push({ cardCode: RAINDROPS, instanceId: rainCard.instanceId });
    expect(activeRunEventReadout(sRain)?.readout).toBe('0 power · +3c on end');
    sRain.activeRun!.runFlags = { [RunFlag.subroutineResolved]: 2 };
    const rainOut = activeRunEventReadout(sRain);
    expect(rainOut?.title).toBe('Raindrops Cut Stone');
    expect(rainOut?.count).toBe(2);
    expect(rainOut?.readout).toBe('2 power · draw 2 + 3c');
    expect(rainOut?.card?.instanceId).toBe(rainCard.instanceId);

    // Spree
    const sSpree = makeRun(SPREE);
    const spreeCard = createCardInstance(sSpree, SPREE);
    spreeCard.tokens.power = 3;
    sSpree.runner.heap.push(spreeCard);
    sSpree.activeRun!.runEffects.push({ cardCode: SPREE, instanceId: spreeCard.instanceId });
    const spreeOut = activeRunEventReadout(sSpree);
    expect(spreeOut?.title).toBe('Spree');
    expect(spreeOut?.count).toBe(3);
    expect(spreeOut?.readout).toBe('3 power left');

    // Bahia Bands: hidden until trash credits are hosted, visible once hosted
    const sBahia = makeRun(BAHIA);
    const bahiaCard = createCardInstance(sBahia, BAHIA);
    sBahia.runner.heap.push(bahiaCard);
    expect(activeRunEventReadout(sBahia)).toBeNull();
    bahiaCard.tokens.credit = 4;
    sBahia.activeRun!.trashCreditHosts = [bahiaCard.instanceId];
    const bahiaOut = activeRunEventReadout(sBahia);
    expect(bahiaOut?.title).toBe('Bahia Bands');
    expect(bahiaOut?.readout).toBe('4c trash only');

    // Bravado
    const sBrav = makeRun(BRAVADO);
    const bravCard = createCardInstance(sBrav, BRAVADO);
    sBrav.runner.heap.push(bravCard);
    sBrav.activeRun!.runEffects.push({ cardCode: BRAVADO, instanceId: bravCard.instanceId });
    sBrav.activeRun!.runFlags = { [`bravado-passed:${bravCard.instanceId}`]: 2 };
    expect(activeRunEventReadout(sBrav)?.readout).toBe('2 passed · +8c');

    // Into the Depths
    const sDepths = makeRun(DEPTHS);
    sDepths.activeRun!.icePassed = 2;
    expect(activeRunEventReadout(sDepths)?.readout).toBe('2/3 modes on success');
  });

  it('renders inline phase without PHASE: badge and shows active run-event strip in docked, mobile, and floating RunOverlay', () => {
    const s = makeRun(RAINDROPS);
    const rainCard = createCardInstance(s, RAINDROPS);
    s.runner.heap.push(rainCard);
    s.activeRun!.runEffects.push({ cardCode: RAINDROPS, instanceId: rainCard.instanceId });
    s.activeRun!.runFlags = { [RunFlag.subroutineResolved]: 3 };

    const commonProps = {
      onContinueRun: () => {},
      onJackOut: () => {},
      runnerControls: true,
      canPeekCorp: false,
      onAction: () => {},
      onInspectCard: () => {},
    };

    const dockedHtml = renderAs(s, 'runner', seat => (
      <RunOverlay state={seat.state} {...commonProps} docked />
    ));
    expect(dockedHtml).toContain('RUN // HQ');
    expect(dockedHtml).toContain('data-testid="run-phase-inline"');
    expect(dockedHtml).not.toContain('PHASE:');
    expect(dockedHtml).toContain('data-testid="run-event-strip"');
    expect(dockedHtml).toContain('Raindrops Cut Stone');
    expect(dockedHtml).toContain('3 power · draw 3 + 3c');

    const mobileHtml = renderAs(s, 'runner', seat => (
      <RunOverlay state={seat.state} {...commonProps} docked embeddedInSheet />
    ));
    expect(mobileHtml).not.toContain('PHASE:');
    expect(mobileHtml).toContain('data-testid="run-event-strip"');
    expect(mobileHtml).toContain('3 power · draw 3 + 3c');

    const floatingHtml = renderAs(s, 'runner', seat => (
      <RunOverlay state={seat.state} {...commonProps} />
    ));
    expect(floatingHtml).toContain('data-testid="run-phase-inline"');
    expect(floatingHtml).not.toContain('PHASE:');
    expect(floatingHtml).toContain('data-testid="run-event-strip"');
  });

  it('shows remaining power counter count on Spree ability button in EncounterPanel', () => {
    const s = makeRun(SPREE);
    const spreeCard = createCardInstance(s, SPREE);
    spreeCard.tokens.power = 3;
    s.runner.heap.push(spreeCard);
    s.activeRun!.runEffects.push({ cardCode: SPREE, instanceId: spreeCard.instanceId });
    // Host a trojan (Botulus) on an ice so Spree's ability is legal during the encounter
    const hqIce = s.corp.servers.hq.ice[0];
    const botulus = createCardInstance(s, BOTULUS);
    botulus.hostedOnId = hqIce.instanceId;
    hqIce.hostedCardIds.push(botulus.instanceId);
    s.runner.rig.programs.push(botulus);

    const html = renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />);
    expect(html).toContain('Spree (3 left)');
  });
});

describe('PromptPanel subroutine break checklist (Boomerang / Botulus)', () => {
  const BOOMERANG = '26075';
  const BOTULUS = '30004';
  const BUMI = '35041'; // 2 subroutines

  it('renders Boomerang break prompt as checkable real subroutines instead of opaque "Subroutines 1 and 2" buttons', () => {
    let s = newGame();
    const iceId = installIceForTest(s, PHAROS, 'hq'); // 3 subroutines: Give tag, End the run, End the run
    const boom = createCardInstance(s, BOOMERANG);
    boom.isRezzed = true;
    boom.chosenCardId = iceId;
    s.runner.rig.hardware.push(boom);
    s = runIntoFirstIce(s, 'hq');
    s = executeAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: boom.instanceId, abilityIndex: 0 });

    const all3Html = renderAs(s, 'runner', seat => (
      <PromptPanel state={seat.state} onAnswer={() => {}} docked />
    ));
    expect(all3Html).toContain('data-testid="prompt-subroutine-picker"');
    expect(all3Html).toContain('data-testid="prompt-sub-0" aria-pressed="false"');
    expect(all3Html).toContain('data-testid="prompt-sub-1" aria-pressed="false"');
    expect(all3Html).toContain('data-testid="prompt-sub-2" aria-pressed="false"');
    expect(all3Html).toContain('Give the Runner 1 tag.');
    expect(all3Html).toContain('End the run.');
    expect(all3Html).not.toContain('Subroutines 1 and 2');
    expect(all3Html).toContain('Select 1–2 subroutines');

    // When 1 sub is already broken (2 remaining), Boomerang offers 1-click "Break all 2 subroutines"
    let s2 = newGame();
    const ice2Id = installIceForTest(s2, PHAROS, 'hq');
    const boom2 = createCardInstance(s2, BOOMERANG);
    boom2.isRezzed = true;
    boom2.chosenCardId = ice2Id;
    s2.runner.rig.hardware.push(boom2);
    s2 = runIntoFirstIce(s2, 'hq');
    s2.activeRun!.encounter!.broken[0] = true;
    s2 = executeAction(s2, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: boom2.instanceId, abilityIndex: 0 });

    const twoLeftHtml = renderAs(s2, 'runner', seat => (
      <PromptPanel state={seat.state} onAnswer={() => {}} docked />
    ));
    expect(twoLeftHtml).toContain('data-testid="prompt-sub-0" data-broken="true"');
    expect(twoLeftHtml).toContain('data-testid="prompt-sub-1" aria-pressed="false"');
    expect(twoLeftHtml).toContain('data-testid="prompt-sub-2" aria-pressed="false"');
    expect(twoLeftHtml).toContain('Break all 2 subroutines');
  });

  it('renders Botulus single-sub break prompt with 1-click Break rows and no extra confirm button', () => {
    let s = newGame();
    const iceId = installIceForTest(s, BUMI, 'hq');
    const ice = s.corp.servers.hq.ice[0];
    const botulus = createCardInstance(s, BOTULUS);
    botulus.isRezzed = true;
    botulus.hostedOnId = iceId;
    botulus.tokens.virus = 2;
    ice.hostedCardIds.push(botulus.instanceId);
    s.runner.rig.programs.push(botulus);
    s = runIntoFirstIce(s, 'hq');
    s = executeAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: botulus.instanceId, abilityIndex: 0 });

    const html = renderAs(s, 'runner', seat => (
      <PromptPanel state={seat.state} onAnswer={() => {}} docked />
    ));
    expect(html).toContain('data-testid="prompt-subroutine-picker"');
    expect(html).toContain('data-testid="prompt-sub-0"');
    expect(html).toContain('data-testid="prompt-sub-1"');
    expect(html).not.toContain('data-testid="prompt-sub-commit"');
    expect(html).toContain('>Break<');
  });
});

describe('Corp Run Panel intrusion chyron & command-center POV', () => {
  it('renders static chyron across approach, encounter (ARMED/BROKEN), and Server Breached phases without showing it for Runner POV', () => {
    let s = newGame();
    installIceForTest(s, PHAROS, 'hq', true);
    s = runIntoFirstIce(s, 'hq');
    s.activeRun!.encounter!.broken[0] = true;

    const baseProps = {
      onContinueRun: () => {},
      onJackOut: () => {},
      runnerControls: false,
      canPeekCorp: true,
      onAction: () => {},
      onInspectCard: () => {},
      docked: true,
      themeSide: 'corp' as const,
    };

    // 1. Encounter stage: Ice Engaged + 2/3 ARMED + ARMED/BROKEN subroutine telemetry + staggered cascade
    const encHtml = renderAs(s, 'corp', seat => <RunOverlay state={seat.state} {...baseProps} />);
    expect(encHtml).toContain('Intrusion · HQ');
    expect(encHtml).toContain('data-testid="corp-intrusion-chyron"');
    expect(encHtml).toContain('data-stage="encounter"');
    expect(encHtml).toContain('ICE ENGAGED · PHAROS');
    expect(encHtml).toContain('2/3 ARMED');
    expect(encHtml).toContain('fx-enc-header-in');
    expect(encHtml).toContain('fx-enc-sub-in');
    expect(encHtml).toContain('>BROKEN<');
    expect(encHtml).toContain('>ARMED<');

    // 2. Approach / Rez window stage
    const sApp = structuredClone(s);
    sApp.activeRun!.phase = 'approach_ice';
    sApp.activeRun!.encounter = null;
    sApp.corp.servers.hq.ice[0].isRezzed = false;
    const appHtml = renderAs(sApp, 'corp', seat => (
      <RunOverlay
        state={seat.state}
        {...baseProps}
        rezCards={[seat.state.corp.servers.hq.ice[0]]}
        onRez={() => {}}
        onDoneRezzing={() => {}}
      />
    ));
    expect(appHtml).toContain('data-stage="approach"');
    expect(appHtml).toContain('INTRUSION DETECTED · REZ WINDOW');
    expect(appHtml).toContain('REZ OPEN');

    // 3. Breach stage uses "Server breached" wording
    const sBreach = structuredClone(s);
    sBreach.activeRun!.phase = 'access';
    sBreach.activeRun!.icePosition = null;
    sBreach.activeRun!.encounter = null;
    const breachHtml = renderAs(sBreach, 'corp', seat => <RunOverlay state={seat.state} {...baseProps} />);
    expect(breachHtml).toContain('data-stage="breach"');
    expect(breachHtml).toContain('SERVER BREACHED · ACCESSING HQ');
    expect(breachHtml).toContain('Server breached — Runner accessing files.');
    expect(breachHtml).not.toContain('Perimeter bypassed');

    // 4. Runner POV does not show Corp chyron or Corp vertical cascade; uses Terminal Line-Print + Terminal Stdout Print
    const runnerHtml = renderAs(s, 'runner', seat => (
      <RunOverlay state={seat.state} {...baseProps} runnerControls themeSide="runner" />
    ));
    expect(runnerHtml).not.toContain('data-testid="corp-intrusion-chyron"');
    expect(runnerHtml).not.toContain('fx-enc-header-in');
    expect(runnerHtml).not.toContain('fx-enc-sub-in');
    expect(runnerHtml).toContain('RUN // HQ');
    expect(runnerHtml).toContain('fx-runner-phase-wipe');
    expect(runnerHtml).toContain('fx-runner-phase-in');
    expect(runnerHtml).toContain('fx-runner-phase-caret');
    expect(runnerHtml).toContain('fx-runner-stdout');
    expect(runnerHtml).toContain('fx-runner-stdout-tick');
    expect(runnerHtml).toContain('Encounter Ice');

    // 5. Runner POV shows "Ice Broken" in emerald once all subroutines are broken, and Terminal Stdout Print on breach
    const sAllBroken = structuredClone(s);
    sAllBroken.activeRun!.encounter!.broken = [true, true, true];
    const brokenHtml = renderAs(sAllBroken, 'runner', seat => (
      <RunOverlay state={seat.state} {...baseProps} runnerControls themeSide="runner" />
    ));
    expect(brokenHtml).toContain('Ice Broken');

    const runnerBreachHtml = renderAs(sBreach, 'runner', seat => (
      <RunOverlay state={seat.state} {...baseProps} runnerControls themeSide="runner" />
    ));
    expect(runnerBreachHtml).toContain('Breaching Server');
    expect(runnerBreachHtml).toContain('border-emerald-500/80');
    expect(runnerBreachHtml).toContain('fx-runner-stdout');
    expect(runnerBreachHtml).not.toContain('fx-run-stage-enter');
  });
});
