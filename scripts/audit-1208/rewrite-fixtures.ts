/**
 * One-time rewrite of move-log fixtures after the 2026-12-08 audit fixes: The Zwicky Group now offers its draw after
 * an operation's gain, and AU Co. now gains counters from Hansei Review / Longevity Serum / Anoetic Void (so its turn
 * start question, and the order question with another asker, can come up). The recorded games never met those
 * questions; each is answered as declined (Zwicky: no; AU Co.: no; the order question: option 0, the old order), so the
 * game goes on as it was played, and later prompt ids are mapped to the live prompts.
 *   1. On the old engine (a worktree of beta before the fixes): npx vite-node scripts/audit-1208/rewrite-fixtures.ts --annotate <out.json>
 *      records, for each RESOLVE_PROMPT move, the card and step of the prompt it answered.
 *   2. On the new engine: npx vite-node scripts/audit-1208/rewrite-fixtures.ts --rewrite <out.json> [--write]
 *      a front prompt other than the one the move answered is declined; the move is then given the live prompt's id.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState, executeAction, type GameAction, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';

const ORDER = 'ability-order';
type P = { id: string; kind: string; side: string; options?: { id: string }[]; source?: { cardCode: string; step: string } };
const decline = (p: P): GameAction | null => {
  const key = `${p.source?.cardCode}:${p.source?.step}`;
  const opt = key === '35069:draw' ? 'no' : key === '35046:use' ? p.options?.find(o => o.id !== 'use')?.id : p.source?.step === ORDER ? p.options?.[0].id : undefined;
  return opt && p.kind === 'effect_choice' ? ({ type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'effect_choice', optionId: opt } } as GameAction) : null;
};
const sig = (p: P | undefined) => (p ? `${p.kind}:${p.source?.cardCode ?? ''}:${p.source?.step ?? ''}` : '');

const files: string[] = [];
const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.json')) files.push(p); } };
walk('tests/fixtures');
const argv = process.argv.slice(2);
const annotate = argv[argv.indexOf('--annotate') + 1];
const notes: Record<string, string[]> = argv.includes('--rewrite') ? JSON.parse(readFileSync(argv[argv.indexOf('--rewrite') + 1], 'utf8')) : {};
const write = argv.includes('--write');
const annotations: Record<string, string[]> = {};
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  let d: { config?: { seed: number; corpDeck: unknown; runnerDeck: unknown }; startStops?: unknown; moves?: GameAction[] };
  try { d = JSON.parse(text); } catch { continue; }
  if (!d?.config?.corpDeck || !Array.isArray(d.moves)) continue;
  const s0 = createInitialGameState(deckGameSetup(d.config.seed, d.config.corpDeck as never, d.config.runnerDeck as never));
  let s: GameState = d.startStops ? { ...s0, stops: d.startStops as never } : s0;
  if (annotate !== undefined && argv.includes('--annotate')) {
    const sigs: string[] = [];
    try {
      for (const m of d.moves) {
        const p = m.type === 'RESOLVE_PROMPT' ? (s.pendingPrompts.find(x => x.id === (m as { promptId: string }).promptId) as unknown as P | undefined) : undefined;
        sigs.push(sig(p));
        s = executeAction(s, m);
      }
    } catch {
      // a fixture that fails on the old engine too is left alone
    }
    annotations[f] = sigs;
    continue;
  }
  const sigs = notes[f];
  if (!sigs) continue;
  const out: GameAction[] = [];
  let added = 0, failed = -1, why = '';
  const skip = new Set<number>();
  for (const [i, m0] of d.moves.entries()) {
    if (skip.has(i)) continue;
    const m = m0 as GameAction & { promptId?: string };
    let ok = false;
    for (let tries = 0; tries < 8; tries++) {
      const front = s.pendingPrompts[0] as unknown as P | undefined;
      const answersFront = m.type === 'RESOLVE_PROMPT' && front && sig(front) === sigs[i];
      if (front && !answersFront) {
        // The Zwicky Group asks once per turn: if a gain now asks earlier than the recorded question, the recorded
        // answer (later this turn) moves up to the earlier question.
        let later = -1;
        if (sig(front) === 'effect_choice:35069:draw')
          for (let j = i; j < d.moves.length && d.moves[j].type !== 'END_TURN'; j++) if (sigs[j] === sig(front)) { later = j; break; }
        if (later >= 0) {
          const lm = d.moves[later] as GameAction & { promptId?: string };
          const ins = { ...lm, promptId: front.id } as GameAction;
          s = executeAction(s, ins); out.push(ins); skip.add(later); added++; continue;
        }
        const ins = decline(front);
        if (ins) { s = executeAction(s, ins); out.push(ins); added++; continue; }
      }
      const mm = answersFront ? { ...m, promptId: front!.id } : m;
      try { s = executeAction(s, mm); out.push(mm); ok = true; } catch (e) { why = String(e).slice(0, 80); }
      break;
    }
    if (!ok) { failed = i; break; }
  }
  if (!added) continue;
  console.log(f, 'inserted', added, failed >= 0 ? `FAILED at ${failed} (${why}) front ${sig(s.pendingPrompts[0] as unknown as P)}` : 'ok');
  if (write && failed < 0) writeFileSync(f, JSON.stringify({ ...d, moves: out }, null, text.match(/\n( +)"/)?.[1].length) + (text.endsWith('\n') ? '\n' : ''));
}
if (argv.includes('--annotate')) writeFileSync(annotate, JSON.stringify(annotations));
