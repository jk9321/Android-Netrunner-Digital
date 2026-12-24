/**
 * Where a Runner turn's time goes: every Runner decision of whole games, timed.
 *   ARGS="deals=<path> [boards=1]" SHARD=0/32 OUT_DIR=out bun scripts/r473/turns.ts
 * boards=1 writes the board before each decision over 2 s. Games with a held-back deck write times and kinds without decks, seeds or boards.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const boards = /boards=1/.test(ARGS);
const deals = JSON.parse(readFileSync(ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/r473/deals.json', 'utf8')) as [number, string, string][];
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)! as never;
const HELD = /^(A Perfect Flag|nobody has to drown|Twink by the Pool|KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI)/;

const rows: string[] = [];
for (const [seed, corp, runner] of deals.filter((_, i) => i % shards === shard)) {
  const held = HELD.test(corp) || HELD.test(runner);
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const g = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let work = 0, capped = false, steal = 0;
  const d = installDiagnostics();
  d.onWork = (w, c, side) => { if (side === 'runner') { work += w; capped ||= c; } };
  d.onSteal = (_l, _w, _c, ms) => { steal += ms; };
  const asked: object[] = [];
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const s = g.state;
    work = steal = 0; capped = false;
    const t = performance.now();
    if (!g.step()) break;
    const ms = performance.now() - t;
    if (g.last?.player !== 'runner' || ms < 20) continue;
    const p = activePrompt(s) as { kind: string; source?: { cardCode?: string; step?: string } } | null | undefined;
    const kind = p ? (s.activeRun ? 'run prompt' : 'prompt') : s.activeRun ? 'run' : s.activePlayer === 'runner' && !s.priority ? 'main' : s.activePlayer === 'runner' ? 'window' : 'corp turn';
    const at = p ? `${p.kind} ${p.source?.cardCode ? cardDef({ cardCode: p.source.cardCode } as never).title : ''} ${p.source?.step ?? ''}` : (s.activeRun?.phase ?? '');
    asked.push({ n, turn: s.turnNumber, kind, ms: Math.round(ms), work: Math.round(work), capped, steal: Math.round(steal), ...(held ? {} : { at, pick: g.last.type, clicks: s.runner.clicks, cr: s.runner.credits, grip: s.runner.grip.length, ices: Object.values(s.corp.servers).map(v => v.ice.length).join('/') }) });
    if (boards && !held && ms > 2000) writeFileSync(`${out}/board-${seed}-${n}.json`, JSON.stringify(s));
  }
  rows.push(JSON.stringify(held ? { held: true, asked } : { seed, corp, runner, asked }));
  writeFileSync(`${out}/rows-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
