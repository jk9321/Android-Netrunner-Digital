/**
 * Lead 8 count (measurement only, never merges): is the Corp's install-v-hold pick decided by reply-sample noise? At each
 * root Corp look-ahead decision (the last corp onCandidates of a chooseAction call), the pickable lines' reply sample
 * values: the top two lines' margin against the standard error of their means, and whether dropping one sample of either
 * line flips their order. Rows marked `agenda` when the pickable lines hold both an agenda install and a line that is not
 * one. Each row also lists every replied line (`all`: agenda install, pickable, bonus, sample values), so a cut line (one
 * sample, not pickable) can be set against the kept ones. One JSON line a decision ("d"), a game ("game").
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/reply-noise-count.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => DECKS.find(x => x.name === name)!;
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);

type Line = { values: number[]; bonus: number; pickable: boolean };
const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
const variance = (v: number[]) => (v.length < 2 ? NaN : v.reduce((a, x) => a + (x - mean(v)) ** 2, 0) / (v.length - 1));

function agendaInstall(state: GameState, a: GameAction): boolean {
  if (a.type !== 'INSTALL_CARD' || !('cardInstanceId' in a)) return false;
  const card = findCardAnywhere(state, (a as { cardInstanceId: string }).cardInstanceId);
  return !!card && cardDef(card).type_code === 'agenda';
}

function row(state: GameState, actions: GameAction[], lines: Line[]) {
  const live = lines.map((l, i) => ({ ...l, i, value: l.values.length ? mean(l.values) + l.bonus : -Infinity })).filter(l => l.pickable && l.values.length);
  if (live.length < 2) return null;
  live.sort((a, b) => b.value - a.value);
  const [p, q] = live;
  const margin = p.value - q.value;
  const se = Math.sqrt((variance(p.values) || 0) / p.values.length + (variance(q.values) || 0) / q.values.length);
  // One sample out of either line: does the order of the two flip?
  const drop = (l: typeof p, k: number) => mean(l.values.filter((_, j) => j !== k)) + l.bonus;
  let flips = 0;
  if (p.values.length > 1) for (let k = 0; k < p.values.length; k++) if (drop(p, k) < q.value) flips++;
  if (q.values.length > 1) for (let k = 0; k < q.values.length; k++) if (p.value < drop(q, k)) flips++;
  const kinds = live.map(l => agendaInstall(state, actions[l.i]));
  const agenda = kinds.some(k => k) && kinds.some(k => !k);
  // Every replied line: agenda install or not, pickable (topBudget kept it), its samples (rounded), its bonus
  const all = lines.map((l, i) => ({ a: agendaInstall(state, actions[i]) ? 1 : 0, p: l.pickable ? 1 : 0, b: Math.round(l.bonus * 100) / 100, v: l.values.map(x => Math.round(x * 100) / 100) })).filter(l => l.v.length);
  return {
    all,
    turn: state.turnNumber, clicks: state.corp.clicks, lines: live.length, n: [p.values.length, q.values.length],
    margin: Math.round(margin * 1000) / 1000, se: Math.round(se * 1000) / 1000, flips,
    pickAgenda: kinds[0], secondAgenda: kinds[1], agenda,
    sd: [Math.round(Math.sqrt(variance(p.values) || 0) * 100) / 100, Math.round(Math.sqrt(variance(q.values) || 0) * 100) / 100],
  };
}

for (const [seed, corpName, runnerName] of deals) {
  const corp = createAgent('corp', 'normal');
  const choose = corp.chooseAction.bind(corp);
  let rows = 0;
  corp.chooseAction = (state: GameState) => {
      let last: { actions: GameAction[]; lines: Line[] } | null = null;
      const pick = withDiagnostics(d => {
        d.onCandidates = (side, _values, actions, lines) => {
          if (side === 'corp' && lines) last = { actions, lines };
        };
        return choose(state);
      });
      if (last) {
        const r = row(state, (last as { actions: GameAction[] }).actions, (last as { lines: Line[] }).lines);
        if (r) {
          console.log(JSON.stringify({ kind: 'd', seed, ...r }));
          rows++;
        }
      }
      return pick;
  };
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  for (let k = 0; k < 20000 && !gr.state.winner; k++) if (!gr.step()) break;
  console.log(JSON.stringify({ kind: 'game', seed, winner: gr.state.winner, rows }));
}
