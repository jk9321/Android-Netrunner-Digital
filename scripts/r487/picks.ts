/** Recorded Runner decisions asked of the new and the base Runner (both fresh): which picks move, and to what. Held-back lists left out. */
import { readFileSync } from 'node:fs';
import { GameState, actingSide, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { createAgent as createBase } from '../../srcbase/ai';
import { createAgent } from '../../src/ai';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
type Any = any;
const [k, m] = (process.env.SHARD ?? '0/4').split('/').map(Number);
const deck = (id: string) => STANDARD_POOL_DECKS.find(x => x.id === id) as Any;
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', 'std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool']);
const rows = readFileSync('/tmp/s81/C.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.moves && !HELD.has(r.corp) && !HELD.has(r.runner));
rows.sort((a, b) => (a.seed * 7919) % 10007 - (b.seed * 7919) % 10007);
const kind = (s: GameState, a: Any) => a.type === 'INITIATE_RUN' ? `run ${/^remote/.test(a.targetServerId) ? 'remote' : a.targetServerId}` : a.type === 'DRAW_CARD' ? 'draw' : a.type === 'GAIN_CREDIT' ? 'credit' : a.type === 'PLAY_OPERATION_OR_EVENT' ? 'event' : a.type === 'INSTALL_CARD' ? 'install' : 'other';
const t0 = Date.now(), LIMIT = Number(process.env.SECS ?? '95') * 1000; let games = 0, asks = 0; const moved: Record<string, number> = {};
for (const r of rows.filter((_, i) => i % m === k).slice(Number(process.env.FROM ?? 0))) {
  if (Date.now() - t0 > LIMIT) break;
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.seed, deck(r.corp), deck(r.runner))), stops: { corp: 'ai', runner: 'ai' } } as never; games++;
  for (const a of r.moves) {
    if (Date.now() - t0 > LIMIT) break;
    if (s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !s.pendingPrompts.length && actingSide(s) === 'runner') {
      asks++; const p = createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Any, q = createBase('runner', 'normal').chooseAction(structuredClone(s)) as Any;
      if (JSON.stringify(p) !== JSON.stringify(q)) { const key = `${kind(s, q)} -> ${kind(s, p)}`; moved[key] = (moved[key] ?? 0) + 1; console.log('MOVE', r.seed, r.corp, r.runner, 't' + s.turnNumber, 'clicks', s.runner.clicks, 'grip', s.runner.grip.length, key, JSON.stringify(q).slice(0, 110), JSON.stringify(p).slice(0, 110)); }
    }
    try { s = executeAction(s, a); } catch { break; }
  }
}
console.log(JSON.stringify({ games, asks, moved }));
