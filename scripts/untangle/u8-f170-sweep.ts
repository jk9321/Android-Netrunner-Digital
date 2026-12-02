/**
 * Untangle U8, tracker F170 sweep (Corp coordinator, 2026-12-02 07:37Z): every prompt answered in play by the scored
 * fallback (prompts.ts scoredAnswer), both sides. Records answers where the best score is an exact tie and which tied
 * option won (the first listed, unless deckTie), with followChain's stop for each tied answer and the prompt waiting on
 * its scored board. Scripts only.
 *
 * The source games are played by this checkout's src. At each real prompt (either side), the copy's fresh Normal agent of
 * that side is asked on a copy of the state; the copy carries passive hooks (no value changed):
 *   scoreAnswer   notes followChain's stop and end board (`__f170s`), both paths (null slot and frame)
 *   scoredAnswer  hands each option's score and that note to `__f170.opt`, and the pick to `__f170.done`
 * Only the scoredAnswer call for the real prompt (same prompt id, chain depth 0) of the ask is recorded: the first one.
 * Pools (POOL): batch (g1 45444888753), nrdb (NRDB g1 45458221138), human. JSON lines: `p` (a recorded answer), `src`, `err`.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u8-f170-sweep.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GameAction, GameState, actingSide, createInitialGameState, executeAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { U8_DECKS } from './u8-decks';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const MAX_MS = Number(process.env.MAX_MS ?? 100 * 60_000);
const started = Date.now();
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

const G = '(globalThis as any)';
const PATCHES: [string, string, string][] = [
  [
    'src/ai/prompts.ts',
    '    const board = followChain(prompt, state, action, after, side, memory, synergy, at, null).board;',
    `    const fc170 = followChain(prompt, state, action, after, side, memory, synergy, at, null);\n    ${G}.__f170s = { stop: fc170.stop, board: fc170.board };\n    const board = fc170.board;`,
  ],
  [
    'src/ai/prompts.ts',
    '  const chain = followChain(prompt, state, action, after, side, memory, synergy, at, arrivalHow(state, side, at.depth === 0));',
    `  const chain = followChain(prompt, state, action, after, side, memory, synergy, at, arrivalHow(state, side, at.depth === 0));\n  ${G}.__f170s = { stop: chain.stop, board: chain.board };`,
  ],
  [
    'src/ai/prompts.ts',
    `    if (!after) continue;
    const score = scoreAnswer(state, prompt, action, after, side, memory, synergy, at, s => {
      if (side === 'corp') s += freeRezSaving(state, after);
      return s;
    });`,
    `    if (!after) {
      ${G}.__f170?.opt?.(state, prompt, action, null, null, at.depth);
      continue;
    }
    ${G}.__f170s = null;
    const score = scoreAnswer(state, prompt, action, after, side, memory, synergy, at, s => {
      if (side === 'corp') s += freeRezSaving(state, after);
      return s;
    });
    ${G}.__f170?.opt?.(state, prompt, action, score, ${G}.__f170s, at.depth);`,
  ],
  ['src/ai/prompts.ts', '  return best;\n}\n\n/**\n * F117 bar 7', `  ${G}.__f170?.done?.(state, prompt, best, at.depth);\n  return best;\n}\n\n/**\n * F117 bar 7`],
];

function makeTree(dir: string): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  for (const [f, from, to] of PATCHES) {
    const path = join(root, f);
    const text = readFileSync(path, 'utf8');
    if (text.split(from).length !== 2) throw new Error(`a patch does not match once in ${f}: ${from.slice(0, 70)}`);
    writeFileSync(path, text.replace(from, to));
  }
  return root;
}

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
function dealState(d: Deal): GameState {
  const c = U8_DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = U8_DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  return createInitialGameState(deckGameSetup(d.seed, c, r));
}

async function main() {
  const dir = makeTree(join(process.env.TROOT ?? '.u8-tree', `f170-${shard}`));
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'core/index.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']) mods.push(await m(p));
  const [ai, core, hv, ev, vm, iv] = mods;
  const clear = () => {
    hv.clearHandCaches?.();
    ev.clearDamageThreats?.();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear?.();
  };
  const title = (code: string | undefined) => (code ? (core.getCardDefinition?.(code)?.title ?? code) : '-');

  let cur = { src: '', T: 0, step: 0 };
  let armed: string | null = null; // the real prompt's id while asking
  let opts: any[] = [];
  let rec: any = null;
  const H: any = {};
  H.opt = (state: GameState, prompt: any, action: any, score: number | null, note: any, depth: number) => {
    if (!armed || depth !== 0 || prompt.id !== armed) return;
    const b: GameState | undefined = note?.board;
    const wait: any = b ? core.activePrompt(b) : undefined;
    opts.push({
      a: action.choice ?? action,
      score,
      stop: note ? note.stop : score === null ? 'refused' : '?',
      wait: wait ? `${wait.side}:${wait.kind}:${'source' in wait ? `${title(wait.source.cardCode)}/${wait.source.step ?? ''}` : ''}` : 'none',
      run: b?.activeRun ? b.activeRun.phase : 'none',
    });
  };
  /** The card codes an answer names, sorted (two answers naming the same codes are the same play). */
  const codesOf = (state: GameState, a: any) => ((a?.cardInstanceIds ?? []) as string[]).map(id => core.findCardAnywhere(state, id)?.cardCode ?? id).sort().join(',') + (a?.optionId ? `|${a.optionId}` : '') + (a?.mulligan !== undefined ? `|${a.mulligan}` : '') + (a?.trash !== undefined ? `|${a.trash}` : '');
  H.done = (state: GameState, prompt: any, best: any, depth: number) => {
    if (!armed || depth !== 0 || prompt.id !== armed) return;
    const scored = opts.filter(o => o.score !== null);
    const top = scored.length ? Math.max(...scored.map(o => o.score)) : null;
    const tied = scored.filter(o => o.score === top);
    const bestIdx = opts.findIndex(o => JSON.stringify(o.a) === JSON.stringify(best?.choice ?? best));
    rec = {
      side: prompt.side,
      kind: prompt.kind,
      card: 'source' in prompt ? title(prompt.source.cardCode) : prompt.kind,
      pstep: 'source' in prompt ? (prompt.source.step ?? '') : '',
      n: opts.length,
      scored: scored.length,
      top,
      tie: tied.length,
      firstTiedWon: tied.length > 1 ? opts.indexOf(tied[0]) === bestIdx : null,
      bestIdx,
      sameCodes: tied.length > 1 ? new Set(tied.map(o => codesOf(state, o.a))).size === 1 : null,
      tiedOpts: tied.length > 1 ? tied.map(o => ({ a: o.a, stop: o.stop, wait: o.wait, run: o.run })) : undefined,
    };
    armed = null;
  };
  (globalThis as any).__f170 = H;

  const stats: Record<string, number> = {};
  const add = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);

  /** A real prompt of `side`: the copy's fresh agent asked on a copy; the recorded fallback, if any. */
  const atPrompt = (s: GameState, side: 'corp' | 'runner', real: GameAction) => {
    const p: any = s.pendingPrompts[0];
    clear();
    opts = [];
    rec = null;
    armed = p.id;
    let copyAnswer: any;
    try {
      copyAnswer = ai.createAgent(side, 'normal').chooseAction(structuredClone(s));
    } catch (e) {
      out({ k: 'err', ...cur, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      armed = null;
    }
    add(`prompts:${side}`);
    if (!rec) return;
    add(`fallback:${side}`);
    const ans = (a: any) => JSON.stringify(a?.choice ?? a);
    out({ k: 'p', ...cur, ...rec, copyFinal: ans(copyAnswer) === ans(opts[rec.bestIdx]?.a) ? 'fallback' : 'other', realSame: ans(real) === ans(copyAnswer) });
  };

  const wrap = (side: 'corp' | 'runner', inner: Agent): Agent =>
    new Proxy(inner, {
      get(target, prop) {
        if (prop === 'chooseAction')
          return (state: GameState) => {
            const a = target.chooseAction(state);
            if (state.pendingPrompts[0]?.side === side) atPrompt(state, side, a);
            return a;
          };
        const v = (target as any)[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as Agent;

  const finish = (src: string, steps: number, at: number) => {
    out({ k: 'src', src, steps, ms: Math.round(performance.now() - at), stats: { ...stats } });
    for (const k of Object.keys(stats)) delete stats[k];
  };
  const deal = (pool: string, d: Deal) => {
    const src = `${pool}:${d.seed}`;
    const at = performance.now();
    const g = new GameRunner(dealState(d), { corp: wrap('corp', createAgent('corp', 'normal')), runner: wrap('runner', createAgent('runner', 'normal')) });
    let n = 0;
    for (; n < MAX_STEPS; n++) {
      cur = { src, T: g.state.turnNumber, step: n };
      if (!g.step()) break;
    }
    finish(src, n, at);
  };
  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    const src = `human:${file.split('/').pop()}`;
    if (!report.moves?.length) return;
    const at = performance.now();
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    let n = 0;
    for (const move of report.moves as GameAction[]) {
      cur = { src, T: s.turnNumber, step: n };
      const side = actingSide(s);
      const p = s.pendingPrompts[0];
      if (side && p && p.side === side && !s.winner) atPrompt(s, side, move);
      try {
        s = executeAction(s, move);
        n++;
      } catch {
        break;
      }
    }
    finish(src, n, at);
  };

  const recs0 = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Deal[];
  const pick = (r: Deal[]) => r.filter(d => !DEALS.length || DEALS.includes(String(d.seed)));
  const sources: (() => void)[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch') for (const d of pick(recs0('scripts/runner-rework/facts-deals-45444888753.json'))) sources.push(() => deal(pool, d));
    else if (pool === 'nrdb') for (const d of pick(recs0('scripts/runner-rework/facts-deals-45458221138.json'))) sources.push(() => deal(pool, d));
    else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push(() => human(join(hd, f)));
    } else throw new Error(`unknown pool ${pool}`);
  }
  for (const [k, run] of sources.entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) {
      out({ k: 'err', src: `source ${k}`, e: 'MAX_MS: not run' });
      continue;
    }
    try {
      run();
    } catch (e) {
      out({ k: 'err', src: `source ${k}`, e: (e as Error).stack?.slice(0, 400) });
    }
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
