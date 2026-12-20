import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { assetPartner, scoreInTwoPick } from '../src/ai/corp/placement';
import { scoringRemote } from '../src/ai/corp/lines';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { applyPlanOff } from '../src/ai/synergy';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports (src/ai/corpPorts.ts) as it loads

/**
 * The asset line (plan.corpDebts.assetCover: an econ asset the Corp's own pick puts bare in a remote went behind the
 * cheapest ice from HQ, played first) is DELETED: the goal build's leave-one-out (fixes/corp-gameplan-1217/goal-loo/
 * report.md, arm 4: wins +0.015 (0.013), scored +0.018 (0.031) with it off, behaviour flat). Its off path is what is
 * left: the install is played as picked. assetPartner (below) still moves an asset headed for a new bare remote to an iced
 * remote that waits (3.3.1).
 * Board: deal 1001 turn 10 (tests/fixtures/ice-redirect-1001-t10.json), The Syndicate, 15 credits, 2 clicks, with
 * Palisade inst-23 in HQ made a Nico Campaign (rez 2, trash 2) and remote-1's ice cleared (no scoring remote).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const NICO = '30037';
const position = (edit?: (s: GameState) => void): GameState => {
  const s: GameState = structuredClone(read('ice-redirect-1001-t10.json'));
  s.corp.hq.find(c => c.instanceId === 'inst-23')!.cardCode = NICO;
  s.corp.servers['remote-1'].ice = [];
  edit?.(s);
  return s;
};
const newRemote = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-23', asNewRemote: true } as GameAction;
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

describe('the asset line deleted', () => {
  it('the Nico Campaign install is played as picked, with no line held', () => {
    const s = position();
    const first = inCorp(s, () => scoreInTwoPick(s, newRemote, null));
    expect(first.action).toBe(newRemote);
    expect(first.held).toBeNull();
  });

  it('plan.corpDebts.assetCover is a deleted switch: PLAN_OFF naming it throws', () => {
    expect(() => applyPlanOff('corpDebts.assetCover')).toThrow(/deleted/);
  });

  it('a score line still wins: deal 1411 turn 6 keeps Whitespace for Orbital Superiority', () => {
    const s: GameState = structuredClone(read('ice-redirect-1411-t6.json'));
    s.corp.hq.find(c => c.instanceId === 'inst-27')!.cardCode = NICO;
    const pick = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-27', asNewRemote: true } as GameAction;
    const two = inCorp(s, () => scoreInTwoPick(s, pick, null));
    expect(two.held?.line.agendaId).toBe('inst-4');
    expect(two.action).toMatchObject({ cardInstanceId: 'inst-41' });
  });
});

describe('assetPartner: an asset or upgrade headed for a new bare remote goes to a waiting iced remote (3.3.1)', () => {
  // Claude's play test round 2, game 2 action #177 (turn 11, 9 credits): remote-1 has Palisade and Ansel 1.0 and an
  // empty root, no agenda in HQ; the Corp put Clearinghouse on a new remote and the Runner trashed it for 3
  const g2 = () => read('asset-partner-pt2-g2-177.json');
  const clearinghouse = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-22', asNewRemote: true } as GameAction;

  it('play test G2 #177: Clearinghouse goes to remote-1', () => {
    const s = g2();
    expect(inCorp(s, () => assetPartner(s, clearinghouse))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-22', targetServerId: 'remote-1' });
  });

  it('not the scoring remote while an agenda waits in HQ and a counted line could use it (reservedForAgenda)', () => {
    let s: GameState = structuredClone(g2());
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-agenda', cardCode: '30068' });
    expect(inCorp(s, () => scoringRemote(s)?.id)).toBe('remote-1');
    // No rez set holds remote-1 within the line's horizon: not reserved, the asset may take it (3.3.1)
    expect(inCorp(s, () => assetPartner(s, clearinghouse))).toMatchObject({ targetServerId: 'remote-1' });
    // Against a Runner with no money and no breakers a rez set holds: it stays reserved for the agenda
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    s.corp.credits = 100;
    s.runner.credits = 0;
    s.runner.rig.programs = [];
    s.runner.rig.resources = [];
    s.runner.rig.hardware = [];
    expect(inCorp(s, () => assetPartner(s, clearinghouse))).toBeNull();
  });

  it('an econ asset goes to the iced remote that waits (assetPartner)', () => {
    const s: GameState = structuredClone(read('ice-redirect-1001-t10.json'));
    s.corp.hq.find(c => c.instanceId === 'inst-23')!.cardCode = NICO;
    expect(inCorp(s, () => assetPartner(s, newRemote))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-23', targetServerId: 'remote-1' });
  });
});
