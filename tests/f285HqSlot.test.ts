import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai';
import { Candidate, corpCandidates } from '../src/ai/corp/candidates';
import { corpCardValue } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { simulate } from '../src/ai/prompts';

/**
 * Tracker F285 part 2 (netrunner-ai/fixes/corp-1215/laneA/part2-step0.md): an upgrade's slot on HQ (effectValues.ts
 * slotAccess) prices one access there at R&D's density, what HQ refills with (the mandatory draw, CR 5.6.1e) over the
 * turns the card stands, not at today's HQ mix. On today's mix every card played out of HQ raised each HQ protector's worth: on std-a-perfect-flag v std-esa-strike-back 404 (Earth Station, limit 1 remote) two Flagships in
 * HQ's root made each install over remote-1's root worth +17 to +68 (rule 8.5.6a trashes the asset there), and the
 * Corp churned Wall to Wall, Spin Doctor and Anthill through it. Boards: that game's T16 (n338, 1 click: Spin Doctor
 * over a rezzed Wall to Wall) and T22 (n443, 2 clicks: Spin Doctor over Anthill Excavation Contract).
 */
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string };
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const corp = <T>(f: () => T): T => asSide('corp', f);
const order = (s: GameState): Candidate[] => inDecision(s, 'corp', () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }));
const title = (s: GameState, id: string) => cardDef(s.corp.hq.find(c => c.instanceId === id)!).title;
const spinOver = (s: GameState, list: Candidate[]) => list.find(c => c.action.type === 'INSTALL_CARD' && (c.action as Install).targetServerId === 'remote-1' && title(s, (c.action as Install).cardInstanceId) === 'Spin Doctor');
const flagships = (s: GameState) => s.corp.servers.hq.root.filter(c => cardDef(c).title === 'Flagship');

describe('F285 part 2: an HQ upgrade reads HQ at R&D\'s density', () => {
  it('n338: a Flagship is worth the same after a card leaves HQ', () => {
    const s = read('f285-flag-404-n338.json');
    const spin = spinOver(s, corp(() => order(s)))!.action;
    const after = corp(() => inDecision(s, 'corp', () => simulate(structuredClone(s), spin)))!;
    const worth = (b: GameState) => corp(() => inDecision(s, 'corp', () => flagships(b).map(c => corpCardValue(c, b, 'corp'))));
    expect(flagships(s)).toHaveLength(2);
    worth(after).forEach((v, i) => expect(v).toBeCloseTo(worth(s)[i], 6));
  });

  it('f285-flag-404-n338.json: Spin Doctor over Wall to Wall files behind (the support slot\'s)', () => {
    const s = read('f285-flag-404-n338.json');
    expect(s.corp.servers['remote-1'].root.some(c => cardDef(c).title === 'Wall to Wall')).toBe(true);
    expect(corp(() => spinOver(s, order(s)))).toMatchObject({ line: 4, behind: true, support: true });
  });

  // Moved by the switch cleanup (2026-12-15): with the Corp's plan.rezPlacement.assetRisk gone (played off in the measured
  // base; base with corp:rezPlacement.assetRisk off alone leads line 4 too) the trade passes line 4's credit test and leads
  // line 4 again. Since the Corp reads an iced asset root as its scoring remote (scoringRemote's assets form in Corp
  // frames), remote-1 (four ice over Anthill) is the scoring remote kept for the two agendas in HQ (SDS Drone Deployment,
  // The Basalt Spire), so the asset-over-asset trade there files behind: the agenda, not another asset, overwrites it
  it('f285-flag-404-n443.json: Spin Doctor over Anthill Excavation Contract files behind (the scoring remote is kept for the agendas)', () => {
    const s = read('f285-flag-404-n443.json');
    expect(s.corp.servers['remote-1'].root.some(c => cardDef(c).title === 'Anthill Excavation Contract')).toBe(true);
    expect(corp(() => spinOver(s, order(s)))).toMatchObject({ line: 4, behind: true });
  });
});
