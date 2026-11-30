import { describe, expect, it } from 'vitest';
import { soundFor } from '../src/ui/sound';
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
