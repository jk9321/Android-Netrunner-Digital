/**
 * Measurement only: the AU Co. engine plan as built into SimpleCorpAI (simpleCorp.ts engineDamageDeck, enginePlay) against
 * today's Corp on the same build (SIMPLE.enginePlay off), both arms of a deal in one line of JSON, on the frozen script's
 * three lists and Runners (scripts/au-co-plan/play.ts, frozen, in the project files) with the same per-game counts.
 *   SHARD=0/4 ARGS="n=1080 base=300000 arms=built,own" bun scripts/au-co-plan/built.ts
 * lists= picks other Corp lists by id (comma-separated, dealt in turn); a Startup list (su-*) meets the Startup Runners.
 */
import { CardInstance, GameState, ServerState, cardDef, createInitialGameState, getCardScript } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { STARTUP_POOL_DECKS } from '../../src/data/testDecks/startupPool';
import { NSG_SAMPLE_DECKS } from '../../src/data/testDecks/nsgSamples';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { isTrap } from '../../src/ai/serverOdds';
import { SIMPLE, SimpleCorpAI, engineDamageDeck } from '../../src/ai/simpleCorp';
import { AU_CO_LISTS } from './deck';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const type = (c: CardInstance) => cardDef(c).type_code;
const title = (c: CardInstance) => cardDef(c).title;
const agenda = (c: CardInstance) => type(c) === 'agenda';
const triggersOf = (c: CardInstance) => getCardScript(c.cardCode)?.triggers;
const engine = (c: CardInstance) => type(c) === 'asset' && !isTrap(c.cardCode) && (!!triggersOf(c)?.discard_phase_ends || !!triggersOf(c)?.turn_begins);
const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);
const parked = (s: GameState) => s.corp.archives.faceDown.filter(agenda);
const homes = (s: GameState) => remotes(s).filter(v => v.root.some(engine));

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '40'), BASE = +arg('base', '90000'), FROM = +arg('from', '0');
const ARMS = arg('arms', 'built,own').split(',');
const HELD = /KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI/i;
const ALL = [...STANDARD_POOL_DECKS, ...AU_CO_LISTS, ...STARTUP_POOL_DECKS, ...NSG_SAMPLE_DECKS, ...IDENTITY_TEST_DECKS];
const corps = arg('lists', 'std-ca-phe-trung,au-95510,au-99000').split(',').map(id => {
  const d = ALL.find(x => x.id === id && x.side === 'corp');
  if (!d) throw new Error(`no Corp list ${id}`);
  return d;
});
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !HELD.test(d.name));
const startupRunners = STARTUP_POOL_DECKS.filter(d => d.side === 'runner');

function play(seed: number, corpDeck: Any, runnerDeck: Any, arm: string) {
  SIMPLE.enginePlay = arm === 'built';
  const corp = new SimpleCorpAI();
  const s0 = createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } } as Any, { corp, runner: createAgent('runner', 'normal') });
  const seen = new Map<string, Any>();
  const o = { t5: null as Any, ends: [0, 0], turns: 0, poor: 0, guard: [0, 0], runnerTurns: 0, ms: 0 };
  // Corp think time: every top-level agent call timed
  let depth = 0;
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(corp))) {
    const f = (corp as Any)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (corp as Any)[key] = (...a: unknown[]) => {
      if (depth > 0) return f.apply(corp, a);
      const t = performance.now();
      depth++;
      try { return f.apply(corp, a); } finally { depth--; o.ms += performance.now() - t; }
    };
  }
  let last = '';
  for (let i = 0; i < 20000 && !gr.state.winner; i++) {
    const s = gr.state;
    const key = `${s.turnNumber}${s.activePlayer}`;
    for (const v of remotes(s)) for (const c of v.root) if (engine(c)) { const e = seen.get(c.instanceId) ?? { t: title(c), at: s.turnNumber, ice: 0 }; e.ice = Math.max(e.ice, v.ice.length); seen.set(c.instanceId, e); }
    if (key !== last) {
      last = key;
      if (s.activePlayer === 'corp') {
        o.turns++;
        if (s.corp.credits < 3) o.poor++;
      } else {
        o.runnerTurns++;
        for (const v of homes(s)) o.ends[v.ice.length ? 0 : 1] += v.root.filter(engine).length;
        if (parked(s).length) { o.guard[1]++; if (s.corp.servers.archives.ice.length) o.guard[0]++; }
        if (o.turns === 4) o.t5 = [homes(s).length, homes(s).filter(v => v.ice.length).length];
      }
    }
    if (!gr.step()) break;
  }
  const e = gr.state;
  const L = e.log.map(l => l.message);
  const on = new Set(remotes(e).flatMap(v => v.root).map(c => c.instanceId));
  const inHeap = new Set([...e.corp.archives.faceUp, ...e.corp.archives.faceDown].map(c => c.instanceId));
  const cards = [...seen].map(([id, c]) => [c.t, c.at, c.ice, on.has(id) ? 'up' : inHeap.has(id) ? 'archives' : 'gone']);
  return {
    win: e.winner === 'corp', why: e.winReason, turns: o.turns, runnerTurns: o.runnerTurns, corp: e.corp.score, runner: e.runner.score, t5: o.t5, ends: o.ends, poor: o.poor, guard: o.guard, cards,
    trait: engineDamageDeck(e), corpSecs: o.ms / 1000,
    runnerTrashed: L.filter(m => /^(?:Runner|The Runner).*trash(?:ed|es)/i.test(m)).length,
  };
}

for (let i = FROM; i < FROM + N; i++) {
  if (i % n !== k) continue;
  const c = corps[i % corps.length], pool = c.id.startsWith('su-') ? startupRunners : runners;
  const r = pool[Math.floor(i / corps.length) % pool.length];
  const out: Any = { seed: BASE + i, deck: c.id, r: r.id };
  for (const a of ARMS) out[a] = play(BASE + i, c, r, a);
  console.log(JSON.stringify(out));
}
