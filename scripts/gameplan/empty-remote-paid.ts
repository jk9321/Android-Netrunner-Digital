/**
 * Empty-remote ice and the rez money check (Jeff 04:20Z go: get the scoring remote built sooner). The g3 deals, Normal v
 * Normal, whole games. At each Corp main-phase decision with ice in HQ, every ice install the gameplan order offers into a
 * remote with nothing in its root (or a new remote): its section, place, whether it files behind, and the paid test
 * (placement.ts icePaidAt: install + rez within rezMoney's keep by the Runner's next turn) against the same test without
 * the rez (an empty root is not run for points, so its rez is not due then). One JSON line a decision ("dec") and one a
 * game ("game", with the cell tally). Measurement only: play is unchanged.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/empty-remote-paid.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { CellTrack } from './cells';
import { createAgent } from '../../src/ai';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { icePaidAt } from '../../src/ai/corp/placement';
import { corpCreditsOnRunnerTurn, rezMoney } from '../../src/ai/corp/rezMoney';
import { scoringRemote } from '../../src/ai/corp/lines';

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

const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0 && getLegalActions(s, 'corp').some(a => a.type === 'GAIN_CREDIT');
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean };
const title = (s: GameState, a: GameAction) => {
  const i = a as Install;
  const c = i.cardInstanceId ? s.corp.hq.find(k => k.instanceId === i.cardInstanceId) : undefined;
  return a.type + (c ? ' ' + cardDef(c).type_code : '') + (i.targetServerId ? ' ->' + i.targetServerId : i.asNewRemote ? ' ->new' : '');
};

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const track = new CellTrack();
  const t0 = Date.now();
  let twoIce: number | null = null;
  let firstRemoteAgenda: { turn: number; ice: number } | null = null;
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    if (twoIce === null && Object.values(s.corp.servers).some(v => v.isRemote && v.ice.length >= 2)) twoIce = s.turnNumber;
    if (isMain(s) && s.corp.hq.some(c => cardDef(c).type_code === 'ice')) {
      const view = corpDecisionView(structuredClone(s));
      const rows = inDecision(view, 'corp', () => {
        const keep = rezMoney(view).keep;
        const order = corpCandidates(view, getLegalActions(view, 'corp'), { held: null, freeExhausted: false });
        return order.flatMap((c, place) => {
          const a = c.action as Install;
          if (a.type !== 'INSTALL_CARD') return [];
          const card = view.corp.hq.find(k => k.instanceId === a.cardInstanceId);
          if (!card || cardDef(card).type_code !== 'ice') return [];
          const server = a.targetServerId ? view.corp.servers[a.targetServerId] : null;
          if (server && (!server.isRemote || server.root.length)) return [];
          const install = server ? server.ice.length : 0;
          const rez = icePaidAt(view, card, install, keep);
          const noRez = corpCreditsOnRunnerTurn(view, install) >= keep;
          return [{ to: a.targetServerId ?? 'new', ice: install, section: c.section, behind: c.behind, place, paid: rez, paidNoRez: noRez, keep, cost: cardDef(card).cost ?? 0 }];
        });
      });
      const remoteIce = Math.max(0, ...Object.values(s.corp.servers).filter(v => v.isRemote).map(v => v.ice.length));
      if (!gr.step()) break;
      const pick = gr.last!;
      if (rows.length)
        console.log(JSON.stringify({ kind: 'dec', seed, corp: corpName, turn: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, hqAgendas: s.corp.hq.filter(isAgenda).length, remoteIce, scoring: scoringRemote(s)?.id ?? null, pick: title(s, pick), rows }));
      track.step(s, gr.state, pick);
      continue;
    }
    const before = new Set(Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(isAgenda).map(c => c.instanceId));
    if (!gr.step()) break;
    track.step(s, gr.state, gr.last);
    if (!firstRemoteAgenda && s.activePlayer === 'corp') {
      const v = Object.values(gr.state.corp.servers).find(x => x.isRemote && x.root.some(c => isAgenda(c) && !before.has(c.instanceId)));
      if (v) firstRemoteAgenda = { turn: s.turnNumber, ice: v.ice.length };
    }
  }
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, twoIce, firstRemoteAgenda, ...track.summary(), secs: Math.round((Date.now() - t0) / 1000) }));
}
