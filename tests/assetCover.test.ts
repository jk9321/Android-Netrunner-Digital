import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { assetPartner, scoreInTwoPick } from '../src/ai/corp/placement';
import { createAgent } from '../src/ai';
import { scoringRemote } from '../src/ai/corp/lines';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports (src/ai/corpPorts.ts) as it loads

/**
 * assetCover (asset cover step 2, redesign/spec-asset-cover.md, form A: an econ asset the Corp's pick installs bare went
 * behind the cheapest ice from HQ, played first) was deleted in untangle U-M commit 3 (B7, R2.10: it rewrote the
 * look-ahead's pick after the planner chose it; red team finding 2). Its pins went with it, but for Jeff's game: report-39
 * (tests/fixtures/asset-cover-r39-t6.json, from tests/fixtures/human-games), turn 6: the AI Corp, 3 clicks and 3 credits,
 * installed Regolith Mining License bare on a new remote with Tatu-Bola (rez 2) in HQ, and Jeff trashed it that turn for 3
 * (`RULE-PIN-HOLES`: kept, known-failing while the look-ahead does not price an econ asset's trash risk; the risk owner is
 * cardProfiles' risk, an L-48 debt plan.corpDebts.assetCover if the strength pair asks for one).
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const NICO = '30037';
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

describe("an econ asset the Corp installs is not left bare where Jeff trashed it (assetCover's board)", () => {
  it.fails("Jeff's game report-39 turn 6: Regolith Mining License does not go bare onto a new remote (known-failing since U-M commit 3)", { timeout: 120_000 }, () => {
    const s = read('asset-cover-r39-t6.json');
    const a = createAgent('corp', 'normal').chooseAction(structuredClone(s)) as GameAction & { cardInstanceId?: string; asNewRemote?: boolean };
    expect(a.type === 'INSTALL_CARD' && a.cardInstanceId === 'inst-18' && a.asNewRemote).toBe(false);
  });

  it('a score line wins: deal 1411 turn 6 keeps Whitespace for Orbital Superiority', () => {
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
});
