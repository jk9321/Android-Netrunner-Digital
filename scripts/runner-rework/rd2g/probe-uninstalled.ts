/**
 * R-D 2g due diligence (brief runner-rework/briefs/rd-2g-uninstalled-trash.md): plays one deal on this tree (Normal v
 * Normal) and at every Runner access_trash prompt on a card accessed uninstalled (R&D, HQ, Archives) up to turn MAXT
 * prints today's trash price (corpCardValue left, accessTrash's net) beside the registry owners a zone read would use:
 * V3's card input heldWorth (and keepValue), V4's cardRate (now, later), the card's R&D depth and turnsLeft.
 *   SEED=1001 CORP='The Syndicate (starter)' RUNNER='The Catalyst (starter)' MAXT=3 npx vite-node scripts/runner-rework/rd2g/probe-uninstalled.ts
 */
import { activePrompt, createInitialGameState, findCardAnywhere } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { corpCardValue, keepValue } from '../../../src/ai/evaluate';
import { heldWorth, inDecision } from '../../../src/ai/handValues';
import { cardRate } from '../../../src/ai/valueModel';
import { turnsLeft } from '../../../src/ai/cardProfiles';
import { accessTrash } from '../../../src/ai/accessPrices';
import { creditCost } from '../../../src/ai/subroutineCosts';
import { runnerPorts } from '../../../src/ai/runnerPorts';

const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(d => d.name === process.env.CORP)!;
const r = decks.find(d => d.name === process.env.RUNNER)!;
const g = new GameRunner(createInitialGameState(deckGameSetup(Number(process.env.SEED), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const maxT = Number(process.env.MAXT ?? 3);
const f2 = (n: number | undefined) => (n === undefined ? '-' : n.toFixed(2));
for (let k = 0; k < 20000 && !g.state.winner && g.state.turnNumber <= maxT; k++) {
  const s = g.state;
  const p = activePrompt(s);
  if (p?.kind === 'access_trash' && p.side === 'runner' && s.activeRun && ['rd', 'hq', 'archives'].includes(s.activeRun.server)) {
    const card = findCardAnywhere(s, p.cardInstanceId)!;
    const installed = Object.values(s.corp.servers).some(v => v.root.some(x => x.instanceId === card.instanceId));
    if (!installed) {
      const row = inDecision(s, 'runner', () => {
        const purse = runnerPorts.accessPurse(s);
        const t = accessTrash(s, card, purse);
        return { v11: corpCardValue(card, s, 'runner', true), net: t?.net, held: heldWorth(s, card, 'corp'), keep: keepValue(s, card), now: cardRate(s, 'corp', 'now'), later: cardRate(s, 'corp', 'later'), cost: creditCost(s, p.trashCost ?? 0) };
      });
      const depth = s.corp.rd.findIndex(x => x.instanceId === card.instanceId);
      const zone = depth >= 0 ? 'rd' : s.corp.hq.some(x => x.instanceId === card.instanceId) ? 'hq' : [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].some(x => x.instanceId === card.instanceId) ? 'archives' : 'other';
      g.step();
      const took = g.state.log.slice(-3).map(l => l.message).join(' / ');
      console.log(`T${s.turnNumber} run ${s.activeRun.server} zone ${zone} ${card.cardCode} trash ${p.trashCost} (credits ${s.runner.credits}): V11 ${f2(row.v11)}, net ${f2(row.net)}, creditCost ${f2(row.cost)} | V3 held ${f2(row.held)} keep ${f2(row.keep)} | V4 now ${f2(row.now)} later ${f2(row.later)} | rd depth ${depth} turnsLeft ${f2(turnsLeft(s))} | ${took}`);
      continue;
    }
  }
  g.step();
}
