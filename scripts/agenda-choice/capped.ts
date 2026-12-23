/**
 * How often the Corp's look-ahead runs out of work before every option has a reply sample (measurement only, no src
 * change; netrunner-ai/judge-check/unscored.md). The cap (turnPlanner.ts PLANNER.workCap.corp) stops the decision: an
 * option it stopped in its first sample scores -Infinity, the options after it are not played out at all. Plays normal
 * games and, on every such decision, asks a fresh Corp again: at the same cap (does it repeat), with one sample an
 * option and no cap (the cost of finishing the first pass), and as in play with no cap.
 *
 *   ARGS='games=96' SHARD=0/4 bun scripts/agenda-choice/capped.ts      one JSON line a game and one an unscored decision
 */
import { type GameAction, type GameState, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { GameRunner } from '../../src/ai/playout';
import { REPLY } from '../../src/ai/runnerReply';
import { PLANNER } from '../../src/ai/turnPlanner';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const arg = (k: string, d: number) => Number((process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\d+)`))?.[1] ?? d);
const GAMES = arg('games', 96), BASE = arg('base', 12310000);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
/** Held-back decks (tracker F324) are left out: they are never traced and drive no fix. */
const HELD_BACK = ['A Perfect Flag', 'nobody has to drown', 'Twink by the Pool', 'KhusYUM', 'Up in Arms', 'goodstuff MuslihaT', 'BLUE TSUNAMI'];
const open = (side: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === side && !HELD_BACK.some(h => d.name.startsWith(h)));
const CORPS = open('corp'), RUNNERS = open('runner');

interface Look { values: number[]; actions: GameAction[]; work: number; capped: boolean; ms: number }
let look: Look | null = null;
const sink = installDiagnostics();
sink.onCandidates = (side, values, actions) => {
  if (side === 'corp' && !sink.replying) look = { values: [...values], actions: [...actions], work: 0, capped: false, ms: 0 };
};
sink.onWork = (work, capped, side, ms) => {
  if (side === 'corp' && !sink.replying && look) Object.assign(look, { work: Math.round(work), capped, ms: Math.round(ms) });
};
type Hits = { hitLog: unknown };
/** A fresh Corp's look at the board with this work cap and these extra samples. */
function ask(state: GameState, hits: unknown, cap: number, extra: number | null) {
  const old = [REPLY.top, PLANNER.workCap.corp] as const;
  if (extra !== null) REPLY.top = { k: 99, extra };
  PLANNER.workCap.corp = cap;
  const corp = new SimpleCorpAI();
  (corp as unknown as Hits).hitLog = structuredClone(hits);
  look = null;
  try {
    const t = performance.now(), pick = corp.chooseAction(state), l = look as Look | null;
    return { pick, ms: Math.round(performance.now() - t), work: l?.work, capped: l?.capped, values: l?.values.map(v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null)) };
  } finally {
    [REPLY.top, PLANNER.workCap.corp] = old;
  }
}
const name = (s: GameState, a: GameAction) => {
  const x = a as { cardInstanceId?: string; asNewRemote?: boolean; targetServerId?: string };
  const c = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(y => y.instanceId === x.cardInstanceId);
  return [a.type, c && cardDef(c).title, x.asNewRemote ? 'new' : x.targetServerId].filter(Boolean).join(' ');
};

for (let q = 0; q < GAMES; q++) {
  if (q % shards !== shard) continue;
  const c = CORPS[q % CORPS.length], r = RUNNERS[(q * 7 + Math.floor(q / CORPS.length)) % RUNNERS.length];
  const corp = new SimpleCorpAI();
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(BASE + q, c as never, r as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  let looks = 0, capped = 0, unscored = 0;
  const works: number[] = [];
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    look = null;
    const s = g.state, hits = structuredClone((corp as unknown as Hits).hitLog);
    if (!g.step()) break;
    const l = look as Look | null;
    if (!l || g.last?.player !== 'corp') continue;
    looks++;
    works.push(l.work);
    if (!l.capped) continue;
    capped++;
    if (l.values.length === l.actions.length && l.values.every(Number.isFinite)) continue;
    unscored++;
    const cap = PLANNER.workCap.corp;
    const again = ask(s, hits, cap, null), first = ask(s, hits, 1e12, 0), full = ask(s, hits, 1e12, null);
    console.log(JSON.stringify({
      kind: 'unscored', seed: BASE + q, corp: c.name, runner: r.name, at: i, turn: s.turnNumber, clicks: s.corp.clicks, options: l.actions.map(a => name(s, a)), played: name(s, g.last),
      values: l.actions.map((_, j) => (j >= l.values.length ? 'not played out' : Number.isFinite(l.values[j]) ? Math.round(l.values[j] * 10) / 10 : 'no sample')), work: l.work, ms: l.ms,
      again: { ...again, pick: name(s, again.pick) }, first: { ...first, pick: name(s, first.pick) }, full: { ...full, pick: name(s, full.pick) },
    }));
  }
  console.log(JSON.stringify({ kind: 'game', seed: BASE + q, corp: c.name, runner: r.name, looks, capped, unscored, over: works.filter(w => w > 60000).length }));
}
