/**
 * The Corp's rez at the Runner's approach to unrezzed ice, on runs that put agendas at stake. The g3 deals, Normal v
 * Normal, whole games. At each approach to unrezzed ice that the Corp may rez (REZ_CARD legal) on a run whose breached
 * server is a remote with an agenda in its root, or HQ with an agenda in it: the counted call (rez.ts countedRez), the
 * priced parts (rezModel modelRezParts), rezStops for this ice alone and with the inner ice the Corp can afford, the
 * ice's rez cost, the Corp's credits and the Runner's credits; at the run's end whether the ice was rezzed and whether
 * an agenda was stolen. One JSON line a window ("rez"), one a game ("game"). Measurement only: play is unchanged.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/rez-window.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, cardDef, createInitialGameState, isLegalAction } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { countedRez, rezStops } from '../../src/ai/corp/rez';
import { modelRezParts } from '../../src/ai/rezModel';
import { stakeServer } from '../../src/ai/corp/pools';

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
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
/** Rezzed at the run's end (ice is rezzed at its approach, rule 6.9.2; trashed ice reads as not rezzed). */
const rezzedNow = (s: GameState, id: string) => Object.values(s.corp.servers).some(v => v.ice.some(c => c.instanceId === id && c.isRezzed));

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  let pending: Record<string, unknown>[] = [];
  let seen = new Set<string>();
  let stolenAt = 0;
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    const run = s.activeRun;
    if (!run && pending.length) {
      const got = s.runner.scoreArea.length - stolenAt;
      for (const p of pending) console.log(JSON.stringify({ ...p, rezzed: rezzedNow(s, p.ice as string), stolen: got }));
      pending = [];
      seen = new Set();
    }
    if (run && run.phase === 'approach_ice' && run.icePosition !== null) {
      const server = s.corp.servers[run.server];
      const ice = server?.ice[run.icePosition];
      const at = stakeServer(run);
      const bs = at ? s.corp.servers[at] : undefined;
      const stake = !bs ? null : bs.isRemote && bs.root.some(isAgenda) ? 'remote' : at === 'hq' && s.corp.hq.some(isAgenda) ? 'hq' : null;
      const key = ice ? ice.instanceId + ':' + run.icePosition : '';
      if (ice && !ice.isRezzed && stake && !seen.has(key) && isLegalAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId })) {
        seen.add(key);
        if (!pending.length) stolenAt = s.runner.scoreArea.length;
        const facts = inDecision(s, 'corp', () => {
          const parts = modelRezParts(s, ice);
          return { call: countedRez(s, ice), stopsAlone: rezStops(s, ice, false), stopsWith: rezStops(s, ice, true), gain: parts ? +(parts.rez - parts.pass).toFixed(2) : null, modelStops: parts?.stops ?? null };
        });
        pending.push({ kind: 'rez', seed, corp: corpName, turn: s.turnNumber, stake, server: run.server, pos: run.icePosition, iceCount: server.ice.length, ice: ice.instanceId, title: cardDef(ice).title, cost: rezCost(s, ice), credits: s.corp.credits, runnerCredits: s.runner.credits, ...facts });
      }
    }
    if (!gr.step()) break;
  }
  const s = gr.state;
  for (const p of pending) console.log(JSON.stringify({ ...p, rezzed: rezzedNow(s, p.ice as string), stolen: s.runner.scoreArea.length - stolenAt }));
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, secs: Math.round((Date.now() - t0) / 1000) }));
}
