/**
 * The agenda gate's two sides, predicted v what happened (corp/candidates.ts agendaMove: an install is "safe" when the
 * remote's stealOdds is below hqAgendaRisk). At the end of each Corp turn with an agenda the Corp knows in HQ: the HQ
 * side as the gate reads it (runSuccess(hq) x accesses / |HQ|, plus Archives' runSuccess when the hand-size discard
 * must take an agenda), and on the Runner turn that follows, the share of those agendas taken from HQ (or from Archives
 * after the discard). At the end of each Corp turn with an agenda in a remote root: the remote's stealOdds and whether
 * it was stolen that Runner turn, with the Runner's icebreakers before and after that turn, its credits and grip. One JSON line a Corp turn ("turn"). Measurement only.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/gate-calib.ts
 */
import { readFileSync } from 'node:fs';
import { GameState, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { breachAccesses } from '../../src/ai/accessPrices';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';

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

const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const runnerAgendas = (s: GameState) => new Set(s.runner.scoreArea.map(c => c.instanceId));
const breakers = (s: GameState) => s.runner.rig.programs.filter(c => (cardDef(c).keywords ?? '').toLowerCase().includes('icebreaker')).map(c => cardDef(c).title);

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let open: { rig: string[]; credits: number; grip: number; t: number; hq: string[]; pred: number; take: number; discard: number; remotes: { id: string; agenda: string; odds: number; ice: number }[] } | null = null;
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    if (!gr.step()) break;
    const a = gr.state;
    // The Corp's turn has ended: read both sides on the board the Runner's turn starts from
    if (s.activePlayer === 'corp' && a.activePlayer === 'runner') {
      const hq = a.corp.hq.filter(isAgenda).map(c => c.instanceId);
      const remotes = Object.values(a.corp.servers).filter(v => v.isRemote).flatMap(v => v.root.filter(isAgenda).map(c => ({ v, c })));
      const read = inDecision(a, 'corp', () => {
        const size = a.corp.hq.length;
        const take = size ? runSuccess(a, 'hq') * Math.min(1 + breachAccesses(a, 'hq').accesses, size) / size : 0;
        const over = size - a.corp.handSizeLimit - a.corp.hq.filter(c => !isAgenda(c)).length;
        const discard = over > 0 ? runSuccess(a, 'archives') : 0;
        return { take, discard, remotes: remotes.map(({ v, c }) => ({ id: v.id, agenda: c.instanceId, odds: stealOdds(a, v.id), ice: v.ice.length })) };
      });
      open = { rig: breakers(a), credits: a.runner.credits, grip: a.runner.grip.length, t: s.turnNumber, hq, pred: read.take + read.discard, take: read.take, discard: read.discard, remotes: read.remotes };
    }
    // The Runner's turn has ended: what was taken
    if (open && s.activePlayer === 'runner' && a.activePlayer === 'corp') {
      const got = runnerAgendas(a);
      console.log(JSON.stringify({ kind: 'turn', seed, corp: corpName, t: open.t, hqN: open.hq.length, hqSize: s.corp.hq.length, pred: open.pred, take: open.take, discard: open.discard, hqTaken: open.hq.filter(id => got.has(id)).length,
        remotes: open.remotes.map(r => ({ ...r, stolen: got.has(r.agenda) })), rigBefore: open.rig, rigAfter: breakers(a), runnerCredits: open.credits, grip: open.grip }));
      open = null;
    }
  }
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: gr.state.winner, turns: gr.state.turnNumber }));
}
