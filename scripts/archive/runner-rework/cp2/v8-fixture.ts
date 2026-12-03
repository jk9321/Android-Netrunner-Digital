/**
 * R-C1 CP2 V8 (brief runner-rework/briefs/rc1-cp2-v8-known-ice.md, bar 1): writes the pin boards of a deal as fixtures.
 * Plays one deal of a recorded pool by the Normal agents (GameRunner, so the Corp's rez window is played; RULE-SCRIPT-RULES)
 * and, at each run that begins on a server with an unrezzed ice the Runner knows (runnerKnows, rule 1.12.5 / 7.1.2), writes
 * the Runner's last main-phase state before it (the board the run was asked on), the Runner's memory, the action and the
 * server. Run it on the base (beta), so the fixture is the game the count saw.
 *
 *   DEAL=1091 POOL=batch T=10 SERVER=remote2 OUT=tests/fixtures/v8/batch-1091-t10.json npx vite-node scripts/archive/runner-rework/cp2/v8-fixture.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';
import { activePrompt, actingSide, createInitialGameState } from '../../../../src/core';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';

const POOL = process.env.POOL ?? 'batch';
const RECORDS = POOL === 'batch' ? '45794820047' : '45800011213';
const deals: { seed: number; corpDeck: string; runnerDeck: string }[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS}.json`, 'utf8'));
const d = deals.find(x => x.seed === Number(process.env.DEAL));
if (!d) throw new Error(`deal ${process.env.DEAL} not in ${POOL}`);
const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const corp = pool.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
const runner = pool.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
const agents = { runner: createAgent('runner', 'normal'), corp: createAgent('corp', 'normal') };
const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, corp, runner)), agents);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const memoryOf = (a: any): [string, string][] => [...(a.memory ?? a.knownCards?.() ?? [])];
const isMain = (s: typeof g.state) => !s.winner && actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s);
let last: { state: typeof g.state; memory: [string, string][]; action: unknown } | null = null;
let wrote = 0;
for (let i = 0; i < 6000 && !g.state.winner; i++) {
  const s = g.state;
  const main = isMain(s);
  const memory = main ? memoryOf(agents.runner) : [];
  if (!g.step()) break;
  if (main) last = { state: structuredClone(s), memory, action: g.last };
  const after = g.state;
  if (!s.activeRun && after.activeRun && !after.activeRun.accessOnly) {
    const server = after.activeRun.server;
    const known = (after.corp.servers[server]?.ice ?? []).filter(c => !c.isRezzed && c.runnerKnows);
    const at = `T${s.turnNumber} ${server} known ${known.map(c => c.cardCode).join(',')}`;
    if (known.length) console.log(at);
    const want = (!process.env.T || Number(process.env.T) === s.turnNumber) && (!process.env.SERVER || process.env.SERVER === server);
    if (known.length && want && last && last.state.turnNumber === s.turnNumber && process.env.OUT && !wrote++) {
      writeFileSync(process.env.OUT, JSON.stringify({ deal: d.seed, pool: POOL, T: s.turnNumber, server, known: known.map(c => c.instanceId), ...last }));
      console.log(`wrote ${process.env.OUT}`);
    }
    last = null;
  }
}
