/**
 * X-05 one-time rewrite of move-log fixtures (red team S6). Recorded games answer prompts by prompt id and in the old
 * order (every pending ability asked at once, FIFO). With X-05 a window's abilities resolve one at a time (rules 9.2.8d)
 * and a choose-order question may be asked, so a recorded answer can meet a different prompt first.
 *   1. npx vite-node scripts/x05/rewrite-move-fixtures.ts --annotate <out.json>   (on the OLD engine, e.g. a worktree of beta)
 *      replays every fixture and records, per RESOLVE_PROMPT move, the prompt it answered: kind:cardCode:step.
 *   2. npx vite-node scripts/x05/rewrite-move-fixtures.ts --rewrite <annotations.json> [--check]   (on the NEW engine)
 *      replays again; at each prompt it takes the next recorded answer with that prompt's key from the run of answers
 *      ahead (moving it forward), answers an engine choose-order question with option 0 (the old order), and renumbers
 *      prompt ids. A fixture that still cannot replay is reported and left unchanged.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState, executeAction, type GameAction, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';

type Fixture = { config: { seed: number; corpDeck: unknown; runnerDeck: unknown }; startStops?: unknown; moves: GameAction[] };
const ORDER_STEP = 'ability-order';

const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.json')) files.push(p);
  }
};
walk('tests/fixtures');

const load = (f: string): Fixture | null => {
  try {
    const d = JSON.parse(readFileSync(f, 'utf8'));
    return d && Array.isArray(d.moves) && d.config?.corpDeck ? d : null;
  } catch {
    return null;
  }
};
const start = (r: Fixture): GameState => {
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck as never, r.config.runnerDeck as never));
  if (r.startStops) s = { ...s, stops: r.startStops as GameState['stops'] };
  return s;
};
const keyOf = (s: GameState): string => {
  const p = s.pendingPrompts[0] as { kind: string; source?: { cardCode: string; step: string } } | undefined;
  return p ? `${p.kind}:${p.source?.cardCode ?? ''}:${p.source?.step ?? ''}` : '';
};

const args = process.argv.slice(2);
const mode = args[0];
const path = args[1];
if (mode === '--annotate') {
  const out: Record<string, (string | null)[]> = {};
  for (const f of files) {
    const r = load(f);
    if (!r) continue;
    let s = start(r);
    const keys: (string | null)[] = [];
    try {
      for (const m of r.moves) {
        keys.push(m.type === 'RESOLVE_PROMPT' ? keyOf(s) : null);
        s = executeAction(s, m);
      }
    } catch {
      /* the old engine's own failures are kept as they were */
    }
    out[f] = keys;
  }
  writeFileSync(path, JSON.stringify(out));
  console.log(`annotated ${Object.keys(out).length} fixtures`);
} else if (mode === '--rewrite') {
  const ann = JSON.parse(readFileSync(path, 'utf8')) as Record<string, (string | null)[]>;
  const check = args.includes('--check');
  let changed = 0;
  for (const f of files) {
    const r = load(f);
    const keys = ann[f];
    if (!r || !keys) continue;
    const moves = r.moves.map((m, i) => ({ m, key: keys[i] ?? null }));
    const out: GameAction[] = [];
    let s = start(r);
    let failed: string | null = null;
    const dropped: string[] = [];
    let i = 0;
    while (i < moves.length) {
      const p = s.pendingPrompts[0] as { id: string; kind: string; side: string; source?: { step: string } } | undefined;
      let move = moves[i].m;
      if (p && p.source?.step === ORDER_STEP) {
        // The new choose-order question: option 0 is the old engine's order
        const opt = (s.pendingPrompts[0] as { options: { id: string }[] }).options[0].id;
        move = { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'effect_choice', optionId: opt } } as GameAction;
        try {
          s = executeAction(s, move);
        } catch (e) {
          failed = `order prompt at move ${i}: ${(e as Error).message}`;
          break;
        }
        out.push(move);
        continue;
      }
      if (move.type === 'RESOLVE_PROMPT' && !p) {
        // The prompt it answered is no longer asked: its window closed before it triggered (rules 9.2.8f, 9.6.10)
        dropped.push(`${i}:${moves[i].key}`);
        moves.splice(i, 1);
        continue;
      }
      if (move.type === 'RESOLVE_PROMPT' && p) {
        // Take the next recorded answer to a prompt with this key from the run of answers ahead
        const want = keyOf(s);
        let j = i;
        while (j < moves.length && moves[j].m.type === 'RESOLVE_PROMPT' && moves[j].key !== want) j++;
        if (j < moves.length && moves[j].m.type === 'RESOLVE_PROMPT' && moves[j].key === want && j !== i) {
          const [taken] = moves.splice(j, 1);
          moves.splice(i, 0, taken);
        }
        move = { ...(moves[i].m as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>), promptId: p.id } as GameAction;
      }
      try {
        s = executeAction(s, move);
      } catch (e) {
        failed = `move ${i}: ${(e as Error).message}`;
        break;
      }
      out.push(move);
      i++;
    }
    if (failed) {
      console.log(`CANNOT REPLAY ${f}: ${failed}`);
      continue;
    }
    const same = JSON.stringify(out) === JSON.stringify(r.moves);
    if (same) continue;
    changed++;
    if (check) {
      console.log(`would rewrite ${f}`);
      continue;
    }
    const text = readFileSync(f, 'utf8');
    const data = JSON.parse(text);
    data.moves = out;
    const indent = /^[[{]\n( +)/.exec(text)?.[1].length ?? 0;
    writeFileSync(f, JSON.stringify(data, null, indent || undefined) + (text.endsWith('\n') ? '\n' : ''));
    console.log(`rewrote ${f}${dropped.length ? ` (dropped answers to prompts no longer asked: ${dropped.join(', ')})` : ''}`);
  }
  console.log(`${changed} fixtures ${check ? 'would change' : 'rewritten'}`);
} else {
  console.log('usage: --annotate <out.json> | --rewrite <annotations.json> [--check]');
  process.exit(1);
}
