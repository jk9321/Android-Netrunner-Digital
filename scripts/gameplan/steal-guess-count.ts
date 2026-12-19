/**
 * S13 count (split-valuations audit, 12-19; measurement only): at each Runner turn start, for each remote holding an
 * installed agenda, the Corp's guess that the Runner steals it this turn (effectValues.ts stealOdds, the Corp's view) beside
 * the Runner's own run read (runner/read.ts runWorth on its decision view, net of the click) and what the Runner then did
 * (ran it, stole it). One JSON line a remote-turn ("row"), a game ("game").
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/steal-guess-count.ts
 */
import { readFileSync } from 'node:fs';
import { GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView, runnerDecisionView } from '../../src/ai/turnPlanner';
import { stealOdds } from '../../src/ai/effectValues';
import { runWorth } from '../../src/ai/runner/read';
import { asRezzed, iceCreditNeed } from '../../src/ai/runs';
import { runnerEarnings } from '../../src/ai/nextTurnMoney';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => DECKS.find(x => x.name === name)!;
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);
const runnerMain = (s: GameState) => s.activePlayer === 'runner' && !s.turnStep && !activePrompt(s) && !s.activeRun && s.runner.clicks > 0;

for (const [seed, corpName, runnerName] of deals) {
  const runnerAgent = createAgent('runner', 'normal');
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: runnerAgent });
  let pending = false;
  let open: { rows: Record<string, unknown>[]; ran: Set<string>; score: number; turn: number } | null = null;
  let rows = 0;
  for (let k = 0; k < 20000 && !gr.state.winner; k++) {
    const s = gr.state;
    if (pending && runnerMain(s)) {
      pending = false;
      const out: Record<string, unknown>[] = [];
      for (const sv of Object.values(s.corp.servers)) {
        if (!sv.isRemote) continue;
        const agenda = sv.root.find(c => cardDef(c).type_code === 'agenda');
        if (!agenda) continue;
        const guess = asSide('corp', () => inDecision(s, 'corp', () => stealOdds(corpDecisionView(structuredClone(s)), sv.id)));
        const own = asSide('runner', () => inDecision(s, 'runner', () => runWorth(runnerDecisionView(structuredClone(s), (runnerAgent as { memory?: never }).memory), sv.id)));
        const need = sv.ice.reduce((n, c) => n + Math.min(99, iceCreditNeed(s, asRezzed(s, c))), 0);
        out.push({ server: sv.id, agenda: agenda.instanceId, pts: cardDef(agenda).agenda_points ?? 0, ice: sv.ice.length, rezzed: sv.ice.filter(c => c.isRezzed).length, guess, own: Number.isFinite(own) ? own : own > 0 ? 999 : -999, need, credits: s.runner.credits, budget: s.runner.credits + (runnerEarnings(s)[Math.max(0, s.runner.clicks - 1)] ?? 0) });
      }
      open = { rows: out, ran: new Set(), score: s.runner.score, turn: s.turnNumber };
    }
    const before = gr.state;
    if (!gr.step()) break;
    const after = gr.state;
    if (open && after.activeRun) open.ran.add(after.activeRun.server);
    if (before.activePlayer === 'corp' && after.activePlayer === 'runner') pending = true;
    if (open && before.activePlayer === 'runner' && after.activePlayer === 'corp') {
      for (const r of open.rows) {
        const stolen = after.runner.scoreArea.some(c => c.instanceId === r.agenda);
        console.log(JSON.stringify({ kind: 'row', seed, turn: open.turn, ...r, ran: open.ran.has(r.server as string), stolen }));
        rows++;
      }
      open = null;
    }
  }
  console.log(JSON.stringify({ kind: 'game', seed, winner: gr.state.winner, rows }));
}
