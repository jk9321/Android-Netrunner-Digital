import { describe, expect, it } from 'vitest';
import { setSoundVolume, soundFor, soundVolume } from '../src/ui/sound';
import { newGame } from './helpers';
import { executeAction } from '../src/core';

describe('soundFor endgame outcomes', () => {
  it('plays runner_win on Runner point victory for Runner listener, lose for Corp listener', () => {
    const prev = newGame();
    const next = {
      ...prev,
      winner: 'runner' as const,
      winReason: 'Runner scored 7 agenda points!',
      runner: { ...prev.runner, score: 7 },
    };

    expect(soundFor(prev, next, 'runner')).toBe('runner_win');
    expect(soundFor(prev, next, 'corp')).toBe('lose');
    expect(soundFor(prev, next, null)).toBe('runner_win');
  });

  it('plays corp_win on Corp point victory for Corp listener, lose for Runner listener', () => {
    const prev = newGame();
    const next = {
      ...prev,
      winner: 'corp' as const,
      winReason: 'Corp scored 7 agenda points!',
      corp: { ...prev.corp, score: 7 },
    };

    expect(soundFor(prev, next, 'corp')).toBe('corp_win');
    expect(soundFor(prev, next, 'runner')).toBe('lose');
    expect(soundFor(prev, next, null)).toBe('corp_win');
  });

  it('plays default lose sound for Runner listener on flatline, and win for Corp listener', () => {
    const prev = newGame();
    const next = {
      ...prev,
      winner: 'corp' as const,
      winReason: 'Runner flatlined',
    };

    expect(soundFor(prev, next, 'runner')).toBe('lose');
    expect(soundFor(prev, next, 'corp')).toBe('win');
    expect(soundFor(prev, next, null)).toBe('win');
  });

  it('plays deckout when Corp R&D is depleted', () => {
    const prev = newGame();
    const next = {
      ...prev,
      winner: 'runner' as const,
      winReason: 'Corp decked out (R&D is empty)',
    };

    expect(soundFor(prev, next, 'runner')).toBe('deckout');
    expect(soundFor(prev, next, 'corp')).toBe('deckout');
    expect(soundFor(prev, next, null)).toBe('deckout');
  });

  it('plays concede on player concession', () => {
    const state = newGame();
    const next = executeAction(state, { type: 'CONCEDE', player: 'corp' });

    expect(soundFor(state, next, 'corp')).toBe('concede');
    expect(soundFor(state, next, 'runner')).toBe('concede');
    expect(soundFor(state, next, null)).toBe('concede');
  });
});

describe('soundFor actor-based Corp vs Runner SFX', () => {
  it('routes Corp installs to corp_install and Runner installs to install', () => {
    const base = newGame();
    const corpInstall = {
      ...base,
      log: [...base.log, { id: 'l-corp-inst', turnNumber: base.turnNumber, player: 'corp' as const, message: 'Corp installed a card.', event: 'install' as const }],
    };
    const runnerInstall = {
      ...base,
      log: [...base.log, { id: 'l-run-inst', turnNumber: base.turnNumber, player: 'runner' as const, message: 'Runner installed a program.', event: 'install' as const }],
    };

    expect(soundFor(base, corpInstall, 'runner')).toBe('corp_install');
    expect(soundFor(base, corpInstall, 'corp')).toBe('corp_install');
    expect(soundFor(base, runnerInstall, 'corp')).toBe('install');
    expect(soundFor(base, runnerInstall, 'runner')).toBe('install');
  });

  it('plays corp_advance when an installed Corp card gains advancement counters', () => {
    const base = newGame();
    const installedCard = { ...base.corp.hq[0], isRezzed: false, advancementCounters: 0 };
    const prev = {
      ...base,
      corp: {
        ...base.corp,
        servers: {
          ...base.corp.servers,
          remote1: { id: 'remote1', name: 'Remote Server 1', isRemote: true, ice: [], root: [installedCard] },
        },
      },
    };
    const next = {
      ...prev,
      corp: {
        ...prev.corp,
        servers: {
          ...prev.corp.servers,
          remote1: {
            ...prev.corp.servers.remote1,
            root: [{ ...installedCard, advancementCounters: 1 }],
          },
        },
      },
    };

    expect(soundFor(prev, next, 'corp')).toBe('corp_advance');
    expect(soundFor(prev, next, 'runner')).toBe('corp_advance');
  });

  it('routes fallback click to corp_click when Corp acts and click when Runner acts', () => {
    const base = newGame();
    const corpEndTurn = {
      ...base,
      activePlayer: 'runner' as const,
      log: [...base.log, { id: 'l-corp-end', turnNumber: base.turnNumber, player: 'corp' as const, message: 'Corp ended turn.' }],
    };
    const runnerEndTurn = {
      ...base,
      activePlayer: 'corp' as const,
      log: [...base.log, { id: 'l-run-end', turnNumber: base.turnNumber, player: 'runner' as const, message: 'Runner ended turn.' }],
    };

    expect(soundFor(base, corpEndTurn, 'runner')).toBe('corp_click');
    expect(soundFor(base, runnerEndTurn, 'corp')).toBe('click');
  });
});

describe('soundFor Hybrid POV run & combat cues', () => {
  const sampleRun = (overrides: Partial<NonNullable<ReturnType<typeof newGame>['activeRun']>> = {}) => ({
    server: 'hq',
    phase: 'approach_server' as const,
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
    ...overrides,
  });

  it('plays corp_run_alert for Corp listener and run for Runner/null listener when a run begins', () => {
    const prev = newGame();
    const next = { ...prev, activeRun: sampleRun() };

    expect(soundFor(prev, next, 'corp')).toBe('corp_run_alert');
    expect(soundFor(prev, next, 'runner')).toBe('run');
    expect(soundFor(prev, next, null)).toBe('run');
  });

  it('plays corp_breach_alert for Corp listener and run_breach for Runner/null listener when server is breached', () => {
    const base = newGame();
    const prev = { ...base, activeRun: sampleRun({ breached: false }) };
    const next = { ...base, activeRun: sampleRun({ breached: true, isSuccessful: true, phase: 'access' }) };

    expect(soundFor(prev, next, 'corp')).toBe('corp_breach_alert');
    expect(soundFor(prev, next, 'runner')).toBe('run_breach');
    expect(soundFor(prev, next, null)).toBe('run_breach');
  });

  it('detects break_sub, boost_strength, etr, jack_out, and run_redirect', () => {
    const base = newGame();
    const baseEnc = { iceId: 'ice-1', broken: [false, false], boosts: {}, resolvingIndex: null, iceStrengthModifier: 0 };
    const encRun = sampleRun({
      phase: 'encounter_ice',
      encounter: baseEnc,
    });
    const prevEnc = { ...base, activeRun: encRun };

    const boosted = {
      ...base,
      activeRun: { ...encRun, encounter: { ...baseEnc, boosts: { 'brk-1': 2 } } },
    };
    expect(soundFor(prevEnc, boosted, 'runner')).toBe('boost_strength');
    expect(soundFor(prevEnc, boosted, 'corp')).toBe('boost_strength');

    const broke = {
      ...base,
      activeRun: { ...encRun, encounter: { ...baseEnc, broken: [true, true] } },
    };
    expect(soundFor(prevEnc, broke, 'runner')).toBe('break_sub');

    const seq = (base.signals?.[base.signals.length - 1]?.seq ?? 0) + 1;
    const etr = {
      ...base,
      activeRun: null,
      signals: [...(base.signals ?? []), { seq, type: 'run_end' as const, server: 'hq', kind: 'etr' as const }],
    };
    expect(soundFor(prevEnc, etr, 'runner')).toBe('etr');

    const jackOut = {
      ...base,
      activeRun: null,
      signals: [...(base.signals ?? []), { seq, type: 'run_end' as const, server: 'hq', kind: 'jack_out' as const }],
    };
    expect(soundFor(prevEnc, jackOut, 'runner')).toBe('jack_out');

    const redirected = { ...base, activeRun: { ...encRun, server: 'rd' } };
    expect(soundFor(prevEnc, redirected, 'runner')).toBe('run_redirect');
  });
});

describe('soundFor damage differentiation, cards, status, and SFX volume', () => {
  it('differentiates net, meat, and core damage with core > meat > net precedence', () => {
    const prev = newGame();
    const seq = (prev.signals?.[prev.signals.length - 1]?.seq ?? 0) + 1;

    const net = {
      ...prev,
      signals: [...(prev.signals ?? []), { seq, type: 'damage' as const, damageType: 'net' as const, amount: 2, byCorp: true }],
    };
    const meat = {
      ...prev,
      signals: [...(prev.signals ?? []), { seq, type: 'damage' as const, damageType: 'meat' as const, amount: 3, byCorp: true }],
    };
    const coreAndNet = {
      ...prev,
      signals: [
        ...(prev.signals ?? []),
        { seq, type: 'damage' as const, damageType: 'net' as const, amount: 1, byCorp: true },
        { seq: seq + 1, type: 'damage' as const, damageType: 'core' as const, amount: 1, byCorp: true },
      ],
    };

    expect(soundFor(prev, net, 'runner')).toBe('damage_net');
    expect(soundFor(prev, meat, 'runner')).toBe('damage_meat');
    expect(soundFor(prev, coreAndNet, 'runner')).toBe('damage_core');
  });

  it('detects play_operation, play_event, trash, charge_counter, purge, shuffle, tag_clear, bad_publicity, id_flip, sabotage, and turn handoff', () => {
    const base = { ...newGame(), turnNumber: 2 };
    const seq = (base.signals?.[base.signals.length - 1]?.seq ?? 0) + 1;

    const op = { ...base, signals: [...(base.signals ?? []), { seq, type: 'play' as const, side: 'corp' as const, cardCode: '30075', fromHand: true }] };
    expect(soundFor(base, op, 'corp')).toBe('play_operation');

    const ev = { ...base, signals: [...(base.signals ?? []), { seq, type: 'play' as const, side: 'runner' as const, cardCode: '30030', fromHand: true }] };
    expect(soundFor(base, ev, 'runner')).toBe('play_event');

    const purge = { ...base, signals: [...(base.signals ?? []), { seq, type: 'purge' as const, removed: 2 }] };
    expect(soundFor(base, purge, 'corp')).toBe('purge');

    const shuffle = { ...base, signals: [...(base.signals ?? []), { seq, type: 'shuffle' as const, side: 'corp' as const }] };
    expect(soundFor(base, shuffle, 'corp')).toBe('shuffle');

    const sabotage = { ...base, signals: [...(base.signals ?? []), { seq, type: 'sabotage' as const, fromHq: 1, fromRd: 1 }] };
    expect(soundFor(base, sabotage, 'runner')).toBe('sabotage');

    const tagged = { ...base, runner: { ...base.runner, tags: 2 } };
    const cleared = { ...base, runner: { ...base.runner, tags: 1 } };
    expect(soundFor(tagged, cleared, 'runner')).toBe('tag_clear');

    const badPub = { ...base, corp: { ...base.corp, badPublicity: base.corp.badPublicity + 1 } };
    expect(soundFor(base, badPub, 'corp')).toBe('bad_publicity');

    const flipped = { ...base, runner: { ...base.runner, identity: { ...base.runner.identity, flipped: true } } };
    expect(soundFor(base, flipped, 'runner')).toBe('id_flip');

    const charged = {
      ...base,
      runner: {
        ...base.runner,
        identity: { ...base.runner.identity, tokens: { ...(base.runner.identity.tokens ?? {}), power: 1 } },
      },
    };
    expect(soundFor(base, charged, 'runner')).toBe('charge_counter');

    const installed = { ...base.corp.hq[0], instanceId: 'asset-trash-1', isRezzed: true };
    const prevInstalled = {
      ...base,
      corp: {
        ...base.corp,
        servers: {
          ...base.corp.servers,
          remote1: { id: 'remote1', name: 'Remote 1', isRemote: true, ice: [], root: [installed] },
        },
      },
    };
    const nextTrashed = {
      ...prevInstalled,
      corp: {
        ...prevInstalled.corp,
        servers: {
          ...prevInstalled.corp.servers,
          remote1: { id: 'remote1', name: 'Remote 1', isRemote: true, ice: [], root: [] },
        },
        archives: { ...prevInstalled.corp.archives, faceUp: [...prevInstalled.corp.archives.faceUp, installed] },
      },
    };
    expect(soundFor(prevInstalled, nextTrashed, 'runner')).toBe('trash');

    const corpTurn = { ...base, turnStep: { kind: 'corp_turn_start' as const } };
    expect(soundFor(base, corpTurn, 'corp')).toBe('turn_corp');

    const runnerTurn = { ...base, turnStep: { kind: 'runner_turn_start' as const } };
    expect(soundFor(base, runnerTurn, 'runner')).toBe('turn_runner');
  });

  it('persists and clamps soundVolume between 0 and 1', () => {
    const initial = soundVolume();
    expect(initial).toBeGreaterThanOrEqual(0);
    expect(initial).toBeLessThanOrEqual(1);

    setSoundVolume(0.4);
    expect(soundVolume()).toBeCloseTo(0.4, 5);

    setSoundVolume(1.5);
    expect(soundVolume()).toBe(1);

    setSoundVolume(-0.2);
    expect(soundVolume()).toBe(0);

    setSoundVolume(initial);
  });
});

