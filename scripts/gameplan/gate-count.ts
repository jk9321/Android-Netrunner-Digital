/**
 * How often the run-gate view (passOdds `view`: the Runner's view of the ice and of the card) moves the Corp's steal odds on
 * real agendas: plays g3 deals (DEALS, FROM/COUNT) with this tree's Normal agents and, after each Corp install of an agenda
 * into a remote with ice, reads stealOdds in the Corp's frame on this tree and on the tree at OLD (the gate on the truth).
 * One JSON line a game: each install's turn, server, ice (rezzed), Runner credits and grip, the two odds.
 *   OLD=/tmp/f191wt FROM=0 COUNT=5 npx vite-node scripts/gameplan/gate-count.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { stealOdds } from '../../src/ai/effectValues';
import { inDecision } from '../../src/ai/handValues';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

type Mods = { stealOdds: typeof stealOdds; inDecision: typeof inDecision; corpDecisionView: typeof corpDecisionView };
const OLD = process.env.OLD as string;
const old: Mods = {
  ...((await import(`${OLD}/src/ai/effectValues.ts`)) as Pick<Mods, 'stealOdds'>),
  ...((await import(`${OLD}/src/ai/handValues.ts`)) as Pick<Mods, 'inDecision'>),
  ...((await import(`${OLD}/src/ai/turnPlanner.ts`)) as Pick<Mods, 'corpDecisionView'>),
};
await import(`${OLD}/src/ai/index.ts`);
const now: Mods = { stealOdds, inDecision, corpDecisionView };
const read = (m: Mods, s: GameState, server: string) => {
  const v = m.corpDecisionView(s);
  return m.inDecision(v, 'corp', () => m.stealOdds(v, server));
};
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deals = JSON.parse(readFileSync(process.env.DEALS ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const count = Number(process.env.COUNT ?? 5);
for (const [seed, corp, runner] of deals.slice(from, from + count)) {
  const s0 = createInitialGameState(deckGameSetup(seed, DECKS.find(d => d.name === corp) as never, DECKS.find(d => d.name === runner) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const installs: object[] = [];
  for (let n = 0; n < 20000 && !gr.state.winner; n++) {
    const before = gr.state;
    if (!gr.step()) break;
    const a = gr.last as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
    if (a.type !== 'INSTALL_CARD' || before.activePlayer !== 'corp') continue;
    const card = before.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    if (!card || cardDef(card).type_code !== 'agenda') continue;
    const s = gr.state;
    const server = Object.values(s.corp.servers).find(sv => sv.root.some(c => c.instanceId === card.instanceId));
    if (!server || !server.isRemote || server.ice.length === 0) continue;
    installs.push({
      t: s.turnNumber, server: server.id, ice: server.ice.length, rez: server.ice.filter(i => i.isRezzed).length,
      rc: s.runner.credits, grip: s.runner.grip.length, now: +read(now, s, server.id).toFixed(4), old: +read(old, s, server.id).toFixed(4),
    });
  }
  console.log(JSON.stringify({ seed, corp, runner, installs }));
}
