/**
 * Whole games, Standard pool: when the Runner AI picks a basic click (1 credit or 1 card) while one of its own cards gives
 * more of the same thing for one click, the arm plays that card instead. The AI decides everything else. One JSON line a
 * game: result, how it ended, swaps by card, and the Runner's hand-limit discards (last = no other copy in hand or
 * installed, the useful ones as far as a count can tell), and what it played, installed and used by card. Measurement only: no src change, no price touched.
 *   arm=base   the AI as it is (what it would have swapped is still counted)
 *   arm=money  credit clicks only: a click for 2+ net credits, no new tag, no clicks lost, no other installed card lost,
 *              Fermenter and Friend of a Friend left out (LEFT_OUT)
 *   arm=draw   draw clicks only: a click for 2+ net cards that fit (hand after it, less one card a click left, within the limit)
 *   arm=both
 *   seeds=N    new deals: the pairings of the deals file, seeds N, N+1, ...
 *   SHARD=0/256 ARGS="arm=both seeds=12500000" bun scripts/click-eff/better-click.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const arm = arg('arm', 'base');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(process.env.DEALS ?? arg('deals', 'scripts/simple-corp/std-deals.json'), 'utf8')) as [number, string, string][];
const from = Number(arg('from', '0')), n = Number(arg('n', String(deals.length)));
const seeds = Number(arg('seeds', '0'));
if (seeds) deals.forEach((d, i) => { d[0] = seeds + i; });
if (!['base', 'money', 'draw', 'both'].includes(arm)) throw new Error('no arm ' + arm);
const deck = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d as never;
};
const installed = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
/** What one action gives the Runner, its own prompts answered every way (at most 40 boards); null when it starts a run. */
function gives(s: GameState, a: GameAction, by: 'credits' | 'cards') {
  let best: { clicks: number; credits: number; cards: number; tags: number } | null = null;
  const own = 'cardInstanceId' in a ? a.cardInstanceId : null;
  const others = installed(s).filter(c => c.instanceId !== own).map(c => c.instanceId);
  let boards = 0;
  const go = (x: GameState, depth: number) => {
    if (boards++ > 40 || x.activeRun) return;
    const p = activePrompt(x);
    if (p) {
      if (p.side !== 'runner' || depth > 4) return;
      for (const b of getLegalActions(x, 'runner').slice(0, 12)) try { go(executeAction(x, b), depth + 1); } catch { /* an answer the engine refuses */ }
      return;
    }
    const now = new Set(installed(x).map(c => c.instanceId));
    if (others.some(id => !now.has(id))) return;
    const y = { clicks: s.runner.clicks - x.runner.clicks, credits: x.runner.credits - s.runner.credits, cards: x.runner.grip.length - s.runner.grip.length, tags: x.runner.tags - s.runner.tags };
    if (y.clicks === 1 && y.tags <= 0 && (!best || y[by] > best[by])) best = y;
  };
  try { go(executeAction(s, a), 0); } catch { return null; }
  return best as { clicks: number; credits: number; cards: number; tags: number } | null;
}
// Holding these can be right: Fermenter grows by waiting; Friend of a Friend is kept for a tag, or for 9 credits
const LEFT_OUT = new Set(['Fermenter', 'Friend of a Friend']);
const KINDS: Record<string, string> = { PLAY_OPERATION_OR_EVENT: 'play', INSTALL_CARD: 'install', USE_ABILITY: 'use' };
/** The better one-click card for a basic click, if any. */
function better(s: GameState, a: GameAction): { action: GameAction; card: string } | null {
  if (a.player !== 'runner' || s.activeRun || activePrompt(s) || s.activePlayer !== 'runner') return null;
  if (a.type !== 'GAIN_CREDIT' && a.type !== 'DRAW_CARD') return null;
  const by = a.type === 'GAIN_CREDIT' ? 'credits' : 'cards';
  let top: { action: GameAction; card: string; amount: number } | null = null;
  for (const l of getLegalActions(s, 'runner')) {
    if (l.type !== 'USE_ABILITY' && l.type !== 'PLAY_OPERATION_OR_EVENT') continue;
    const c = findCardAnywhere(s, l.cardInstanceId);
    if (!c || LEFT_OUT.has(cardDef(c).title)) continue;
    const g = gives(s, l, by);
    if (!g || g[by] < 2) continue;
    if (by === 'cards' && s.runner.grip.length + g.cards - (s.runner.clicks - 1) > s.runner.handSizeLimit) continue;
    if (!top || g[by] > top.amount) top = { action: l, card: cardDef(c).title, amount: g[by] };
  }
  return top;
}
for (const [seed, corp, runner] of deals.slice(from, from + n).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } as const };
  const ai = createAgent('runner', 'normal');
  const used: Record<string, number> = {};
  const disc = { all: 0, last: 0 };
  const swaps: Record<string, number> = {};
  const choose = ai.chooseAction.bind(ai);
  ai.chooseAction = (s: GameState) => {
    const a = choose(s);
    const b = better(s, a);
    if (!b) return a;
    swaps[`${a.type === 'GAIN_CREDIT' ? 'credit' : 'draw'}:${b.card}`] = (swaps[`${a.type === 'GAIN_CREDIT' ? 'credit' : 'draw'}:${b.card}`] ?? 0) + 1;
    return arm === 'both' || arm === (a.type === 'GAIN_CREDIT' ? 'money' : 'draw') ? b.action : a;
  };
  const game = new GameRunner(start as GameState, { corp: createAgent('corp', 'normal'), runner: ai });
  let steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    const prompt = activePrompt(before);
    if (!game.step()) break;
    const did = game.last;
    if (did?.player === 'runner' && KINDS[did.type] && 'cardInstanceId' in did) {
      const card = findCardAnywhere(before, did.cardInstanceId as string);
      if (card) used[`${KINDS[did.type]}:${cardDef(card).title}`] = (used[`${KINDS[did.type]}:${cardDef(card).title}`] ?? 0) + 1;
    }
    if (prompt?.kind !== 'discard' || prompt.side !== 'runner') continue;
    const kept = game.state.runner.grip.map(c => c.instanceId);
    const have = new Set([...game.state.runner.grip, ...installed(before)].map(c => cardDef(c).title));
    const gone = before.runner.grip.filter(c => !kept.includes(c.instanceId)).map(c => cardDef(c).title);
    disc.all += gone.length;
    disc.last += new Set(gone.filter(t => !have.has(t))).size;
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp, runner, arm, winner: s.winner ?? null, why: s.winReason ?? null, corpPts: s.corp.score, runnerPts: s.runner.score, turns: s.turnNumber, steps, disc, used, swaps }));
}
