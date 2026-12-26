/**
 * Measurement only: the ice counter rule as built into SimpleCorpAI (corp/iceFinish.ts, the final pick's credit becomes
 * the advance that takes an ice one counter short to its printed bonus) against today's Corp on the same build (the rule
 * held off), both arms of a deal in one line of JSON. A Startup list (su-*) meets the Startup Runners, the rest the
 * Standard Runners; held-back Runners are left out.
 *   SHARD=0/4 ARGS="n=1080 base=341000 arms=built,own lists=a,b,c" bun scripts/ice-finish/test.ts
 */
import { CardInstance, GameState, createInitialGameState, rezCostOf } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { STARTUP_HELD_BACK, STARTUP_POOL_DECKS } from '../../src/data/testDecks/startupPool';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { CARDS } from '../../src/ai/cards';
import { counterThreshold } from '../../src/ai/iceValues';
import { createHash } from 'node:crypto';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const iceOf = (s: GameState, id: string): CardInstance | undefined => Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === id);

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '8'), BASE = +arg('base', '332000');
const ARMS = arg('arms', 'built,own').split(',');
const SKIP = new Set(arg('skip', '').split(',').filter(Boolean).map(Number));
const ALL = [...STANDARD_POOL_DECKS, ...STARTUP_POOL_DECKS, ...IDENTITY_TEST_DECKS];
const corps = arg('lists', '').split(',').map(id => {
  const d = ALL.find(x => x.id === id && x.side === 'corp');
  if (!d) throw new Error(`no Corp list ${id}`);
  return d;
});
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !STANDARD_HELD_BACK.includes(d.id));
const startupRunners = STARTUP_POOL_DECKS.filter(d => d.side === 'runner' && !STARTUP_HELD_BACK.includes(d.id));

function play(seed: number, corpDeck: Any, runnerDeck: Any, arm: string) {
  const corp = new SimpleCorpAI();
  // fired: the rule's swaps; bonus: 1 if an ice with a printed counter bonus ever held its threshold; missed: on the Runner's
  // turn after a swap, an unrezzed ice approached and passed unrezzed whose rez the credit would have paid (cost above the
  // credits, within 2)
  const fire = { fired: 0, bonus: 0, missed: 0 };
  let watch = false;
  const own = (corp as Any).finish?.bind(corp);
  if (own) (corp as Any).finish = (s: GameState, v: GameState, pick: Any) => {
    const out = arm === 'own' ? pick : own(s, v, pick);
    if (out !== pick && out.type === 'ADVANCE_CARD') { fire.fired++; watch = true; }
    return out;
  };
  const s0 = createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } } as Any, { corp, runner: createAgent('runner', 'normal') });
  // first: Anoetic Void-type installs as the turn's first click (the rule's play, or today's Corp making the same one)
  const o = { turns: 0, runnerTurns: 0, poor: 0, steals: [0, 0], ms: 0 };
  const digest = createHash('sha1');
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
    if (key !== last && !s.turnStep) {
      last = key;
      if (s.activePlayer === 'corp') {
        watch = false;
        o.turns++;
        if (s.corp.credits < 3) o.poor++;
      } else {
        o.runnerTurns++;
      }
    }
    const server = s.activeRun ? s.corp.servers[s.activeRun.server] : undefined;
    if (!gr.step()) break;
    if (server && gr.state.runner.scoreArea.length > s.runner.scoreArea.length) o.steals[server.isRemote ? 0 : 1]++;
    const act = (gr as Any).last as Any;
    digest.update(JSON.stringify(act));
    if (!fire.bonus && Object.values(gr.state.corp.servers).some(v => v.ice.some(c => CARDS[c.cardCode]?.counterBonus && c.advancementCounters >= counterThreshold(c)))) fire.bonus = 1;
    const run = s.activeRun;
    if (watch && s.activePlayer === 'runner' && run?.phase === 'approach_ice') {
      const c = s.corp.servers[run.server]?.ice[run.icePosition];
      const next = gr.state.activeRun;
      const after = c && iceOf(gr.state, c.instanceId);
      if (c && !c.isRezzed && after && !after.isRezzed && (!next || next.icePosition !== run.icePosition || next.phase !== 'approach_ice')) {
        const cost = rezCostOf(s, c);
        if (cost > s.corp.credits && cost <= s.corp.credits + 2) fire.missed++;
      }
    }
  }
  const e = gr.state;
  return { win: e.winner === 'corp', why: e.winReason, corp: e.corp.score, runner: e.runner.score, ...o, ...fire, corpSecs: o.ms / 1000, moves: digest.digest('hex').slice(0, 12) };
}

for (let i = 0; i < N; i++) {
  if (i % n !== k || SKIP.has(BASE + i)) continue;
  const c = corps[i % corps.length], pool = c.id.startsWith('su-') ? startupRunners : runners;
  const r = pool[Math.floor(i / corps.length) % pool.length];
  const out: Any = { seed: BASE + i, deck: c.id, r: r.id };
  for (const a of ARMS) out[a] = play(BASE + i, c, r, a);
  console.log(JSON.stringify(out));
}
