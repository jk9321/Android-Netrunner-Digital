/**
 * R-416 part 1 sensitivity (count-only, never merges): as r416/count, the arm = R416P1 (one-step inner rate). Header of r416/count follows.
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
import type { CardInstance, GameAction, GameState } from '../../src/core';
import { actingSide } from '../../src/core/engine/priority';
import { hasKeyword } from '../../src/core/scripts/cardHelpers';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { R416P1 } from '../../src/ai/handValues';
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
const MODES = ['control', 'arm'] as const;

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
function desc(s: GameState, a: GameAction | undefined): string {
  if (!a) return 'none';
  const t = (id: string) => { const c = find(s, id); return c ? cardDef(c).title : id; };
  const x = a as unknown as Record<string, any>;
  if (a.type === 'RESOLVE_PROMPT') {
    const ch = x.choice;
    if (ch.cardInstanceIds) return `${ch.kind}:[${ch.cardInstanceIds.map(t).join('|')}]`;
    return `${ch.kind}:${ch.optionId ?? ch.mulligan ?? ch.trash ?? ''}`;
  }
  const id = x.cardInstanceId ?? x.instanceId;
  return `${a.type}${id ? ':' + t(id) : ''}${x.server ? '@' + x.server : ''}${x.serverId ? '@' + x.serverId : ''}`;
}
const clear = () => { for (const c of Object.values(aiCacheClears)) c(); };
function ask(s: GameState): GameAction | undefined {
  clear();
  try { return createAgent('runner', 'normal').chooseAction(structuredClone(s)); } catch { return undefined; }
}

deals.forEach((d, j) => {
  if (j % shards !== shard) return;
  clear();
  const cur = { seed: d[0], corp: d[1], runner: d[2] };
  const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  let n = 0;
  const asks: Record<string, number> = {}, moved: Record<string, number> = {};
  let removals = 0, deadKept = 0, deadCands = 0;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    const side = actingSide(s);
    const p = activePrompt(s) as any;
    const window = s.priority;
    const chooses = side === 'runner' && (s.pendingPrompts.length > 0 || !window || window.holder === s.activePlayer);
    const kind = !chooses ? '' : p ? (p.side === 'runner' ? `prompt:${p.kind}` : '') : s.activeRun ? 'run' : 'main';
    if (kind && kind !== 'run') {
      asks[kind] = (asks[kind] ?? 0) + 1;
      R416P1.on = false;
      const base = ask(s);
      const picks: Record<string, string> = {};
      let any = false;
      for (const m of MODES) {
        R416P1.on = m === 'arm';
        const a = ask(s);
        R416P1.on = false;
        picks[m] = desc(s, a);
        if (JSON.stringify(a) !== JSON.stringify(base)) any = true;
      }
      if (any) {
        moved[kind] = (moved[kind] ?? 0) + 1;
        appendFileSync(out, JSON.stringify({ kind: 'moved', ...cur, turn: s.turnNumber, ask: kind, src: p?.source?.cardCode, step: p?.source?.step, base: desc(s, base), picks, grip: s.runner.grip.map(c => cardDef(c).title), rig: rigOf(s).map(c => cardDef(c).title), stack: s.runner.stack.length, credits: s.runner.credits, clicks: s.runner.clicks }) + '\n');
      }
    }
    const isRemoval = chooses && p && p.side === 'runner' && (p.kind === 'discard' || p.kind === 'effect_cards');
    if (!gr.step()) break;
    if (isRemoval) {
      const a = gr.last as any;
      const chosen: string[] = a?.choice?.cardInstanceIds ?? [];
      const after = gr.state;
      const gone = chosen.filter(id => !after.runner.grip.some(c => c.instanceId === id) && !rigOf(after).some(c => c.instanceId === id));
      if (gone.length) {
        removals++;
        const candIds: string[] = p.kind === 'discard' ? s.runner.grip.map(c => c.instanceId) : p.candidateIds;
        const cands = candIds.map(id => find(s, id)).filter((c): c is CardInstance => !!c);
        const deadOnes = cands.filter(c => dead(s, c));
        if (deadOnes.length) deadCands++;
        const keptDead = deadOnes.filter(c => !gone.includes(c.instanceId));
        const goneLive = cands.filter(c => gone.includes(c.instanceId) && !dead(s, c));
        if (keptDead.length && goneLive.length) {
          deadKept++;
          appendFileSync(out, JSON.stringify({ kind: 'deadKept', ...cur, turn: s.turnNumber, prompt: p.kind, src: p.source?.cardCode, step: p.source?.step, keptDead: keptDead.map(c => `${cardDef(c).title}(${dead(s, c)})`), goneLive: goneLive.map(c => cardDef(c).title), grip: s.runner.grip.map(c => cardDef(c).title), rig: rigOf(s).map(c => cardDef(c).title) }) + '\n');
        }
      }
    }
  }
  const s = gr.state;
  appendFileSync(out, JSON.stringify({ kind: 'game', ...cur, winner: s.winner ?? null, turns: s.turnNumber, asks, moved, removals, deadCands, deadKept, ms: Date.now() - t0 }) + '\n');
});
