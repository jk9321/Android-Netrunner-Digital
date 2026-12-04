/**
 * R-D 3a due diligence (brief runner-rework/briefs/rd-3a-run-begins.md): O step 1's trace (r-c1/cp2/o-overrides/trace.ts)
 * with two reads added: every Alarm Clock prompt's chain scores (R-171), and at a Knickknack prompt the walk does not
 * answer, the chain's scores and the answer a line held from the run's start would give (R-174).
 *
 * R-C1 CP2 O step 1 (brief runner-rework/briefs/rc1-cp2-o-overrides.md rev 0): a read-only trace of the Runner's quiet
 * overrides. Plays the named deals with the Normal agents on a copy of src with hooks that only record (count.ts's
 * technique, r166-overrides), and at each played Runner decision where an override fired and the chain without it answers
 * otherwise, prints the board, the prompt, both answers and the chain's score for every answer (on the honest view, on an
 * eval tree). Also: Zahya's later gains in the same turn, the free-action cut's vetoed action against the pick, and the
 * full Read-Write Share's counted slot against what the ranking plays with the slot off.
 *
 *   ARGS="POOL=nrdb DEALS=1681,1781 CLASSES=zahya" npx vite-node scripts/runner-rework/cp2/o-overrides/trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const CLASSES = new Set((process.env.CLASSES ?? '').split(',').filter(Boolean));
const PER_DEAL = Number(process.env.PER_DEAL ?? 3);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = join(tmpdir(), `o-trace-${process.pid}`);
const OUT = process.env.OUT ?? join(root, '..', `o-trace-${process.pid}.txt`);
const lines: string[] = [];
const say = (s = '') => {
  lines.push(s);
  console.log(s);
};
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

type Patch = { file: string; at: string; to: string };
const H = (site: string, ...args: string[]) => `(globalThis as any).__ov?.(${[`'${site}'`, ...args].join(', ')});`;
const PLAY_PATCHES: Patch[] = [
  {
    file: 'ai/runner/core.ts',
    at: '  if (activePrompt(state)) return walkPromptStep(state, ctx.memory, ctx.wary, ctx.walkLine) ?? ctx.prompt(state);',
    to: `  if (activePrompt(state)) { const __s = walkPromptStep(state, ctx.memory, ctx.wary, ctx.walkLine); ${H('core:prompt', 'state', "__s ? 'walkStep' : 'chainPath'")} return __s ?? ctx.prompt(state); }`,
  },
  { file: 'ai/runner/core.ts', at: '  const full = ctx.counted(state, legal);', to: `  const full = (globalThis as any).__noCounted ? undefined : ctx.counted(state, legal);` },
  { file: 'ai/runner/core.ts', at: '  if (full) {', to: `  if (full) {\n    ${H('core:counted', 'state', "'rwsFull'", 'full')}` },
  { file: 'ai/runner/core.ts', at: '  if (pick.note) ctx.note(pick.action);', to: `  ${H('core:pick', 'state', "'pick'", 'pick.action', 'ranked')}\n  if (pick.note) ctx.note(pick.action);` },
  {
    file: 'ai/runnerAI.ts',
    at: '    if (!spendsClick && score <= RUNNER_TERMS.freeActionCut) return -Infinity; // free actions only when clearly good',
    to: `    if (!spendsClick && score <= RUNNER_TERMS.freeActionCut && !(globalThis as any).__noCut) { ${H('main:freeCut', 'state', "'x'", 'action', 'score')} return -Infinity; }`,
  },
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'access_order') {", to: `  if (prompt.kind === 'access_order') {\n    ${H('ta:accessOrder', 'state', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'discard') {", to: `  if (prompt.kind === 'discard') {\n    ${H('ta:discard', 'state', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: '    if (own) return { ...base, choice: own };', to: `    if (own) { ${H('ta:entry', 'state', 'side', 'prompt.source.cardCode')} return { ...base, choice: own }; }` },
];
// The eval tree: scoredAnswer exported, and each answer's score recorded
const EVAL_PATCHES: Patch[] = [
  { file: 'ai/prompts.ts', at: '\nfunction scoredAnswer(', to: '\nexport function scoredAnswer(' },
  {
    file: 'ai/prompts.ts',
    at: "      if (side === 'corp') s += freeRezSaving(state, after);\n      return s;\n    });",
    to: "      if (side === 'corp') s += freeRezSaving(state, after);\n      return s;\n    });\n    (globalThis as any).__sc?.push({ action, score, board: (globalThis as any).__cb });",
  },
  {
    file: 'ai/prompts.ts',
    at: "  const chain = followChain(prompt, state, action, after, side, memory, synergy, at, arrivalHow(state, side, at.depth === 0));",
    to: "  const chain = followChain(prompt, state, action, after, side, memory, synergy, at, arrivalHow(state, side, at.depth === 0));\n  if (at.depth === 0) (globalThis as any).__cb = chain.board;",
  },
];
function makeTree(name: string, patches: Patch[]): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const { file, at, to } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    // 3a: sites O deleted (the free-action cut, discard, access order) no longer match; skipped, named
    if (text.split(at).length !== 2) {
      if (name === 'play' && !file.endsWith('core.ts')) {
        console.log(`(skipped: ${file}: ${at.slice(0, 60)})`);
        continue;
      }
      throw new Error(`${name}: patch does not match once in ${file}: ${at.slice(0, 80)}`);
    }
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}
async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  for (const p of files) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  return mods;
}
const clearOf = (hv: any, ev: any, vm: any, iv: any) => () => {
  hv.clearHandCaches();
  ev.clearDamageThreats();
  vm.clearBuildTargets?.();
  iv.clearDeckShares?.();
  vm.valueLoops?.clear();
};
let S: any;
let E: any;

// ------------------------------------------------------------------------------------------------ board text
const title = (st: any, id: string) => {
  const c = S.core.findCardAnywhere(st, id);
  return c ? S.core.cardDef(c).title : id;
};
const t = (c: any) => S.core.cardDef(c).title;
function board(st: any): string {
  const r = st.runner;
  const rig = [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources].map((c: any) => {
    const tok = Object.entries(c.tokens ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}${v}`).join(',');
    const hosted = c.hostedCards?.length ? ` hosts${c.hostedCards.length}` : '';
    return `${t(c)}${tok ? `[${tok}]` : ''}${hosted}`;
  });
  const servers = Object.values(st.corp.servers).map((s: any) => {
    const ice = s.ice.map((c: any) => `${t(c)}${c.isRezzed ? '' : '(u)'}`).join('>');
    const rootc = s.root.map((c: any) => `${t(c)}${c.isRezzed || c.faceUp ? '' : '(u)'}${c.advancementCounters ? `+${c.advancementCounters}` : ''}`).join(',');
    return `${s.id}{${ice || '-'}${rootc ? ` | ${rootc}` : ''}}`;
  });
  return [
    `  T${st.turnNumber} ${st.activePlayer} | R: ${r.clicks}clk ${r.credits}c tags${r.tags} pts${r.scoreArea.reduce((n: number, a: any) => n + (S.core.cardDef(a).agenda_points ?? 0), 0)} stack${r.stack.length} heap${r.heap.length} hand${r.grip.length}/${r.handSizeLimit}`,
    `  grip: ${r.grip.map(t).join(', ') || '-'}`,
    `  rig: ${rig.join(', ') || '-'}`,
    `  C: ${st.corp.credits}c pts${st.corp.scoreArea.reduce((n: number, a: any) => n + (S.core.cardDef(a).agenda_points ?? 0), 0)} hq${st.corp.hq.length} rd${st.corp.rd.length} | ${servers.join(' ')}`,
    st.activeRun ? `  run: ${st.activeRun.server} phase ${st.activeRun.phase} pos ${st.activeRun.position}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
function promptText(st: any, p: any): string {
  const src = 'source' in p ? `${S.core.cardDef({ cardCode: p.source.cardCode }).title}/${p.source.step}` : p.kind;
  const opts = p.options ? ` options ${p.options.map((o: any) => o.id).join('|')}` : '';
  const cands = p.candidateIds ? ` candidates ${p.candidateIds.map((id: string) => title(st, id)).join(', ')} (min ${p.min} max ${p.max})` : '';
  const data = p.source?.data ? ` data ${JSON.stringify(p.source.data)}` : '';
  return `  prompt ${p.kind} ${src}${opts}${cands}${data}${p.count ? ` count ${p.count}` : ''}`;
}
function ans(st: any, a: any): string {
  const c = a?.choice;
  if (!c) return a ? `${a.type}${a.cardInstanceId ? ` ${title(st, a.cardInstanceId)}` : ''}${a.targetServerId ? ` ${a.targetServerId}` : ''}` : 'none';
  if (c.cardInstanceIds) return `[${c.cardInstanceIds.map((id: string) => title(st, id)).join(', ')}]`;
  if (c.optionId) return c.optionId.startsWith('root:') ? `${c.optionId}=${title(st, c.optionId.slice(5))}` : c.optionId;
  return JSON.stringify(c);
}

// ------------------------------------------------------------------------------------------------ hooks
interface Top {
  state: any;
  promptId: string | null;
  hits: { site: string; args: any[] }[];
}
let TOP: Top | null = null;
const PROMPT_SITES = new Set(['ta:accessOrder', 'ta:discard', 'ta:entry']);
(globalThis as any).__ov = (site: string, state: any, ...args: any[]) => {
  if (PROMPT_SITES.has(site) && args[0] !== 'runner') return;
  if (!TOP) return;
  if (PROMPT_SITES.has(site)) {
    if (TOP.promptId === null || state.pendingPrompts?.[0]?.id !== TOP.promptId) return;
    TOP.hits.push({ site, args });
    return;
  }
  if (state === TOP.state) TOP.hits.push({ site, args });
};

const asRunner = <T>(b: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(b, 'runner', fn));
const same = (a: any, b: any) => {
  const norm = (x: any) => {
    const c = x?.choice ?? x;
    if (c?.cardInstanceIds) return JSON.stringify({ ...c, cardInstanceIds: [...c.cardInstanceIds].sort() });
    return JSON.stringify(c);
  };
  return norm(a) === norm(b);
};
function chainWithout(s: any, memory: Map<string, string>, synergy: boolean) {
  return asRunner(s, () => {
    const view = E.tp.runnerDecisionView(s, memory);
    const ports = { view, slots: (x: any) => E.reply.runnerUnknownSlots(x, memory), memory, synergy, answer: (x: any) => E.prompts.answerPrompt(x, 'runner', memory, synergy) };
    const hv = E.rprompt.honestPromptView(s, ports).view;
    const p = E.core.activePrompt(hv);
    (globalThis as any).__sc = [];
    const a = E.prompts.withChainWork(hv, (at: any) => E.prompts.scoredAnswer(hv, 'runner', p, memory, synergy, at));
    const scores = (globalThis as any).__sc as { action: any; score: number }[];
    (globalThis as any).__sc = undefined;
    return { action: a, scores, hv };
  });
}

/** R-174: the answer a line asked from the run's start would give at this prompt (the run's riders; the run's own click not charged again). */
function heldAnswer(s: any, memory: Map<string, string>, synergy: boolean): any {
  return asRunner(s, () => {
    const view = E.tp.runnerDecisionView(s, memory);
    const run = view.activeRun;
    const wary = synergy && E.synergy.tuning.wary;
    const options = E.inRun.inRunOptions(view, memory, wary);
    const pre = { ...view, activeRun: null, pendingPrompts: [], runsThisTurn: view.runsThisTurn.slice(0, -1), runner: { ...view.runner, clicks: view.runner.clicks + 1 } };
    const a = E.runLine.runLine(pre, run.server, options);
    if (a.refused) return `refused ${a.refused}`;
    const t = E.translate.translate(s, E.core.getLegalActions(s, 'runner'), { line: a.line, rig: a.rig, plans: a.plans });
    return { action: t?.action, first: a.first, worth: a.worth };
  });
}

const CLASS_OF = (site: string, args: any[]): string | null => {
  if (site === 'ta:accessOrder') return 'accessOrder';
  if (site === 'ta:discard') return 'discard';
  if (site === 'ta:entry') return ({ '30010': 'zahya', '30019': 'tao', '36022': 'rws', '34078': 'alarm', '36014': 'rotary', '34093': 'mary', '34001': 'strikeFund' } as any)[args[1]] ?? `entry${args[1]}`;
  return null;
};
const want = (cls: string) => !CLASSES.size || CLASSES.has(cls);

interface Ctx {
  pool: string;
  seed: string | number;
  agents: any;
  g: any;
  shown: Record<string, number>;
  zahya: { T: number; credits: number; answer: string; clicks: number }[];
  lastMain?: string;
}

function readDecision(c: Ctx, before: any, played: any, hits: { site: string; args: any[] }[]) {
  const prompt = S.core.activePrompt(before);
  const memory: Map<string, string> = new Map(c.agents.runner.knownCards?.() ?? []);
  const synergy = !!c.agents.runner.synergy;
  if (prompt) {
    if ('source' in prompt && prompt.source.cardCode === '30010') c.zahya.push({ T: before.turnNumber, credits: Number(prompt.source.data?.credits), answer: played?.choice?.optionId, clicks: before.runner.clicks });
    const how = hits.find(h => h.site === 'core:prompt')?.args[0];
    if ('source' in prompt && prompt.source.cardCode === '35033' && prompt.source.step === 'trash' && want('knick')) {
      const k = `knick:${how}:${c.lastMain}`;
      (c as any).knick = { ...((c as any).knick ?? {}), [k]: (((c as any).knick ?? {})[k] ?? 0) + 1 };
      if (how === 'chainPath' && (c.shown.knick = (c.shown.knick ?? 0) + 1) <= PER_DEAL) {
        say(`### knick ${c.pool} ${c.seed} T${before.turnNumber} run began by: ${c.lastMain} | held line key: ${c.agents.runner.walkLine?.last?.key ?? 'none'} (this run ${before.turnNumber}|${before.runsThisTurn.length}|${before.activeRun?.server})`);
        say(board(before));
        say(promptText(before, prompt));
        say(`  played: ${ans(before, played)}`);
        const w = chainWithout(before, memory, synergy);
        say(`  chain scores: ${w.scores.map(x => `${ans(before, x.action)}=${x.score.toFixed(2)}`).join('  ')}`);
        const h = heldAnswer(before, memory, synergy);
        say(`  line held from the run's start: ${typeof h === 'string' ? h : `${ans(before, h.action)} (first step ${h.first}, worth ${h.worth.toFixed(2)})`}`);
        say();
      }
    }
    const ids: string[] = prompt.kind === 'effect_choice' ? prompt.options.map((o: any) => o.id) : [];
    if (ids.some(id => before.corp.servers[id]) && ids.some(id => !before.corp.servers[id]) && want('runAsk')) {
      const w = chainWithout(before, memory, synergy);
      say(`### runAsk ${c.pool} ${c.seed} T${before.turnNumber} ${promptText(before, prompt).trim()} | played ${ans(before, played)} (${how}; ${hits.find(h => PROMPT_SITES.has(h.site))?.site ?? 'no entry'}) | chain scores: ${w.scores.map(x => `${ans(before, x.action)}=${x.score.toFixed(3)}`).join('  ')}`);
      for (const x of w.scores) {
        const b: any = x.board;
        say(`    ${ans(before, x.action)} chain end: ${b?.activeRun ? `run ${b.activeRun.server} phase ${b.activeRun.phase}` : 'no run'} prompt ${b ? (S.core.activePrompt(b)?.kind ?? '-') : '?'}`);
      }
      say(board(before));
      say();
    }
    if ('source' in prompt && prompt.source.cardCode === '34078' && want('alarmAll')) {
      const w = chainWithout(before, memory, synergy);
      say(`### alarm ${c.pool} ${c.seed} T${before.turnNumber} played ${ans(before, played)} (${hits.find(h => PROMPT_SITES.has(h.site))?.site ?? 'no entry'}) | chain: ${ans(before, w.action)} | chain scores: ${w.scores.map(x => `${ans(before, x.action)}=${x.score.toFixed(3)}`).join('  ')}`);
      if (process.env.BOARDS) for (const x of w.scores) {
        const b: any = x.board;
        say(`    ${ans(before, x.action)} chain end: ${b?.activeRun ? `run ${b.activeRun.server} phase ${b.activeRun.phase}` : 'no run'} prompt ${b ? (S.core.activePrompt(b)?.kind ?? '-') : '?'} clicks ${b?.runner.clicks}`);
        if (b && process.env.DIAG) asRunner(before, () => {
          const ev = E.evaluate, fx = E.fx;
          const r = (k: string, v: number) => `${k}=${v.toFixed(3)}`;
          say(`      ${[r('evaluate', ev.evaluate(b, 'runner')), r('Rside', ev.sideStrength(b, 'runner', 'runner')), r('Cside', ev.sideStrength(b, 'corp', 'runner')), r('handClicks', ev.handAndClicks(b, 'runner', 'runner')), r('rig', ev.runnerRigValue(b)), r('lifeGrip', fx.lifeGrip(b)), r('tags', ev.tagsWorth(b, 'runner')), r('corpBoard', ev.corpBoardValue(b, 'runner')), r('score-eval', x.score - ev.evaluate(b, 'runner'))].join(' ')} grip ${b.runner.grip.length} credits ${b.runner.credits} corpC ${b.corp.credits}`);
        });
      }
      say(board(before));
      say();
    }
    const ta = hits.find(h => PROMPT_SITES.has(h.site));
    if (how !== 'chainPath' || !ta) return;
    const cls = CLASS_OF(ta.site, ta.args);
    if (!cls || !want(cls)) return;
    const w = chainWithout(before, memory, synergy);
    if (same(w.action, played)) return;
    if ((c.shown[cls] = (c.shown[cls] ?? 0) + 1) > PER_DEAL) return;
    say(`### ${cls} ${c.pool} ${c.seed} T${before.turnNumber}`);
    say(board(before));
    say(promptText(before, prompt));
    say(`  PLAYED (override): ${ans(before, played)}   CHAIN: ${ans(before, w.action)}`);
    say(`  chain scores: ${w.scores.map(x => `${ans(before, x.action)}=${x.score.toFixed(2)}`).join('  ')}`);
    if (process.env.BOARDS) for (const x of w.scores) {
      const b: any = x.board;
      const run = b?.activeRun;
      say(`    ${ans(before, x.action)} chain end: ${run ? `run ${run.server} phase ${run.phase} breached ${!!run.breached} zoneLeft ${run.breach?.zoneLeft} chosen ${run.breach?.chosen?.map((id: string) => title(b, id)).join('+')} extra ${run.extraAccesses}` : 'no run'} tags ${b?.runner.tags} pts ${b?.runner.scoreArea.length} prompt ${b ? (S.core.activePrompt(b)?.kind ?? '-') : '?'} heapC ${b?.corp.archives.faceUp.length}`);
    }
    if (cls === 'discard') {
      const keeps = before.runner.grip.map((x: any) => `${t(x)}=${(E.evaluate.keepValue(before, x) + (synergy ? E.synergy.keepBonus(before, x) : 0)).toFixed(2)}`);
      say(`  keep: ${keeps.join(', ')}`);
    }
    say();
    return;
  }
  if (before.activeRun) return;
  c.lastMain = played ? `${played.type}${played.cardInstanceId ? ':' + title(before, played.cardInstanceId) : ''}${played.targetServerId ? ':' + played.targetServerId : ''}` : '?';
  // The free-action cut: the vetoed action that would rank above the pick
  const cuts = hits.filter(h => h.site === 'main:freeCut');
  const pick = hits.find(h => h.site === 'core:pick');
  if (cuts.length && want('freeCut')) {
    const ranked = pick?.args[2] as { action: any; score: number }[] | undefined;
    const top = ranked?.[0]?.score ?? -Infinity;
    const best = cuts.reduce((m, h) => (h.args[2] > m.args[2] ? h : m));
    if (best.args[2] > top && (c.shown.freeCut = (c.shown.freeCut ?? 0) + 1) <= PER_DEAL) {
      say(`### freeCut ${c.pool} ${c.seed} T${before.turnNumber}`);
      say(board(before));
      say(`  vetoed: ${ans(before, best.args[1])} score ${best.args[2].toFixed(2)} | ranking top ${ranked?.[0] ? ans(before, ranked[0].action) : '-'} ${top.toFixed(2)} | played ${ans(before, played)}`);
      say(`  ranked: ${(ranked ?? []).slice(0, 5).map(x => `${ans(before, x.action)}=${x.score.toFixed(2)}`).join('  ')}`);
      const alt = askWith(c, before, '__noCut');
      say(`  with the cut off, the agent plays: ${ans(before, alt)}`);
      say();
    }
  }
  const counted = hits.find(h => h.site === 'core:counted');
  if (counted && want('rwsFull') && (c.shown.rwsFull = (c.shown.rwsFull ?? 0) + 1) <= PER_DEAL) {
    say(`### rwsFull ${c.pool} ${c.seed} T${before.turnNumber}`);
    say(board(before));
    const rws = before.runner.rig.programs.find((p: any) => p.cardCode === '36022');
    say(`  hosted: ${(rws?.hostedCards ?? []).map(t).join(', ')} | played ${ans(before, played)}`);
    const alt = askWith(c, before, '__noCounted');
    say(`  with the slot off, the agent plays: ${ans(before, alt)}`);
    const rank = pick?.args[2];
    if (rank) say(`  ranked: ${rank.slice(0, 5).map((x: any) => `${ans(before, x.action)}=${x.score.toFixed(2)}`).join('  ')}`);
    say();
  }
}
/** The agent's answer on a copy with a switch on: a fresh agent of the same kind (its memory copied), so the game's agent is untouched. */
function askWith(c: Ctx, before: any, flag: string): any {
  const agent = S.createAgent('runner', 'normal');
  try {
    for (const [k, v] of c.agents.runner.knownCards?.() ?? []) (agent as any).memory?.set?.(k, v);
  } catch {
    /* memory copy is best effort */
  }
  (globalThis as any)[flag] = true;
  const saved = TOP;
  TOP = null;
  try {
    return agent.chooseAction(structuredClone(before));
  } catch (e) {
    return { type: `error ${(e as Error).message.slice(0, 60)}` };
  } finally {
    (globalThis as any)[flag] = false;
    TOP = saved;
  }
}

function stepRead(c: Ctx, g: any): boolean {
  const s = g.state;
  const side = S.core.actingSide(s);
  if (!side) return false;
  const w = s.priority;
  const runnerDecides = side === 'runner' && !(s.pendingPrompts.length === 0 && w && w.holder !== s.activePlayer);
  if (!runnerDecides) return g.step();
  TOP = { state: s, promptId: S.core.activePrompt(s)?.id ?? null, hits: [] };
  let ok: boolean;
  try {
    ok = g.step();
  } finally {
    const top = TOP;
    TOP = null;
    if (top) readDecision(c, s, g.last, top.hits);
  }
  return ok;
}

function zahyaSummary(c: Ctx) {
  if (!c.zahya.length || !want('zahya')) return;
  const byT = new Map<number, typeof c.zahya>();
  for (const z of c.zahya) byT.set(z.T, [...(byT.get(z.T) ?? []), z]);
  say(`### zahya-turns ${c.pool} ${c.seed}: ${[...byT].map(([T, zs]) => `T${T}: ${zs.map(z => `${z.credits}c@${z.clicks}clk->${z.answer}`).join(' ')}`).join(' | ')}`);
  say();
}

function playDeal(pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) {
  S.clear();
  E.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, cd, rd)), agents);
  const c: Ctx = { pool, seed: d.seed, agents, g, shown: {}, zahya: [] };
  say(`## deal ${pool} ${d.seed}: ${d.runnerDeck} vs ${d.corpDeck}`);
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) if (!stepRead(c, g)) break;
  zahyaSummary(c);
  if ((c as any).knick) say(`### knick-paths ${pool} ${d.seed}: ${JSON.stringify((c as any).knick)}`);
  say(`## end ${pool} ${d.seed}: winner ${g.state.winner} T${g.state.turnNumber}\n`);
}
function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  const src = file.split('/').pop()!.replace(/\.json$/, '');
  S.clear();
  E.clear();
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : S.core.createInitialGameState(S.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const c: Ctx = { pool: 'human', seed: src, agents, g: null, shown: {}, zahya: [] };
  say(`## human ${src}`);
  for (const move of r.moves as any[]) {
    const as = { ...s, stops: { corp: 'ai', runner: 'ai' } };
    if (S.core.actingSide(as) === 'runner' && !as.winner) {
      const w = as.priority;
      if (!(as.pendingPrompts.length === 0 && w && w.holder !== as.activePlayer)) {
        try {
          stepRead(c, new S.GameRunner(structuredClone(as), agents));
        } catch {
          /* ask error */
        }
      }
    }
    try {
      s = S.core.executeAction(s, move);
    } catch {
      break;
    }
  }
  if ((c as any).knick) say(`### knick-paths human ${src}: ${JSON.stringify((c as any).knick)}`);
  say(`## end human ${src}\n`);
}

async function main() {
  const pdir = makeTree('play', PLAY_PATCHES);
  const edir = makeTree('eval', EVAL_PATCHES);
  {
    const [ai, po, core, decks, hv, ev, vm, iv] = await load(pdir, ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const files = ['ai/index.ts', 'core/index.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'ai/runnerReply.ts', 'ai/runner/prompt.ts', 'ai/evaluate.ts', 'ai/synergy.ts', 'ai/runner/inRun.ts', 'ai/runner/runLine.ts', 'ai/runner/walkTranslate.ts'];
    const [, core, tp, hv, prompts, vm, pricing, ev, iv, reply, rprompt, evaluate, synergy, inRun, runLine, translate] = await load(edir, files);
    E = { core, tp, hv, prompts, vm, pricing, reply, rprompt, evaluate, synergy, inRun, runLine, translate, fx: ev, clear: clearOf(hv, ev, vm, iv) };
  }
  for (const pool of POOLS) {
    if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f.replace(/\.json$/, ''))) playHuman(join(hd, f));
      continue;
    }
    const recs = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) {
      try {
        playDeal(pool, d);
      } catch (e) {
        say(`!! error ${pool} ${d.seed}: ${(e as Error).stack?.slice(0, 400)}`);
      }
    }
  }
  writeFileSync(OUT, lines.join('\n'));
  rmSync(root, { recursive: true, force: true });
}
main();
