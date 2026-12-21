/**
 * R-416 denominators (count-only, never merges): the same Standard games as r416/count played plainly; per game the
 * Runner prompts asked by kind, source card and step, main picks by action type, and removal choices (and those with a
 * dead candidate) by source. Same agents and deals, so the rows line up with count.ts's moved rows.
 *   ai-script script=r416/denoms split=256
 * (count.ts header follows)
 * R-416 count (count-only, never merges): on the Standard deals, every Runner main-phase decision and prompt answer is
 * asked again by a fresh agent with the deck's average card read at the hand floor for one reader (R416.active:
 * classact = The Class Act's own value, click = clickWorth's repeatable draw, draw = every other read of the deck
 * average, all = every read) and twice with none (control: a second fresh agent, the noise floor); a row per decision whose pick moves. Also each Runner removal choice
 * (discard, bottom, trash from the grip): whether a dead unique copy (a unique card already installed, or a console
 * while one is installed) was kept while a live card was chosen to go.
 *   ai-script script=r416/count split=256 (SHARD k/n, OUT_DIR; PER = deals per Runner deck, default all)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activePrompt, cardDef, createInitialGameState } from '../../src/core';
import type { CardInstance, GameState } from '../../src/core';
import { actingSide } from '../../src/core/engine/priority';
import { hasKeyword } from '../../src/core/scripts/cardHelpers';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { aiCacheClears } from '../cache-clears';

const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const all = JSON.parse(readFileSync(new URL('../r399/std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
const PER = Number(process.env.PER ?? 1e9);
const byRunner = new Map<string, [number, string, string][]>();
for (const d of all) { const l = byRunner.get(d[2]) ?? []; if (l.length < PER) l.push(d); byRunner.set(d[2], l); }
const deals = [...byRunner.values()].flat();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const out = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const isConsole = (c: CardInstance) => hasKeyword(c, 'Console');
/** A card that does nothing more if installed now: a unique copy of an installed card, or a console while one is installed. */
function dead(s: GameState, c: CardInstance): string | null {
  const rig = rigOf(s);
  if (cardDef(c).uniqueness && rig.some(r => r.cardCode === c.cardCode)) return 'unique';
  if (isConsole(c) && rig.some(isConsole)) return 'console';
  return null;
}
function find(s: GameState, id: string): CardInstance | undefined {
  return [...s.runner.grip, ...s.runner.stack, ...s.runner.heap, ...rigOf(s)].find(c => c.instanceId === id);
}
deals.forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const c of Object.values(aiCacheClears)) c();
  const cur = { seed: d[0], corp: d[1], runner: d[2] };
  const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  let n = 0;
  const asks: Record<string, number> = {}, mainPicks: Record<string, number> = {}, removals: Record<string, number> = {}, deadCands: Record<string, number> = {};
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    const side = actingSide(s);
    const p = activePrompt(s) as any;
    const window = s.priority;
    const chooses = side === 'runner' && (s.pendingPrompts.length > 0 || !window || window.holder === s.activePlayer);
    const kind = !chooses ? '' : p ? (p.side === 'runner' ? `prompt:${p.kind}` : '') : s.activeRun ? 'run' : 'main';
    const key = p ? `${kind}|${p.source?.cardCode ?? ''}|${p.source?.step ?? ''}` : kind;
    if (kind && kind !== 'run') asks[key] = (asks[key] ?? 0) + 1;
    const isRemoval = chooses && p && p.side === 'runner' && (p.kind === 'discard' || p.kind === 'effect_cards');
    if (!gr.step()) break;
    if (kind === 'main') { const a = gr.last as any; const t = a?.type ?? 'none'; mainPicks[t] = (mainPicks[t] ?? 0) + 1; }
    if (isRemoval) {
      const a = gr.last as any;
      const chosen: string[] = a?.choice?.cardInstanceIds ?? [];
      const after = gr.state;
      const gone = chosen.filter(id => !after.runner.grip.some(c => c.instanceId === id) && !rigOf(after).some(c => c.instanceId === id));
      if (gone.length) {
        removals[key] = (removals[key] ?? 0) + 1;
        const candIds: string[] = p.kind === 'discard' ? s.runner.grip.map(c => c.instanceId) : p.candidateIds;
        if (candIds.map(id => find(s, id)).some(c => c && dead(s, c))) deadCands[key] = (deadCands[key] ?? 0) + 1;
      }
    }
  }
  const s = gr.state;
  appendFileSync(out, JSON.stringify({ kind: 'game', ...cur, winner: s.winner ?? null, turns: s.turnNumber, asks, mainPicks, removals, deadCands, ms: Date.now() - t0 }) + '\n');
});
