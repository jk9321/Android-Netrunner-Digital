import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { createCardInstance } from '../src/core';
import { answer, giveCard, installCorpForTest, newGame, passTurn, useAbility } from './helpers';

// Rules 1.16.10 and 1.16.10b: a player must pay all additional costs along with the regular cost to initiate an
// effect, and if they cannot pay them all, the effect cannot occur. A double's "as an additional cost to play this
// operation, spend [click]" is paid however it is played, also when another card's effect plays it (Humanoid Resources).
const C = { humanoid: '35039', hospitality: '34103', synchro: '36027', plutus: '35073' };

const pick = (s: GameState, ids: string[]) => answer(s, { kind: 'effect_cards', cardInstanceIds: ids });
const candidates = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return p?.kind === 'effect_cards' ? p.candidateIds : [];
};

/** Uses Humanoid Resources with `clicks` clicks and declines its installs, up to "you may play 1 operation". */
function humanoidToOperation(clicks: number, synchrocyclotron = false): { s: GameState; double: string } {
  let s = newGame();
  const hr = installCorpForTest(s, C.humanoid, 'remote1', true);
  if (synchrocyclotron) installCorpForTest(s, C.synchro, 'remote2', true);
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = clicks;
  s.corp.credits = 20;
  const double = giveCard(s, 'corp', C.hospitality);
  s = useAbility(s, 'corp', hr);
  while (s.pendingPrompts[0]?.kind === 'effect_cards' && !s.pendingPrompts[0].message.includes('play 1 operation')) s = pick(s, []);
  expect(s.pendingPrompts[0]?.kind === 'effect_cards' && s.pendingPrompts[0].message).toContain('play 1 operation');
  return { s, double };
}

describe('A double played by another card still costs its extra click (rules 1.16.10b)', () => {
  it('is not offered with no click left', () => {
    const { s, double } = humanoidToOperation(3);
    expect(s.corp.clicks).toBe(0);
    expect(candidates(s)).not.toContain(double);
  });

  it('spends the extra click when there is one', () => {
    let { s, double } = humanoidToOperation(4);
    expect(candidates(s)).toContain(double);
    const credits = s.corp.credits;
    s = pick(s, [double]);
    expect(s.corp.clicks).toBe(0);
    expect(s.corp.credits).toBe(credits - 4 + 6);
    expect(s.log.some(l => l.message.startsWith('Corp spent [click] and 4 [credit] to play Corporate Hospitality'))).toBe(true);
  });

  it('Synchrocyclotron takes the extra click off the first double, played by effect too', () => {
    let { s, double } = humanoidToOperation(3, true);
    expect(candidates(s)).toContain(double);
    s = pick(s, [double]);
    expect(s.corp.clicks).toBe(0);
  });

  it('Plutus plays a transaction double from Archives when the turn begins, spending one of the turn\'s clicks', () => {
    // Rules 5.6.1a and 5.6.1d: the Corp gains its allotted clicks before its turn formally begins
    let s = newGame();
    installCorpForTest(s, C.plutus, 'remote1', true);
    const double = createCardInstance(s, C.hospitality);
    s.corp.archives.faceUp.push(double);
    s.corp.credits = 20;
    s = passTurn(passTurn(s));
    expect(candidates(s)).toContain(double.instanceId);
    const clicks = s.corp.clicks;
    expect(clicks).toBe(3);
    s = pick(s, [double.instanceId]);
    expect(s.corp.clicks).toBe(clicks - 1);
    expect(s.log.some(l => l.message.startsWith('Corp spent [click] and 4 [credit] to play Corporate Hospitality'))).toBe(true);
  });
});
