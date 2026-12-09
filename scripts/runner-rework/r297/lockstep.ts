/**
 * R-297 bars (issue #98, Pinhole Threading's access pick reads the card its run was priced on): the full-Standard pool
 * (src/data/testDecks/standardPool.ts, every Corp deck against every Runner deck, one deal each, HOLDER_GAMES deals where
 * the Runner deck holds Pinhole Threading), played by this checkout's tree. Run on the base (beta plus this script) and on
 * the branch, the same deals:
 *   - each game's hash of its whole log and end shows whether play moved (bar: identical where no deck holds Pinhole);
 *   - `acts` (6 hex characters a step: the step's action) and `pin` (a character a step: p = the step answers Pinhole's
 *     access pick, g = Pinhole in the Runner's grip, 0 = neither) give the first step that differs between the trees and
 *     whether it stood on a Pinhole board;
 *   - `picks` lists each Pinhole access: the card picked, whether it was rezzed, and whether the Runner trashed it;
 *   - each side's decision time is summed.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/r297/lockstep.ts
 *   ARGS="PAIRS=0-3" npx vite-node scripts/runner-rework/r297/lockstep.ts     (a local start-up check)
 * One JSON line per game on stdout.
 */
import { createHash } from 'node:crypto';
import { type GameState, activePrompt, createInitialGameState, findCardAnywhere } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { createAgent } from '../../../src/ai';
import type { Agent } from '../../../src/ai/agent';
import { GameRunner } from '../../../src/ai/playout';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const PINHOLE = '33013';
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const holds = (r: (typeof runners)[number]) => ((r.cards as Record<string, number>)['Pinhole Threading'] ?? 0) > 0;
const HOLDER_GAMES = Number(process.env.HOLDER_GAMES ?? 2);
const pairs = corps.flatMap(c => runners.flatMap(r => Array.from({ length: holds(r) ? HOLDER_GAMES : 1 }, (_, g) => ({ c, r, g }))));
const [lo, hi] = (process.env.PAIRS ?? `0-${pairs.length}`).split('-').map(Number);

/** The side's agent with each decision's time summed into `ms`. */
function timed(agent: Agent, ms: { t: number }): Agent {
  return new Proxy(agent, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        const t0 = performance.now();
        try {
          return v.apply(target, args);
        } finally {
          ms.t += performance.now() - t0;
        }
      };
    },
  });
}

const isPick = (s: GameState) => {
  const p = activePrompt(s);
  return p?.kind === 'effect_cards' && p.source.cardCode === PINHOLE && p.source.step === 'access';
};
const where = (s: GameState) => (isPick(s) ? 'p' : s.runner.grip.some(c => c.cardCode === PINHOLE) ? 'g' : '0');
const short = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 6);

for (let i = lo; i < Math.min(hi, pairs.length); i++) {
  if (i % shards !== shard) continue;
  const { c, r, g } = pairs[i];
  const holder = holds(r);
  const time = { corp: { t: 0 }, runner: { t: 0 } };
  const t0 = Date.now();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(3000 + 1000 * g + corps.indexOf(c) * runners.length + runners.indexOf(r), c, r)), { corp: timed(createAgent('corp'), time.corp), runner: timed(createAgent('runner'), time.runner) });
  const picks: { turn: number; code: string; rezzed: boolean; trashed: boolean }[] = [];
  let open: { id: string } | undefined;
  let acts = '';
  let pin = '';
  let steps = 0;
  let error: string | undefined;
  try {
    for (; steps < 4000 && !gr.state.winner && gr.state.turnNumber <= 40; steps++) {
      const before = gr.state;
      if (!gr.step()) break;
      const after = gr.state;
      acts += short(gr.last);
      pin += where(before);
      const last = gr.last;
      if (isPick(before) && last?.type === 'RESOLVE_PROMPT' && last.choice.kind === 'effect_cards' && last.choice.cardInstanceIds[0]) {
        const card = findCardAnywhere(before, last.choice.cardInstanceIds[0]);
        if (card) {
          picks.push({ turn: before.turnNumber, code: card.cardCode, rezzed: card.isRezzed, trashed: false });
          open = { id: card.instanceId };
        }
      }
      if (open && !after.activeRun) {
        picks[picks.length - 1].trashed = [...after.corp.archives.faceUp, ...after.corp.archives.faceDown].some(x => x.instanceId === open!.id);
        open = undefined;
      }
    }
  } catch (e) {
    error = String(e).slice(0, 200);
  }
  const s = gr.state;
  const hash = createHash('sha256').update(JSON.stringify(s.log ?? [])).update(JSON.stringify([s.winner, s.corp.score, s.runner.score, s.turnNumber])).digest('hex').slice(0, 16);
  console.log(JSON.stringify({ i, g, corp: c.id, runner: r.id, holder, turn: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], steps, hash, corpMs: Math.round(time.corp.t), runnerMs: Math.round(time.runner.t), secs: Math.round((Date.now() - t0) / 1000), picks, acts, pin, ...(error ? { error } : {}) }));
}
