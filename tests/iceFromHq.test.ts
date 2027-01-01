import { describe, expect, it } from 'vitest';
import { executeAction, GameState } from '../src/core';
import { certainInHand, revealInHand } from '../src/core/engine/helpers';
import { updateKnowledge } from '../src/core/engine/rdKnowledge';
import { newViewIds, viewFor } from '../src/core/view';
import { giveCard, newGame } from './helpers';

// R-550: what the Runner surely knew of HQ as an ice went down. Which place a card came from and the size of HQ are open
// (rules 4.6.6a, 4.3.4, 10.2.3a), a card seen in HQ stays known (10.2.2b), and which card left is not (1.12.3).
const WALL = '30074'; // an ice
const TOWER = '30073'; // another ice
const AGENDA = '30070'; // Superconducting Hub

function board(codes: string[], seen: number[]): [GameState, string[]] {
  const s = newGame();
  s.corp.hq = [];
  s.corp.knownToRunner = [];
  s.corp.credits = 20;
  s.corp.clicks = 3;
  const ids = codes.map(c => giveCard(s, 'corp', c));
  if (seen.length) revealInHand(s, 'corp', s.corp.hq.filter((_, i) => seen.includes(i)));
  // One action, so the sightings are placed before the install (one diff an action)
  return [executeAction(s, { type: 'GAIN_CREDIT', player: 'corp' }), ids];
}
const install = (s: GameState, id: string, server = 'hq') => executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: server });

describe('R-550: corp.iceFromHq', () => {
  it('an ice installed from HQ keeps the ice the Runner surely knew there and the count it did not', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA, AGENDA], [0, 2]);
    expect(install(s, wall).corp.iceFromHq).toEqual({ [wall]: { unknown: 2, sure: [[WALL, 1]] } });
  });

  it('the entry is the same whichever ice went down (1.12.3)', () => {
    const [s, [wall, tower]] = board([WALL, TOWER, AGENDA], [0]);
    expect(Object.values(install(s, wall).corp.iceFromHq!)).toEqual(Object.values(install(s, tower).corp.iceFromHq!));
  });

  it('no entry where the Runner knew no ice in HQ', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [2]);
    expect(install(s, wall).corp.iceFromHq).toBeUndefined();
  });

  it('a card seen in HQ again after the install comes off the entry (10.2.2b)', () => {
    const [s, [, tower]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, tower);
    expect(certainInHand(down, 'corp')).toEqual([]);
    const t = structuredClone(down);
    revealInHand(t, 'corp', t.corp.hq.filter(c => c.cardCode === WALL));
    updateKnowledge(down, t);
    expect(t.corp.iceFromHq).toBeUndefined();
  });

  it('a second ice reads HQ as it is then, and the first entry stays', () => {
    const [s, [wall, tower]] = board([WALL, TOWER, TOWER, AGENDA], [0, 1, 2]);
    const t = install(install(s, wall), tower, 'rd');
    expect(t.corp.iceFromHq![wall]).toEqual({ unknown: 1, sure: [[TOWER, 2], [WALL, 1]] });
    // One of the three seen ice left unseen: no code is sure by itself but one of the two TOWERs
    expect(t.corp.iceFromHq![tower]).toEqual({ unknown: 2, sure: [[TOWER, 1]] });
  });

  it('the entry goes when the ice is rezzed, or leaves play (1.12.3)', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, wall);
    const rezzed = structuredClone(down);
    for (const c of rezzed.corp.servers.hq.ice) c.isRezzed = true;
    expect(executeAction(rezzed, { type: 'GAIN_CREDIT', player: 'corp' }).corp.iceFromHq).toBeUndefined();
    const back = structuredClone(down);
    back.corp.hq.push(...back.corp.servers.hq.ice.splice(0));
    expect(executeAction(back, { type: 'GAIN_CREDIT', player: 'corp' }).corp.iceFromHq).toBeUndefined();
  });

  it('survives a save, and neither side is sent it', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, wall);
    expect(JSON.parse(JSON.stringify(down)).corp.iceFromHq).toEqual(down.corp.iceFromHq);
    for (const side of ['corp', 'runner'] as const) expect(JSON.stringify(viewFor(down, side, newViewIds(), 'g').view)).not.toContain('iceFromHq');
  });
});
