/**
 * Does the Corp build its scoring remote on the turns it holds agendas? The g3 deals, Normal v Normal, whole games. At
 * the first main-phase decision of each Corp turn: the agendas in HQ, the scoring remote (board.ts scoringRemote) with
 * its ice, rezzed ice and the Runner's break-in as if all of it were rezzed (sum of iceCreditNeed), the Runner's and the
 * Corp's credits, the ice in HQ that could go on that remote (install cost + rez cost against the Corp's credits), and
 * where the gameplan order puts each such install (section, place, behind, icePaidAt). At the end of the turn: ice
 * installed by server kind, agendas installed in remotes, scored, credits left. On the Runner turn after: steals by
 * zone. One JSON line a Corp turn ("turn"), one a game ("game"). Measurement only: play is unchanged.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/hold-ice.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { icePaidAt } from '../../src/ai/corp/placement';
import { rezMoney } from '../../src/ai/corp/rezMoney';
import { scoringRemote } from '../../src/ai/board';
import { asRezzed, iceCreditNeed } from '../../src/ai/runs';
import { stealOdds } from '../../src/ai/effectValues';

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
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0 && getLegalActions(s, 'corp').some(a => a.type === 'GAIN_CREDIT');
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean };
const BLOCKED = 99;
const breakIn = (s: GameState, ice: CardInstance[]) => Math.min(BLOCKED, ice.reduce((t, c) => t + Math.min(BLOCKED, iceCreditNeed(s, asRezzed(s, c))), 0));
const iceBy = (s: GameState) => {
  const out: Record<string, number> = {};
  for (const v of Object.values(s.corp.servers)) out[v.id] = v.ice.length;
  return out;
};
const kind = (id: string) => (id.startsWith('remote') ? 'remote' : id);
const stolen = (s: GameState) => s.runner.scoreArea.length;

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  let open: Record<string, unknown> | null = null;
  let startIce: Record<string, number> = {};
  let startRemoteAgendas = new Set<string>();
  let startScore = 0;
  let runnerStart: { at: number; hq: number; remote: number; rd: number } | null = null;
  const turns: Record<string, unknown>[] = [];
  const flush = (s: GameState) => {
    if (!open) return;
    const ice = iceBy(s);
    const added: Record<string, number> = {};
    for (const [id, n] of Object.entries(ice)) {
      const d = n - (startIce[id] ?? 0);
      if (d > 0) added[kind(id)] = (added[kind(id)] ?? 0) + d;
    }
    const sr = open.scoring as string | null;
    const remoteAgendas = Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(c => typeOf(c) === 'agenda' && !startRemoteAgendas.has(c.instanceId));
    open.end = { credits: s.corp.credits, added, onScoring: sr ? (ice[sr] ?? 0) - (startIce[sr] ?? 0) : 0, agendaInstalls: remoteAgendas.length, scored: s.corp.scoreArea.length - startScore };
    turns.push(open);
    open = null;
  };
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    if (s.activePlayer === 'runner' && open) {
      flush(s);
      const hqA = s.corp.hq.filter(c => typeOf(c) === 'agenda').length;
      runnerStart = { at: stolen(s), hq: hqA, remote: 0, rd: 0 };
    }
    if (s.activePlayer === 'corp' && runnerStart && turns.length) {
      (turns[turns.length - 1] as Record<string, unknown>).stolenNext = stolen(s) - runnerStart.at;
      runnerStart = null;
    }
    if (isMain(s) && !open) {
      const sr = scoringRemote(s);
      const view = corpDecisionView(structuredClone(s));
      const rows = inDecision(view, 'corp', () => {
        const keep = rezMoney(view).keep;
        const order = corpCandidates(view, getLegalActions(view, 'corp'), { held: null, freeExhausted: false });
        return order.flatMap((c, place) => {
          const a = c.action as Install;
          if (a.type !== 'INSTALL_CARD') return [];
          const card = view.corp.hq.find(k => k.instanceId === a.cardInstanceId);
          if (!card || typeOf(card) !== 'ice') return [];
          const to = a.targetServerId ?? 'new';
          if (to !== (sr?.id ?? 'new') && to !== 'new') return [];
          const at = a.targetServerId ? view.corp.servers[a.targetServerId].ice.length : 0;
          return [{ to, place, section: c.section, behind: c.behind, paid: icePaidAt(view, card, at, keep), cost: at + (cardDef(card).cost ?? 0), title: cardDef(card).title }];
        });
      });
      const iceHq = s.corp.hq.filter(c => typeOf(c) === 'ice');
      const at = sr ? sr.ice.length : 0;
      const affordable = iceHq.filter(c => s.corp.credits >= at + (cardDef(c).cost ?? 0)).length;
      open = {
        kind: 'turn', seed, corp: corpName, turn: s.turnNumber, credits: s.corp.credits, runnerCredits: s.runner.credits,
        hqAgendas: s.corp.hq.filter(c => typeOf(c) === 'agenda').length, hqIce: iceHq.length, affordable,
        scoring: sr?.id ?? null, srIce: sr?.ice.length ?? 0, srRez: sr?.ice.filter(c => c.isRezzed).length ?? 0,
        srBreakIn: sr ? breakIn(s, sr.ice) : 0, srSteal: sr ? inDecision(view, 'corp', () => stealOdds(view, sr.id)) : null,
        centralIce: { hq: s.corp.servers.hq.ice.length, rd: s.corp.servers.rd.ice.length },
        rows,
      };
      startIce = iceBy(s);
      startRemoteAgendas = new Set(Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(c => typeOf(c) === 'agenda').map(c => c.instanceId));
      startScore = s.corp.scoreArea.length;
    }
    if (!gr.step()) break;
  }
  const s = gr.state;
  if (open) flush(s);
  for (const t of turns) console.log(JSON.stringify(t));
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, secs: Math.round((Date.now() - t0) / 1000) }));
}
