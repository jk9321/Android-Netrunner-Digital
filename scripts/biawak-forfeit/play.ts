/**
 * F396: rezzes in a run paid by forfeiting an agenda (rezPayment.ts, simpleCorp.ts runRez). The four lists with Biawak
 * against the Standard pool's Runners, and with pool=N as many deals of the pool's Corps without it. Run on two commits
 * with the same ARGS and compared deal by deal. Measurement only.
 *   ARGS="n=600 base=730000 pool=12" SHARD=0/64 bun scripts/biawak-forfeit/play.ts
 */
import { GameState, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { STARTUP_POOL_DECKS } from '../../src/data/testDecks/startupPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const LISTS = ['std-no-docs-allowed', 'su-disintegration', 'su-zwift-deth', 'su-adelaide-zwicky'];
const held = LISTS.map(id => [...STANDARD_POOL_DECKS, ...STARTUP_POOL_DECKS].find(d => d.id === id)!);
if (held.some(d => !d)) throw new Error('a list is missing');
const poolCorps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && !('Biawak' in d.cards));
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const base = Number(arg('base', '730000'));
const n = Number(arg('n', '600'));
const title = (c: { cardCode: string }) => cardDef(c as never).title;
const scored = (s: GameState) => s.corp.scoreArea.map(c => c.instanceId);

for (let i = shard; i < n + Number(arg('pool', '0')); i += shards) {
  const k = i - n;
  const corp = k < 0 ? held[i % held.length] : poolCorps[k % poolCorps.length];
  // Every list meets every Runner: the Runner moves on once the four lists have met it
  const runner = runners[(k < 0 ? Math.floor(i / held.length) : k) % runners.length];
  const t0 = performance.now();
  const s0 = createInitialGameState(deckGameSetup(base + i, corp as never, runner as never));
  const game = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let hash = 2166136261;
  let steps = 0;
  const rezzes: Record<string, unknown>[] = [];
  let open: { rec: Record<string, unknown>; before: GameState } | undefined;
  for (; steps < 20000 && !game.state.winner; steps++) {
    const before = game.state;
    if (!game.step()) break;
    const last = game.last;
    for (const ch of JSON.stringify(last)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    if (last?.type === 'REZ_CARD' && before.activeRun) {
      const card = findCardAnywhere(before, last.cardInstanceId)!;
      const cost = rezCost(before, card);
      if (title(card) === 'Biawak' || cost > before.corp.credits) {
        const sv = before.corp.servers[before.activeRun.server];
        const rec = { step: steps, turn: before.turnNumber, card: title(card), cost, credits: before.corp.credits, short: cost > before.corp.credits, server: sv.id, root: sv.root.map(title), score: [before.corp.score, before.runner.score], area: before.corp.scoreArea.map(title), runner: { credits: before.runner.credits, clicks: before.runner.clicks, rig: before.runner.rig.programs.map(title) } };
        rezzes.push(rec);
        open = { rec, before };
      }
    }
    if (open && !game.state.pendingPrompts.some(p => p.side === 'corp')) {
      const now = new Set(scored(game.state));
      open.rec.gave = open.before.corp.scoreArea.filter(c => !now.has(c.instanceId)).map(title);
      open.rec.after = game.state.corp.credits;
      open = undefined;
    }
  }
  const s = game.state;
  console.log(JSON.stringify({ i, pool: k >= 0, corp: corp.id, runner: runner.id, w: s.winner, cp: s.corp.score, rp: s.runner.score, t: s.turnNumber, sec: +((performance.now() - t0) / 1000).toFixed(1), steps, hash: hash >>> 0, rezzes }));
}
