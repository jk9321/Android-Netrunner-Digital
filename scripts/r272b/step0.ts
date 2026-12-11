/**
 * R-272b step 0 (brief: netrunner-ai/runner-rework/briefs/rd-272b-prompt-topk.md). Measurement only, local.
 *
 * MODE=recall: a patched copy of src records every generic scored answer (prompts.ts scoredAnswer): each answer's full
 *   score and time, the full pick, and the one-step prefilter price of each answer (scripts/r272b/prefilter.src.ts,
 *   copied into the tree as src/ai/__r272b.ts), with where it was asked (inside the Corp's sampled Runner turn, inside
 *   a Runner ranking, frozen). A plain copy plays each deal again to check it is the same game.
 * MODE=lockstep: a plain copy plays the deal; at every decision each top-k copy (K list, prefilter variant V) is asked
 *   the same state, and the moved root picks are counted, with each copy's decision time.
 *
 *   MODE=recall|lockstep PAIRS=corpId:runnerId,... [KS=2,3] [V=0|1] [DECLINE=0|1] [OUT=file.jsonl] npx vite-node scripts/r272b/step0.ts
 * Seeds are scripts/levelup-sweep/counts.ts's (and M0 profile.ts's), so a deal is the sweep's deal.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const env = process.env;
const MODE = env.MODE ?? 'recall';
const PAIRS = (env.PAIRS ?? '').split(',').filter(Boolean).map(p => p.split(':'));
const SEED_BASE = Number(env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const KS = (env.KS ?? '0').split(',');
const V = Number(env.V ?? 0);
const DECLINE = env.DECLINE === '1';
const OUT = env.OUT ?? '';
const root = resolve(env.TROOT ?? 'node_modules/.cache/r272b', env.TAG ?? '0');
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const G = '(globalThis as any)';

function patchOnce(text: string, at: string, to: string, f: string): string {
  if (text.split(at).length !== 2) throw new Error(`a patch does not match once in ${f}: ${at.slice(0, 90)}`);
  return text.replace(at, () => to);
}

const LOOP_AT = `  for (const action of options) {
    const after = simulated?.get(JSON.stringify(action)) ?? simulate(state, action);
    if (!after) continue;`;
const SCORE_AT = `      return s;
    });
    if (score > bestScore`;
const END_AT = `      best = action;
    }
  }
  return best;
}

/**
 * A Dividends`;
const LOOP_BODY = `  for (const action of options) {
    const after = simulated?.get(JSON.stringify(action)) ?? simulate(state, action);
    if (!after) continue;
    const paid = stopper ? stopperPaidScore(state, prompt, after, memory, at) : undefined;
    const score = paid ?? scoreAnswer(state, prompt, action, after, side, memory, at, s => {
      if (side === 'corp') s += freeRezSaving(state, after);
      return s;
    });
    if (score > bestScore || (score === bestScore && (deckTie(state, action, best) || keepsDividend(prompt, action) || keepsFacedown(prompt, action, best) || iceServerTie(state, prompt, action, best)))) {
      bestScore = score;
      best = action;
    }
  }
  return best;
}`;
const OPTIONS_AT = `  const options = allowed ? promptAnswers(state, side).filter(allowed) : promptAnswers(state, side);
  let best: GameAction | undefined = options[0];`;

function makeTree(name: string, kind: 'plain' | 'rec' | 'topk' | 'cand', spec = '0'): string {
  const [pc, bt, k] = spec === '0' ? [1, 0, 0] : spec.split('.').map(Number);
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // MODE=pair: the base is BASE_SRC (a checkout of the base commit's src), the candidate this checkout's src
  cpSync((kind === 'plain' || kind === 'rec') && env.BASE_SRC ? env.BASE_SRC : kind === 'cand' && env.CAND_SRC ? env.CAND_SRC : 'src', join(dir, 'src'), { recursive: true });
  if (kind === 'plain' || kind === 'cand') return dir;
  const rd = (f: string) => readFileSync(join(dir, 'src', f), 'utf8');
  const wr = (f: string, t: string) => writeFileSync(join(dir, 'src', f), t);
  writeFileSync(join(dir, 'src/ai/__r272b.ts'), readFileSync('scripts/r272b/prefilter.src.ts', 'utf8'));
  const f = 'ai/prompts.ts';
  let t = rd(f);
  t = `import { family as __fam, prefilter as __pre } from './__r272b';\n${t}`;
  if (kind === 'rec') {
    t = patchOnce(t, OPTIONS_AT, OPTIONS_AT.replace('  const options =', '  const __s0 = performance.now();\n  const options =').replace('  let best', '  const __pms = performance.now() - __s0;\n  let best'), f);
    t = patchOnce(t, LOOP_AT, `  const __rec = ${G}.__r272bRec?.(state, side, prompt, options, at, pricing().frozen);\n  for (const action of options) {\n    const __t0 = performance.now();\n    const after = simulated?.get(JSON.stringify(action)) ?? simulate(state, action);\n    if (!after) { __rec?.opt(action, -Infinity, performance.now() - __t0); continue; }`, f);
    t = patchOnce(t, SCORE_AT, `      return s;\n    });\n    __rec?.opt(action, score, performance.now() - __t0);\n    if (score > bestScore`, f);
    t = patchOnce(t, END_AT, END_AT.replace('  return best;\n}', '  __rec?.done(best, performance.now() - __s0, __pms);\n  return best;\n}'), f);
    // unused imports are fine in the copy
    t += `\nexport const __r272bTree = { fam: __fam, pre: __pre, title: (c: any) => cardDef(c).title };\n`;
  } else {
    // k: cards whose every trash answer is scored after stage 1 (0: exact dedupe only)
    t = t.replace("import { family as __fam, prefilter as __pre } from './__r272b';", "import { stagePlan as __plan } from './__r272b';");
    t = patchOnce(
      t,
      LOOP_BODY,
      `  const scoreOf = (action: GameAction): number => {
    const after = simulated?.get(JSON.stringify(action)) ?? simulate(state, action);
    if (!after) return NaN;
    const paid = stopper ? stopperPaidScore(state, prompt, after, memory, at) : undefined;
    return paid ?? scoreAnswer(state, prompt, action, after, side, memory, at, s => {
      if (side === 'corp') s += freeRezSaving(state, after);
      return s;
    });
  };
  const plan = pricing().frozen ? __plan(state, prompt, options, ${pc}, ${bt}) : null;
  let chosen: number[] = options.map((_, i) => i);
  const scores = new Map<number, number>();
  if (plan) {
    if (${k} === 0) chosen = plan.unique;
    else {
      for (const i of plan.stage1) scores.set(i, scoreOf(options[i]));
      const cards = [...plan.byCard.keys()].filter(c => c !== '').map(c => ({ c, s: Math.max(...plan.byCard.get(c)!.filter(i => scores.has(i)).map(i => scores.get(i)!).map(x => (Number.isNaN(x) ? -Infinity : x))) }));
      cards.sort((a, b) => b.s - a.s);
      const set = new Set(plan.stage1);
      for (const { c } of cards.slice(0, ${k})) for (const i of plan.byCard.get(c)!) set.add(i);
      chosen = [...set].sort((a, b) => a - b);
    }
  }
  for (const i of chosen) {
    const action = options[i];
    const score = scores.has(i) ? scores.get(i)! : scoreOf(action);
    if (Number.isNaN(score)) continue;
    if (score > bestScore || (score === bestScore && (deckTie(state, action, best) || keepsDividend(prompt, action) || keepsFacedown(prompt, action, best) || iceServerTie(state, prompt, action, best)))) {
      bestScore = score;
      best = action;
    }
  }
  return best;
}`,
      f
    );
  }
  wr(f, t);
  if (kind === 'rec') {
    // The Corp's sampled Runner turn, and the Runner's ranking: where an answer is asked
    const g = 'ai/runnerReply.ts';
    const re = /^export function replySampled\(/m;
    const text = rd(g);
    if ((text.match(new RegExp(re.source, 'gm')) ?? []).length !== 1) throw new Error('replySampled');
    wr(g, `${text.replace(re, 'function __replySampled(')}\nexport function replySampled(...a: any[]): any {\n  ${G}.__r272bReply = (${G}.__r272bReply ?? 0) + 1;\n  try { return (__replySampled as any)(...a); } finally { ${G}.__r272bReply--; }\n}\n`);
    const h = 'ai/runnerAI.ts';
    const RANK = `  rankMainActions(state: GameState, legal = getLegalActions(state, 'runner')): ScoredAction[] {`;
    wr(h, patchOnce(rd(h), RANK, `  rankMainActions(...a: any[]): any {\n    ${G}.__r272bRank = (${G}.__r272bRank ?? 0) + 1;\n    try { return (this as any).__rankMainActions(...a); } finally { ${G}.__r272bRank--; }\n  }\n${RANK.replace('  rankMainActions(', '  __rankMainActions(')}`, h));
  }
  return dir;
}

// ------------------------------------------------------------------------------------------------ the recorder
const titleOf = (state: any, id: string) => {
  const all = [...state.runner.grip, ...state.runner.stack, ...state.runner.heap, ...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources, ...state.corp.hq, ...state.corp.archives.faceUp, ...state.corp.archives.faceDown];
  const c = all.find((x: any) => x.instanceId === id);
  const zone = state.runner.grip.includes(c) ? `g${id}` : state.runner.stack.includes(c) ? 's' : state.runner.heap.includes(c) ? 'h' : state.corp.hq.includes(c) ? 'hq' : '';
  return c ? `${tree.title(c)}${zone ? `@${zone}` : ''}` : id;
};
const label = (state: any, a: any) =>
  a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards'
    ? `${a.choice.cardInstanceIds.map((i: string) => titleOf(state, i)).join('+') || 'none'}${a.choice.trashFirst?.length ? ` -${[...a.choice.trashFirst].sort().join('-')}` : ''}`
    : JSON.stringify(a.choice ?? a.type);
let tree: any;
let dealSeed = 0;
let rows = 0;
let dumped = false;
function recorder(state: GameState, side: string, prompt: any, options: any[], at: any, frozen: boolean) {
  if (options.length <= 1) return undefined;
  const scores: number[] = [];
  const ms: number[] = [];
  return {
    opt(_a: unknown, score: number, t: number) {
      scores.push(score);
      ms.push(t);
    },
    done(best: unknown, wholeMs = 0, listMs = 0) {
      const p0 = now();
      const f = tree.fam(state, prompt, options);
      const pre: [number, number][] | null = f.owner ? tree.pre(state, prompt, options, f.owner) : null;
      const preMs = now() - p0;
      const bestIdx = options.indexOf(best);
      const decl = options.map((a: any) => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 0);
      const row = {
        seed: dealSeed,
        T: state.turnNumber,
        side,
        fam: f.fam,
        owner: f.owner,
        depth: at?.depth ?? 0,
        frozen,
        reply: ((globalThis as any).__r272bReply ?? 0) > 0,
        rank: ((globalThis as any).__r272bRank ?? 0) > 0,
        n: options.length,
        best: bestIdx,
        decl: decl.some(Boolean) ? decl.indexOf(true) : -1,
        s: scores.map(r3),
        ms: ms.map(r3),
        pa: pre?.map(x => r3(x[0])) ?? null,
        pb: pre?.map(x => r3(x[1])) ?? null,
        preMs: r3(preMs),
        wholeMs: r3(wholeMs),
        listMs: r3(listMs),
        ...(env.LABELS === '1' && f.owner ? { o: options.map((a: any) => label(state, a)) } : {}),
      };
      rows++;
      if (env.DUMP && !dumped && f.fam === 'Muse trash-first' && frozen && options.length >= Number(env.DUMP_MIN ?? 20) && options.filter((a: any) => a.choice?.trashFirst?.length).length >= Number(env.DUMP_TRASH ?? 0)) {
        dumped = true;
        writeFileSync(env.DUMP, JSON.stringify({ source: `r272b step0 dump, deal ${dealSeed} T${state.turnNumber}, frozen ${frozen}, reply ${row.reply}`, state }));
      }
      if (OUT) appendFileSync(OUT, `${JSON.stringify(row)}\n`);
    },
  };
}

// ------------------------------------------------------------------------------------------------ the deals
type Deal = { seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
  const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
  return PAIRS.map(([cid, rid]) => {
    const ci = corps.findIndex(d => d.id === cid);
    const ri = runners.findIndex(d => d.id === rid);
    if (ci < 0 || ri < 0) throw new Error(`no deck ${cid} or ${rid}`);
    const pairing = ci * runners.length + ri + 1;
    return { seed: SEED_BASE + (pairing - 1) * 10 + 1, c: corps[ci], r: runners[ri] };
  });
}

async function load(dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/prompts.ts'];
  const mods: any[] = [];
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, prompts] = mods;
  // NOCAP=1: no work cap on either side (to tell a move the work meter makes from one the answers make)
  if (env.NOCAP === '1') (await m('ai/turnPlanner.ts')).PLANNER.workCap = { corp: Infinity, runner: Infinity };
  return {
    ai, po, core, decks, prompts,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear();
      runLine.clearBreachAnswers?.();
    },
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

const METHODS = ['chooseAction', 'chooseRez', 'chooseOffTurn'] as const;

function play(t: Loaded, d: Deal, others: { name: string; t: Loaded }[] = []) {
  t.clear();
  for (const o of others) o.t.clear();
  const dec: Record<string, Record<string, { n: number; ms: number }>> = {};
  const moved: Record<string, Record<string, number>> = {};
  const movedList: unknown[] = [];
  const note = (tree: string, side: string, ms: number) => {
    const row = ((dec[tree] ??= {})[side] ??= { n: 0, ms: 0 });
    row.n++;
    row.ms += ms;
  };
  const make = (tt: Loaded, side: 'corp' | 'runner') => tt.ai.createAgent(side, 'normal');
  const shadows = others.map(o => ({ name: o.name, agents: { corp: make(o.t, 'corp'), runner: make(o.t, 'runner') } as any }));
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of METHODS) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        const t0 = now();
        const mine = f.call(agent, s, ...rest);
        note('base', side, now() - t0);
        const key = JSON.stringify(mine);
        for (const sh of shadows) {
          const g = sh.agents[side][m];
          if (typeof g !== 'function') continue;
          // The same board object: each tree has its own modules and caches, and no agent writes the board
          const t1 = now();
          const theirs = g.call(sh.agents[side], s, ...rest);
          note(sh.name, side, now() - t1);
          if (JSON.stringify(theirs) !== key) {
            (moved[sh.name] ??= {})[side] = (moved[sh.name][side] ?? 0) + 1;
            if (movedList.length < 400) movedList.push({ k: sh.name, T: s.turnNumber, side, m, base: mine, other: theirs });
          }
        }
        return mine;
      };
    }
    return agent;
  };
  const agents = { corp: wrap(make(t, 'corp'), 'corp'), runner: wrap(make(t, 'runner'), 'runner') };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let steps = 0;
  let error: string | null = null;
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const s = g.state;
  const board = JSON.stringify({ ...s, log: undefined, signals: undefined, id: undefined }).length;
  return {
    seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], board, error, wall: r1(now() - t0),
    dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([sd, x]) => [sd, { n: x.n, ms: r1(x.ms) }]))])),
    moved, movedList,
  };
}

async function main() {
  if (MODE === 'recall') {
    const recDir = makeTree('rec', 'rec');
    const plainDir = env.CONTROL === '0' ? '' : makeTree('plain', 'plain');
    const t = await load(recDir);
    tree = t.prompts.__r272bTree;
    (globalThis as any).__r272bRec = recorder;
    const P = plainDir ? await load(plainDir) : null;
    for (const d of deals()) {
      dealSeed = d.seed;
      rows = 0;
      const rec = play(t, d);
      out({ kind: 'deal', arm: 'rec', rows, ...rec, movedList: undefined });
      if (P) {
        (globalThis as any).__r272bRec = undefined;
        const c = play(P, d);
        (globalThis as any).__r272bRec = recorder;
        out({ kind: 'deal', arm: 'plain', ...c, movedList: undefined, same: c.steps === rec.steps && c.board === rec.board && c.winner === rec.winner && c.T === rec.T });
      }
    }
  } else if (MODE === 'pair') {
    if (!env.BASE_SRC) throw new Error('MODE=pair needs BASE_SRC');
    const t = await load(makeTree('plain', 'plain'));
    const c = await load(makeTree('cand', 'cand'));
    for (const d of deals()) out({ kind: 'lockstep', ...play(t, d, [{ name: 'cand', t: c }]) });
  } else {
    const t = await load(makeTree('plain', 'plain'));
    const others = [];
    for (const k of KS) others.push({ name: k === '0' ? 'dedupe' : `two-${k}`, t: await load(makeTree(`k${k}`, 'topk', k)) });
    for (const d of deals()) out({ kind: 'lockstep', V, DECLINE, ...play(t, d, others) });
  }
  out({ kind: 'done' });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
