/**
 * An advanced facedown root card is what the rules say it can be: a click advances only an agenda or a card that says
 * it can be advanced (rule 1.18.3; basic action "Advance 1 installed card"), so the Runner's belief reads the agendas over
 * the agendas and the advanceable assets and upgrades, as the price of checking it does, whatever placers it has seen
 * (hiddenPool.ts rootCounts; placed counters, rule 1.18.2, are the owner's named approximation).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { onePool, poolAgendas, rootAgendaBelief, rootAgendaOdds, rootCounts } from '../src/ai/hiddenPool';
import { remoteAgendaOdds } from '../src/ai/serverOdds';
import { newGame, startRunnerTurn } from './helpers';

const OFFWORLD = '30067', CHARLOTTE = '34107', REGOLITH = '30071', HEDGE_FUND = '30075', SEAMLESS = '30040';

describe("Jeff's game #141, turn 11: the advanced Fujii Asset Retrieval on a list with no advanceable asset or upgrade", () => {
  it('reads as an agenda for sure (1.18.3), though Seamless Launch or another any-card placer is public', () => {
    const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-141.json', import.meta.url), 'utf8'));
    let s: GameState = { ...createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck)), stops: report.startStops };
    for (const m of report.moves.slice(0, 234)) s = executeAction(s, m);
    const advanced = Object.values(s.corp.servers).flatMap(sv => sv.root).filter(c => c.advancementCounters > 0 && !c.faceUp && !c.isRezzed);
    expect(advanced.map(c => cardDef(c).title)).toEqual(['Fujii Asset Retrieval']);
    expect(rootAgendaBelief(s, onePool(s, 'runner'), advanced[0])).toBe(1);
  });
});

/** HQ and R&D rewritten to `codes` (the rest Hedge Fund), with Offworld Office facedown in remotes advanced `adv`. */
function board(codes: string[], adv: number[]): GameState {
  const s = newGame(1);
  [...s.corp.hq, ...s.corp.rd].forEach((c, i) => void (c.cardCode = codes[i] ?? HEDGE_FUND));
  adv.forEach((n, k) => {
    const card = s.corp.rd.pop()!;
    card.cardCode = OFFWORLD;
    card.advancementCounters = n;
    s.corp.servers[`remote-${k + 1}`] = { id: `remote-${k + 1}`, name: `Server ${k + 1}`, isRemote: true, ice: [], root: [card] };
  });
  // Seamless Launch faceup in Archives: an any-card placer the Runner has seen used
  const used = s.corp.rd.find(c => c.cardCode === HEDGE_FUND)!;
  s.corp.rd.splice(s.corp.rd.indexOf(used), 1);
  used.cardCode = SEAMLESS;
  used.faceUp = true;
  s.corp.archives.faceUp.push(used);
  startRunnerTurn(s);
  return s;
}

describe('a list with Charlotte Caçador (an asset that says "You can advance this asset")', () => {
  it('an advanced card reads the agendas over the agendas and the Charlottes, never the other assets', () => {
    // 3 Offworld Office (one the advanced root), 2 Charlotte Caçador, 3 Regolith Mining License (cannot be advanced)
    const s = board([OFFWORLD, OFFWORLD, CHARLOTTE, CHARLOTTE, REGOLITH, REGOLITH, REGOLITH], [2]);
    const card = s.corp.servers['remote-1'].root[0];
    expect(rootAgendaBelief(s, onePool(s, 'runner'), card)).toBe(3 / 5);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], card)).toBe(3 / 5);
  });

  it("the advanced roots' take-off still adds up: the roots never hold more agendas than the pool", () => {
    const s = board([OFFWORLD, OFFWORLD, CHARLOTTE, CHARLOTTE, REGOLITH], [2, 3, 0, 0]);
    const p = onePool(s, 'runner');
    const roots = [1, 2, 3, 4].map(k => s.corp.servers[`remote-${k}`].root[0]);
    const inRoots = roots.reduce((n, c) => n + rootAgendaBelief(s, p, c), 0);
    expect(inRoots).toBeLessThanOrEqual(poolAgendas(p).length + 1e-9);
    // Two advanced roots each take their agenda share of an agenda and the rest of a Charlotte, none of a Regolith
    const rc = rootCounts(s, p);
    expect(rc.agendas).toBeCloseTo(poolAgendas(p).length - 2 * rc.advanced, 12);
    expect(rc.assets).toBeCloseTo(rc.pool.assets - 2 * (1 - rc.advanced), 12);
    expect(rootAgendaOdds(s, p, roots[2])).toBeGreaterThan(0);
  });
});
