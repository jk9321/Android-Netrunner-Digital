import { describe, expect, it } from 'vitest';
import { GameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { giveCard, installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * Untangle U4 step 0 (brief netrunner-ai/untangle/briefs/u4-placement-trace.md, Pins): F137 (Reddit player report item 6).
 * Malapert Data Vault: "Whenever you score an agenda from the root of this server, you may search R&D for 1 non-agenda
 * card" (its script, src/core/scripts/corpCards.ts). Remote-2 holds Malapert (rezzed) behind a rezzed Palisade; remote-1
 * the same Palisade and nothing else (Malapert on the higher id, so a tie on the lowest id does not pass the pin). With an agenda in hand, the agenda belongs in Malapert's server: the two servers
 * hold the same, and only remote-1 pays on the score.
 */
const MALAPERT = '30066';
const PALISADE = '30072';
const HUB = '30070'; // Superconducting Hub, 3 to advance
const HEDGE = '30075';

function board(): { s: GameState; hub: string } {
  const s = newGame(3);
  s.corp.hq = [];
  const hub = giveCard(s, 'corp', HUB);
  giveCard(s, 'corp', HEDGE);
  installIceForTest(s, PALISADE, 'remote-1');
  installIceForTest(s, PALISADE, 'remote-2');
  installCorpForTest(s, MALAPERT, 'remote-2', true);
  s.corp.credits = 8;
  return { s, hub };
}

/** The Corp's turn played by the Normal Corp: where the agenda went (null: still in HQ). */
function agendaServer(off: boolean): string | null {
  const was = tuning.plan;
  if (off) applyPlanOff('corpDebts.placementRules');
  try {
    let { s, hub } = board();
    const corp = createAgent('corp', 'normal');
    for (let i = 0; i < 40 && s.activePlayer === 'corp' && !s.winner; i++) {
      if (s.pendingPrompts[0] && s.pendingPrompts[0].side !== 'corp') break;
      s = executeAction(s, corp.chooseAction(s));
    }
    const at = Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === hub));
    return at?.id ?? null;
  } finally {
    tuning.plan = was;
  }
}

describe('U4 pin: Malapert Data Vault (F137)', () => {
  // Known failing on beta 10c6643 with the debt on and off: the Hub goes to remote-1. Nothing the score reads ties the
  // agenda to the server whose upgrade pays on a score there (Malapert's entry is a flat keep/upgrade value): a card
  // entry fact, the owner U4 step 0b names.
  it.fails("the agenda goes to Malapert's server (placementRules on)", { timeout: 120_000 }, () => {
    expect(agendaServer(false)).toBe('remote-2');
  });
  it.fails("the agenda goes to Malapert's server (placementRules off)", { timeout: 120_000 }, () => {
    expect(agendaServer(true)).toBe('remote-2');
  });
});
