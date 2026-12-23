/**
 * Which ice goes where. The g3 deals, Normal v Normal, whole games. At each Corp ice install: the server it goes to
 * (hq, rd, archives, the scoring remote, another remote, a new remote), the installed ice's break-in against the
 * Runner's rig now (iceCreditNeed, read as rezzed) and its rez cost, and the same for every other ice in HQ then (the
 * strongest the Corp held back). At each Corp turn start: break-in per server class, and the whole toll (iceCost: credits
 * plus damage and tags in credits), since break-in counts only run-ending subroutines. One JSON line an install
 * ("ice"), a turn ("turn"), a game ("game"). Measurement only: play is unchanged.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/ice-alloc.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { nextAgendaRemote } from '../../src/ai/board';
import { iceCost, iceCreditNeed } from '../../src/ai/iceCosts';
import { asRezzed } from '../../src/ai/subroutineCosts';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1];
const deals = JSON.parse(readFileSync(dealsPath ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const jobs = deals.filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const BLOCKED = 99;
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const need = (s: GameState, c: CardInstance) => Math.min(BLOCKED, iceCreditNeed(s, asRezzed(s, c)));
/** The Runner's whole price to get past (runs.ts iceCost: credits plus the harm let through, damage and tags in credits). */
const toll = (s: GameState, c: CardInstance) => Math.min(BLOCKED, iceCost(s, asRezzed(s, c)));
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string };
const classOf = (s: GameState, id: string | undefined) => {
  if (!id) return 'new';
  if (!id.startsWith('remote')) return id;
  return nextAgendaRemote(s)?.id === id ? 'scoring' : 'remote';
};

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  let lastTurn = -1;
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastTurn && !s.activeRun) {
      lastTurn = s.turnNumber;
      const per: Record<string, { ice: number; breakIn: number; toll: number }> = {};
      for (const v of Object.values(s.corp.servers)) {
        if (!v.ice.length) continue;
        const k = classOf(s, v.id);
        const b = Math.min(BLOCKED, v.ice.reduce((t, c) => t + need(s, c), 0));
        if (k === 'remote' && per.remote && per.remote.ice >= v.ice.length) continue;
        per[k] = { ice: v.ice.length, breakIn: b, toll: Math.min(BLOCKED, v.ice.reduce((t, c) => t + toll(s, c), 0)) };
      }
      console.log(JSON.stringify({ kind: 'turn', seed, corp: corpName, turn: s.turnNumber, runnerCredits: s.runner.credits, hqAgendas: s.corp.hq.filter(c => typeOf(c) === 'agenda').length, per }));
    }
    const hqIce = s.activePlayer === 'corp' ? s.corp.hq.filter(c => typeOf(c) === 'ice') : [];
    if (!gr.step()) break;
    const a = gr.last as Install | undefined;
    if (a?.type === 'INSTALL_CARD' && a.player === 'corp') {
      const card = hqIce.find(c => c.instanceId === a.cardInstanceId);
      if (card) {
        const others = hqIce.filter(c => c.instanceId !== card.instanceId).map(c => ({ t: cardDef(c).title, b: need(s, c), r: rezCost(s, c) }));
        console.log(JSON.stringify({ kind: 'ice', seed, corp: corpName, turn: s.turnNumber, to: classOf(s, a.targetServerId), title: cardDef(card).title, b: need(s, card), r: rezCost(s, card), credits: s.corp.credits, runnerCredits: s.runner.credits, others }));
      }
    }
  }
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, secs: Math.round((Date.now() - t0) / 1000) }));
}
