/**
 * X-09 one-time rewrite of move-log fixtures: an order question whose first ability changed the game before asking
 * (Poétrï's look at R&D) is no longer offered, so its recorded answer (option 0, a card id) is dropped and the later
 * prompt ids renumbered. npx vite-node scripts/x05/rewrite-x09.ts [--write]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState, executeAction, type GameAction, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';

const files: string[] = [];
const walk = (dir: string) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.json')) files.push(p); } };
walk('tests/fixtures');
const write = process.argv.includes('--write');
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  let d: { config?: { seed: number; corpDeck: unknown; runnerDeck: unknown }; startStops?: unknown; moves?: GameAction[] };
  try { d = JSON.parse(text); } catch { continue; }
  if (!d?.config?.corpDeck || !Array.isArray(d.moves)) continue;
  let s: GameState = createInitialGameState(deckGameSetup(d.config.seed, d.config.corpDeck as never, d.config.runnerDeck as never));
  if (d.startStops) s = { ...s, stops: d.startStops as never };
  const out: GameAction[] = [];
  let offset = 0, dropped = 0, failed = -1;
  for (const [i, m0] of d.moves.entries()) {
    let m = m0 as GameAction & { promptId?: string; choice?: { kind: string; optionId?: string } };
    if (m.type === 'RESOLVE_PROMPT' && m.promptId) {
      const p = s.pendingPrompts[0] as { kind: string; options?: { id: string }[] } | undefined;
      const opt = m.choice?.kind === 'effect_choice' ? m.choice.optionId : undefined;
      if (opt?.startsWith('inst-') && p && !(p.kind === 'effect_choice' && p.options?.some(o => o.id === opt))) { offset++; dropped++; continue; }
      if (offset && p) m = { ...m, promptId: (p as unknown as { id: string }).id };
    }
    try { s = executeAction(s, m); } catch (e) { failed = i; console.log(f, i, JSON.stringify(m).slice(0, 200), String(e).slice(0, 200), String(JSON.stringify(s.pendingPrompts[0])).slice(0, 300), s.activePlayer, JSON.stringify(s.turnStep)); break; }
    out.push(m);
  }
  if (!dropped) continue;
  console.log(f, 'dropped', dropped, failed >= 0 ? `FAILED at ${failed}` : 'ok');
  if (write && failed < 0) {
    const ind = text.match(/\n( +)"/)?.[1].length ?? 2;
    writeFileSync(f, JSON.stringify({ ...d, moves: out }, null, ind) + (text.endsWith('\n') ? '\n' : ''));
  }
}
