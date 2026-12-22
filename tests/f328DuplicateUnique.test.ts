import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef, sameNameUniques } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { rezCandidates } from '../src/ai/playout';
import { installCorpForTest, newGame, run, startRunnerTurn, toCorp } from './helpers';

/**
 * The Corp's second copy of a unique upgrade. Rules (Comprehensive Rules v26.03) 10.1.1 and 10.3.1d: when a second unique
 * card of the same name becomes active, the older one is trashed at the next checkpoint. So a copy next to the active one
 * is never rezzed (that server already has the defence), one in another server only for a stake there, and none is
 * installed into a root that already holds one. Boards from traced games (corp deck, seed, turn).
 */
const load = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const AMAZE = '30058';
const SPIN = '30053';
const rezPick = (s: GameState) => new SimpleCorpAI({ search: false }).chooseRez(s, rezCandidates(s, 'approach_server')) as { cardInstanceId: string } | null;
const inRoot = (s: GameState, server: string, title: string) => s.corp.servers[server].root.filter(c => cardDef(c).title === title);
/** The Corp's window as the Runner approaches a server with no ice. */
function approach(s: GameState, server: string): GameState {
  startRunnerTurn(s);
  const r = toCorp(run(s, server));
  expect(r.activeRun?.phase).toBe('approach_server');
  return r;
}

describe('a second copy of a unique upgrade', () => {
  it('is not rezzed beside the active copy in the same server, an agenda at stake or not', () => {
    for (const [name, title] of [['f328-hyper-1461-t6', 'AMAZE Amusements'], ['f328-nodocs-820114-t12', 'Malapert Data Vault']]) {
      const s = load(name);
      const copies = inRoot(s, s.activeRun!.server, title);
      expect(copies.map(c => c.isRezzed).sort()).toEqual([false, true]);
      const second = copies.find(c => !c.isRezzed)!;
      expect(sameNameUniques(s, second)).toHaveLength(1);
      expect(rezPick(s)?.cardInstanceId).not.toBe(second.instanceId);
    }
  });

  it('is rezzed when the active copy is in another server and an agenda is at stake in this one', () => {
    const s = load('f328-gimbatul-2761-t16');
    const second = inRoot(s, 'remote-3', 'AMAZE Amusements')[0];
    expect(inRoot(s, 'hq', 'AMAZE Amusements')[0].isRezzed).toBe(true);
    expect(rezPick(s)?.cardInstanceId).toBe(second.instanceId);
  });

  it('is not rezzed at a central with nothing at stake while the copy elsewhere is active; it is with that copy unrezzed', () => {
    for (const active of [true, false]) {
      const s = newGame();
      s.corp.credits = 10;
      installCorpForTest(s, AMAZE, 'remote-1', active);
      const second = installCorpForTest(s, AMAZE, 'rd');
      expect(rezPick(approach(s, 'rd'))?.cardInstanceId).toBe(active ? undefined : second);
    }
  });

  it('is not installed into a root that already holds one', { timeout: 60_000 }, () => {
    const s = load('f328-hyper-1461-t5');
    const held = s.corp.hq.find(c => cardDef(c).title === 'AMAZE Amusements')!;
    expect(inRoot(s, 'remote-1', 'AMAZE Amusements')).toHaveLength(1);
    const same = (a: unknown) => expect(a).not.toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: held.instanceId, targetServerId: 'remote-1' });
    const ranked = new SimpleCorpAI({ search: false }).rankMain(s);
    expect(ranked.length).toBeGreaterThan(0);
    ranked.forEach(r => same(r.action));
    same(new SimpleCorpAI().chooseAction(s));
  });
});

describe('a second copy of a region (3.6.5d: the install trashes the region already in that root)', () => {
  const REGION = 'Tranquility Home Grid';

  it('is not installed over the first', { timeout: 60_000 }, () => {
    const s = load('same-region-700048-t14');
    const held = s.corp.hq.find(c => cardDef(c).title === REGION)!;
    expect(inRoot(s, 'remote-4', REGION)).toHaveLength(1);
    const over = { type: 'INSTALL_CARD', cardInstanceId: held.instanceId, targetServerId: 'remote-4' };
    new SimpleCorpAI({ search: false }).rankMain(s).forEach(r => expect(r.action).not.toMatchObject(over));
    expect(new SimpleCorpAI().chooseAction(s)).not.toMatchObject(over);
  });
});

describe('a second Spin Doctor', () => {
  it('is still rezzed in a run while the first is active: its draw on rez pays again', () => {
    const s = newGame();
    installCorpForTest(s, SPIN, 'remote-1', true);
    const second = installCorpForTest(s, SPIN, 'remote-2');
    expect(rezPick(approach(s, 'remote-2'))?.cardInstanceId).toBe(second);
  });
});
