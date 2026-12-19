/* R-397 count (count-only branch ai-rd-r397-count, never merges): does the damage clock miss two burst cards in one Corp turn?
   The g3 deals of the shipped pool (corp-losses' pairings and seeds: SEED_BASE 1000, stride 10, games 0-2), normal AIs.
   At each hand-over Runner -> Corp: the clock's read on the Runner's last board (evaluate.ts board clock:
   flatlineOdds(s, lifeGrip(s), true), Runner and Corp frames, with its parts), then the truth on the Corp's turn-start
   board (after the mandatory draw): HQ's own-turn damage cards (threatDamage on the Corp's turn > 0), their costs, which are legal to play
   now, which the Runner surely knew; then what the Corp did that turn (burst cards played, damage taken, flatline).
   ai-script: SHARD=<k>/<n> takes deals d with d % n == k; rows to OUT_DIR/rows.jsonl. Local: <seed> <out.jsonl>. */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GameAction, type GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { certainHandCards } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { valueLoops } from '../../src/ai/valueModel';
import { ALL_DECKS } from '../nsg-sample-decks';
import { inDecision } from '../../tests/helpers/pricing';
import { certainHit, clockCount, damageThreat, flatlineOdds, handThreatOdds, handThreats, lifeGrip, threatDamage } from '../../src/ai/effectValues';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const safe = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
const deals: { seed: number; c: (typeof ALL_DECKS)[number]; r: (typeof ALL_DECKS)[number] }[] = [];
{ let p = 0; for (const c of corpDecks) for (const r of runnerDecks) { p++; for (let g = 0; g < 3; g++) deals.push({ seed: 1000 + (p - 1) * 10 + g + 1, c, r }); } }

function clock(s: GameState, side: 'runner' | 'corp') {
  return safe(() => { const t = structuredClone(s); return inDecision(t, side, () => {
    const g = lifeGrip(t);
    clockCount.today = false;
    const next = flatlineOdds(t, g, true);
    const two = handThreats(t, true).two;
    clockCount.today = true;
    return { life: g, odds: r4(flatlineOdds(t, g, true)), next: r4(next), two: r4(two), burst: damageThreat(t, true).burst, presence: r4(handThreatOdds(t, true) * P(K.flatlineLands)), certain: certainHit(t, t.runner.credits) };
  }); });
}

function play(d: (typeof deals)[number], out: string) {
  clockCount.today = true; // the AI plays beta's read (the same games as the first count); the observer reads both
  valueLoops.clear();
  for (const clear of Object.values(aiCacheClears)) clear();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.c, d.r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const meta = { seed: d.seed, corp: d.c.name, runner: d.r.name };
  let lastRunner: GameState | null = null;
  let row: Record<string, unknown> | null = null;
  let pendStart = false;
  const finish = (s: GameState) => {
    if (!row) return;
    row.gripAfter = s.runner.grip.length;
    row.flatlined = s.winner === 'corp' && /flatlined/.test(s.winReason ?? '');
    appendFileSync(out, JSON.stringify({ ...meta, ...row }) + '\n');
    row = null;
  };
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    const b = gr.state;
    if (b.activePlayer === 'runner') lastRunner = b;
    // The Corp's turn-start board: its clicks full, no prompt, after the mandatory draw (the hand-over just happened)
    if (pendStart && b.activePlayer === 'corp' && !activePrompt(b) && b.corp.clicks === b.corp.maxClicks && !b.activeRun) {
      pendStart = false;
      const known = new Set(certainHandCards(b, 'corp').map(c => c.instanceId));
      const legal = new Set(getLegalActions(b, 'corp').filter(a => a.type === 'PLAY_OPERATION_OR_EVENT').map(a => (a as { cardInstanceId: string }).cardInstanceId));
      const burst = b.corp.hq.map(c => ({ c, dmg: threatDamage(b, c.cardCode, true) })).filter(x => x.dmg > 0)
        .map(x => ({ code: x.c.cardCode, title: cardDef(x.c).title, type: cardDef(x.c).type_code, dmg: x.dmg, cost: cardDef(x.c).cost ?? 0, legal: legal.has(x.c.instanceId), known: known.has(x.c.instanceId) }));
      (row as Record<string, unknown>).ct = { credits: b.corp.credits, clicks: b.corp.clicks, hq: b.corp.hq.length, grip: b.runner.grip.length, tags: b.runner.tags, burst };
    }
    if (!gr.step()) break;
    const s = gr.state;
    const a = gr.last as GameAction | null;
    if (row && b.activePlayer === 'corp' && a?.type === 'PLAY_OPERATION_OR_EVENT') {
      const id = (a as { cardInstanceId: string }).cardInstanceId;
      const card = b.corp.hq.find(c => c.instanceId === id);
      if (card && threatDamage(b, card.cardCode, true) > 0) ((row.played as string[]) ??= []).push(card.cardCode);
    }
    // Hand-over Runner -> Corp: close the last Corp turn's row, open a new one from the Runner's last board
    if (b.activePlayer === 'runner' && s.activePlayer === 'corp' && !s.winner) {
      finish(b);
      const src = lastRunner ?? b;
      row = { turn: s.turnNumber, grip: src.runner.grip.length, credits: src.runner.credits, clockR: clock(src, 'runner'), clockC: clock(src, 'corp') };
      pendStart = true;
    }
    if (row && b.activePlayer === 'corp' && s.activePlayer === 'runner') finish(s);
  }
  if (row) finish(gr.state);
  appendFileSync(out, JSON.stringify({ ...meta, kind: 'game', winner: gr.state.winner, reason: gr.state.winReason, turns: gr.state.turnNumber }) + '\n');
}

const args = process.argv.slice(2).filter(x => x !== '--');
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const out = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  deals.forEach((d, j) => { if (j % shards === shard) play(d, out); });
} else {
  for (const seed of args[0].split(',').map(Number)) play(deals.find(d => d.seed === seed)!, args[1]);
}
