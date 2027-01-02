/**
 * R-364 (bug #110; step 0 and rulings netrunner-ai/runner-rework/r-d/r364/step0.md, red team
 * adversarial/2026-12-16-rd-r364/findings.md): a Corp run stopper the Corp can pay again (B-1001 while the Runner is
 * tagged, The Red Room with counters, Anoetic Void on every approach) ends every run it can pay for in the Runner's walk,
 * not one a walk; and a rezzed stopper's trash is worth the runs it denies in the Runner's view (stopperDenial.ts).
 * Rules (Comprehensive Rules v26.03): 6.1.4 (ending the run), 6.9.4e (paid abilities before the approach), 6.9.4g
 * (approach triggers), 5.2.7f (a run is a basic action, made again), 9.1.6 (once-per-turn limits), 1.17 (trash costs).
 * Board: Jeff's #110 game (Synapse Dark Fate v Florian Sable, seed 3404850919): B-1001 rezzed alone in Remote 1 since
 * T4, the Runner on 4-8 tags; the Runner's turns 16 and 19 at their first click (tests/fixtures/issue-110-t16.json,
 * -t19.json, from the issue's saved game by scripts/bug-report-state.mjs and a replay).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { type GameState, actingSide, executeAction } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { corpCardValue } from '../src/ai/evaluate';
import { asSide, withPricing } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import type { RunOptions } from '../src/ai/runs';
import { runnerPorts } from '../src/ai/runnerPorts';
import { stopperDenialWorth } from '../src/ai/stopperDenial';
import { serverStoppers } from '../src/ai/walk/stoppers';
import { installCorpForTest, installIceForTest } from './helpers';
import { inDecision } from './helpers/pricing';

const B1001 = '34065', RED_ROOM = '36045', VOID = '30050', LEO = '35035', TRANSPORT = '26121', EVENT_HORIZON = '36058';
const board = (turn: 16 | 19): GameState => JSON.parse(readFileSync(new URL(`./fixtures/issue-110-t${turn}.json`, import.meta.url), 'utf8'));
const b1001Of = (s: GameState) => s.corp.servers['remote-1'].root.find(c => c.cardCode === B1001)!;
const ask = (s: GameState, server: string, options: RunOptions = {}) => asSide('runner', () => inDecision(s, 'runner', () => runLine(structuredClone(s), server, options)));
const ranked = (s: GameState) => {
  const ai = new HeuristicRunnerAI({ planner: false });
  return asSide('runner', () => ai.rankMainActions(s));
};
const runRow = (rows: ReturnType<typeof ranked>, server: string) => rows.find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === server)?.score ?? -Infinity;
/** The #110 board without B-1001 (its Remote 1 empty): for the other stoppers' boards. */
const without1001 = (s: GameState): GameState => {
  const x = structuredClone(s);
  x.corp.servers['remote-1'].root = [];
  return x;
};
const stoppersAt = (s: GameState, server: string) => serverStoppers(s, server, false, c => CARDS[c.cardCode]?.stopper, () => 0, () => 0);

describe('the #110 board (Jeff\'s bug): B-1001 ends every run the Runner is tagged for', () => {
  it('T19 (7 tags): no run B-1001 can end reaches its server, the rerun ended too; the line on Remote 16 was the bait run (stop, rerun, breach 66)', () => {
    const s = board(19);
    for (const server of ['remote-16', 'hq']) {
      const a = ask(s, server);
      expect(a.reaches, server).toBe(false);
    }
  });

  it('T16 and T19: run Remote 1 (trash B-1001) is the planner-off ranking\'s top row; no run B-1001 ends outranks it', () => {
    for (const turn of [16, 19] as const) {
      const rows = ranked(board(turn));
      expect(rows[0].action, `T${turn}`).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'remote-1' });
      for (const server of ['hq', 'rd', 'remote-16']) expect(runRow(rows, server), `T${turn} ${server}`).toBeLessThan(runRow(rows, 'remote-1'));
    }
  });

  it('T16: the Normal Runner plays its turn and trashes B-1001 (was: GAIN_CREDIT, run HQ x2 into B-1001, GAIN_CREDIT)', () => {
    let s = board(16);
    const runner = createAgent('runner', 'normal');
    const corp = createAgent('corp', 'normal');
    for (let i = 0; i < 80 && !s.winner && s.turnNumber === 16 && s.activePlayer === 'runner'; i++) {
      const side = actingSide(s);
      if (!side) break;
      s = executeAction(s, (side === 'runner' ? runner : corp).chooseAction(s));
    }
    expect(Object.values(s.corp.servers).some(v => v.root.some(c => c.cardCode === B1001))).toBe(false);
  }, 120_000);

  it('M2: in the Runner\'s view as left B-1001 is the runs it denies, in place of the entry\'s placeholder keep (F111); the Corp\'s view keeps the entry', () => {
    const s = board(16);
    const b = b1001Of(s);
    const denied = asSide('runner', () => inDecision(s, 'runner', () => stopperDenialWorth(s, b)))!;
    expect(denied).toBeGreaterThan(2);
    expect(asSide('runner', () => inDecision(s, 'runner', () => corpCardValue(b, s, 'runner', true)))).toBe(denied);
    expect(asSide('corp', () => corpCardValue(b, s, 'corp'))).toBe(2);
  });

  it('C2: at 2 tags the walk may clear one, so that B-1001 ends the first run on the last tag and the rerun gets in (tagUseful reads a tag-paid stopper)', () => {
    const s = board(19);
    s.runner.tags = 2;
    s.runner.credits = 6;
    const a = ask(s, 'remote-16');
    expect(a.reaches).toBe(true);
    expect(a.end).toMatchObject({ tags: 0 });
  });
});

describe('a stopper is not a lock on every server, and the Corp reads one use', () => {
  it('T16 at 1 tag and 8 credits: the cheap R&D look is still the top row (ending it costs the Corp the Runner\'s only tag)', () => {
    const s = board(16);
    s.runner.tags = 1;
    s.runner.credits = 8;
    expect(ranked(s)[0].action).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'rd' });
  });

  it('a Corp decision reads each stopper used once a walk, on the same position object too: its imagined Runner gets in on the rerun, the Runner\'s own decision does not', () => {
    const s = board(19);
    const imagined = () => asSide('corp', () => asSide('runner', () => runLine(s, 'remote-16').reaches));
    expect(imagined()).toBe(true);
    expect(asSide('runner', () => inDecision(s, 'runner', () => runLine(s, 'remote-16').reaches))).toBe(false);
    expect(imagined()).toBe(true);
    expect(serverStoppers(s, 'remote-16', false, c => CARDS[c.cardCode]?.stopper, () => 0, () => 0, true).map(x => x.times)).toEqual([1]);
  });
});

describe('the class: a stopper stops as often as its limit lets it (the red team\'s S2 table)', () => {
  it('times: B-1001 and Anoetic Void by the walk state\'s cost; The Red Room its counters; LEO, Transport Monopoly (2 counters) and Event Horizon once', () => {
    const s = without1001(board(19));
    installCorpForTest(s, B1001, 'remote-1', true);
    const red = installCorpForTest(s, RED_ROOM, 'hq', true);
    s.corp.servers.hq.root.find(c => c.instanceId === red)!.tokens = { power: 2 };
    installCorpForTest(s, VOID, 'remote-16', true);
    const eh = installIceForTest(s, EVENT_HORIZON, 'remote-16', true);
    s.corp.servers['remote-16'].ice.find(c => c.instanceId === eh)!.runnerKnows = true;
    s.corp.identity = { ...s.corp.identity, cardCode: LEO };
    const tm = structuredClone(s.corp.servers.hq.root[0]);
    s.corp.scoreArea.push({ ...tm, instanceId: 'inst-tm', cardCode: TRANSPORT, tokens: { agenda: 2 } });
    const at = (server: string) => Object.fromEntries(stoppersAt(s, server).map(x => [x.id, x.times]));
    const r16 = at('remote-16');
    expect(r16[eh]).toBe(1); // trashSelf
    expect(r16['inst-tm']).toBe(1); // once per turn, 2 counters
    expect(r16[red]).toBe(2); // 2 power counters, no turn limit
    expect(Object.entries(r16).filter(([id]) => s.corp.servers['remote-16'].root.some(c => c.instanceId === id) || s.corp.servers['remote-1'].root.some(c => c.instanceId === id)).every(([, t]) => t === undefined)).toBe(true); // Void, B-1001
  });

  it('The Red Room in HQ: 2 counters end the run on Remote 16 and its rerun; 1 counter ends one, the rerun gets in', () => {
    const s = without1001(board(19));
    const red = installCorpForTest(s, RED_ROOM, 'hq', true);
    const withPower = (power: number): GameState => {
      const x = structuredClone(s);
      x.corp.servers.hq.root.find(c => c.instanceId === red)!.tokens = { power };
      return x;
    };
    expect(ask(withPower(2), 'remote-16').reaches).toBe(false);
    expect(ask(withPower(1), 'remote-16').reaches).toBe(true);
  });

  it('Anoetic Void on Remote 16: the Corp able to pay twice ends both approaches; able to pay once, the rerun gets in', () => {
    const s = without1001(board(19));
    installCorpForTest(s, VOID, 'remote-16', true);
    const withCredits = (credits: number): GameState => ({ ...structuredClone(s), corp: { ...structuredClone(s.corp), credits } });
    expect(ask(withCredits(4), 'remote-16').reaches).toBe(false);
    expect(ask(withCredits(3), 'remote-16').reaches).toBe(true);
  });

  it('Anoetic Void fires once at one approach ("whenever the Runner approaches", 6.9.4g): a run Shred keeps going gets in, though the Corp could pay Void again', () => {
    const s = without1001(board(19));
    s.corp.servers['remote-16'].ice = [];
    installCorpForTest(s, VOID, 'remote-16', true);
    installCorpForTest(s, EVENT_HORIZON, 'remote-16', false);
    // Void's first use leaves 2 cards in HQ: enough for Void again, too few for Shred's 3 (the cards in the root)
    s.corp.credits = 4;
    s.corp.hq = s.corp.hq.slice(0, 4);
    expect(s.corp.hq.length).toBe(4);
    expect(s.corp.servers['remote-16'].root.length).toBe(3);
    s.runner.clicks = 1;
    expect(ask(s, 'remote-16').reaches).toBe(false);
    expect(ask(s, 'remote-16', { firstEndUnless: 'hqTrashRoot' }).reaches).toBe(true);
  });
});

describe('the runs a trash frees are counted on the servers the card can stop a run on, and nowhere else', () => {
  /** The servers a denial reads for the card with `id` (each with it and without it), and its worth. */
  const reads = (s: GameState, id: string): { servers: string[]; worth: number | undefined } => {
    const orig = runnerPorts.runWorth;
    const servers = new Set<string>();
    runnerPorts.runWorth = (st, sv, o) => {
      servers.add(sv);
      return orig(st, sv, o);
    };
    try {
      const card = Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
      const worth = asSide('runner', () => inDecision(s, 'runner', () => stopperDenialWorth(s, card)));
      return { servers: [...servers].sort(), worth };
    } finally {
      runnerPorts.runWorth = orig;
    }
  };
  const others = (s: GameState, home: string) => Object.keys(s.corp.servers).filter(id => id !== home).sort();

  it('B-1001 ("a run against another server"): every server but its own', () => {
    const s = board(19);
    expect(reads(s, b1001Of(s).instanceId).servers).toEqual(others(s, 'remote-1'));
  });

  it('The Red Room ("a run against another server"): every server but its own; with no counter it denies nothing', () => {
    const s = without1001(board(19));
    const red = installCorpForTest(s, RED_ROOM, 'hq', true);
    const withPower = (power: number): GameState => {
      const x = structuredClone(s);
      x.corp.servers.hq.root.find(c => c.instanceId === red)!.tokens = { power };
      return x;
    };
    expect(reads(withPower(2), red).servers).toEqual(others(s, 'hq'));
    expect(reads(withPower(0), red).worth).toBe(0);
  });

  it('Anoetic Void ("whenever the Runner approaches this server"): its own server only, and on its own remote its entry\'s keep (the breach that trashes it takes what it guards)', () => {
    const s = without1001(board(19));
    const inHq = installCorpForTest(s, VOID, 'hq', true);
    const inRemote = installCorpForTest(s, VOID, 'remote-16', true);
    expect(reads(s, inHq).servers).toEqual(['hq']);
    expect(reads(s, inRemote)).toEqual({ servers: [], worth: undefined });
  });
});

describe('M1: a stopper\'s denial never nests (two stoppers covering each other\'s servers)', () => {
  it('inside a denial\'s walks a stopper\'s trash is its entry keep', () => {
    const s = board(16);
    const b = b1001Of(s);
    expect(asSide('runner', () => withPricing({ pricingStopper: true }, () => corpCardValue(b, s, 'runner', true)))).toBe(2);
  });

  it('the Corp\'s imagined Runner (a Corp decision) reads the entry keep; the Runner\'s own decision reads the denial', () => {
    const s = board(16);
    const b = b1001Of(s);
    expect(asSide('corp', () => asSide('runner', () => corpCardValue(b, s, 'runner', true)))).toBe(2);
    expect(asSide('runner', () => corpCardValue(b, s, 'runner', true))).toBeGreaterThan(2);
  });

  it('a decision reads it on its own board: a board a credit on reads the same with no walk, a board with a tag fewer its own', () => {
    const s = board(16);
    const at = (credits: number, tags: number) => ({ ...s, runner: { ...s.runner, credits, tags } });
    const orig = runnerPorts.runWorth;
    let walks = 0;
    runnerPorts.runWorth = (st, sv, o) => (walks++, orig(st, sv, o));
    try {
      asSide('runner', () =>
        inDecision(s, 'runner', () => {
          const b = b1001Of(s);
          const root = stopperDenialWorth(s, b);
          const asked = walks;
          expect(asked).toBeGreaterThan(0);
          expect(stopperDenialWorth(at(s.runner.credits + 1, s.runner.tags), b)).toBe(root);
          expect(walks).toBe(asked);
          expect(stopperDenialWorth(at(s.runner.credits, 0), b)).not.toBe(root);
          expect(walks).toBeGreaterThan(asked);
        }),
      );
    } finally {
      runnerPorts.runWorth = orig;
    }
  });

  it('two rezzed B-1001s in two remotes, each covering the other\'s: one planner-off ranking finishes and no denial walk asks another denial', () => {
    const s = board(16);
    installCorpForTest(s, B1001, 'remote-99', true);
    const orig = runnerPorts.runWorth;
    let walks = 0;
    let depth = 0;
    let deepest = 0;
    runnerPorts.runWorth = (st, sv, o) => {
      walks++;
      deepest = Math.max(deepest, ++depth);
      try {
        return orig(st, sv, o);
      } finally {
        depth--;
      }
    };
    try {
      // Each B-1001 ends a run on the other's remote while the Runner is tagged: neither can be reached (no run row on top)
      const rows = ranked(s);
      expect(rows[0].action.type).not.toBe('INITIATE_RUN');
    } finally {
      runnerPorts.runWorth = orig;
    }
    expect(walks).toBeGreaterThan(0);
    // The denial's walks are the only port calls here (the ranking asks its runs through runLine), so a nested denial
    // would show as a port call inside one
    expect(deepest).toBe(1);
  });
});
