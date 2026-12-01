/**
 * R-C1 CP2 O (brief runner-rework/briefs/rc1-cp2-o-overrides.md rev 1b, bars 1 and 2): the Runner's override sites
 * counted on the O branch, from the R-166/L-48 count (scripts/runner-rework/cp2/r166-overrides/count.ts at 075e846),
 * its hooks moved to the branch's lines. Every hook fires where it is reached, in every context: `all:` rows by site,
 * and `ctx:<context>:<site>` rows for the run sites and the override sites by the innermost caller (`reply` the Corp's
 * Runner reply sample, runnerReply.ts; `search` Hard's playouts, search.ts; `rollout` a planner playout, turnPlanner.ts or
 * `oracle`; `hold` the Corp's hold count, corp/hold.ts; `played` the decision being played on its own state; `top` any other
 * call outside those files, inside a played decision or the Corp's).
 * B1 (rev 1 S7): `walk:serverContinue` is the walk answering its own refusal at a no-toll server approach; runAction's
 * fires (`core:run` runAction or legal0) must be 0 in every context before its encounter code goes.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/cp2-o/count.ts -- POOL=batch,nrdb,human,hard
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/runner-rework/cp2-o/count.ts
 *   sum: node scripts/runner-rework/cp2-o/sum.mjs <dir of shard .txt files>
 * POOL=hard: HARD_DEALS deals of the batch records with Hard on both sides (samples SAMPLES_HARD, seed 1).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const NOPATCH = process.env.NOPATCH === '1';
const SAMPLES = Number(process.env.SAMPLES ?? 15);
const HARD_DEALS = Number(process.env.HARD_DEALS ?? 12);
const SAMPLES_HARD = Number(process.env.SAMPLES_HARD ?? 3);
const root = process.env.TROOT ?? join(tmpdir(), `o-ov-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

const BAKER = '36015';
const KNICKKNACK = '35033';
const SHRED = '35005';

// ---------------------------------------------------------------------------------------------------------------- trees
type Patch = { file: string; at: string; to: string };
const H = (site: string, ...args: string[]) => `(globalThis as any).__ov?.(${[`'${site}'`, ...args].join(', ')});`;
const PLAY_PATCHES: Patch[] = [
  // runner/core.ts: the prompt (walk step or chain), the run (walk, runAction F142, legal[0]), the counted slot, the pick
  {
    file: 'ai/runner/core.ts',
    at: '  if (activePrompt(state)) return walkPromptStep(state, ctx.memory, ctx.wary, ctx.walkLine) ?? ctx.prompt(state);',
    to: `  if (activePrompt(state)) { const __s = walkPromptStep(state, ctx.memory, ctx.wary, ctx.walkLine); ${H('core:prompt', 'state', "__s ? 'walkStep' : 'chainPath'")} return __s ?? ctx.prompt(state); }`,
  },
  {
    file: 'ai/runner/core.ts',
    at: '  if (state.activeRun) return walkRunAction(state, legal, ctx.memory, ctx.wary, ctx.walkLine) ?? runAction(state, legal) ?? legal[0];',
    to: `  if (state.activeRun) { const __w = walkRunAction(state, legal, ctx.memory, ctx.wary, ctx.walkLine); if (__w) { ${H('core:run', 'state', "'walk'")} return __w; } const __r = runAction(state, legal); ${H('core:run', 'state', "__r ? 'runAction' : 'legal0'", '__r ?? legal[0]')} return __r ?? legal[0]; }`,
  },
  { file: 'ai/runner/core.ts', at: '  if (full) {', to: `  if (full) {\n    ${H('core:counted', 'state', "'rwsFull'", 'full')}` },
  { file: 'ai/runner/core.ts', at: '  if (pick.note) ctx.note(pick.action);', to: `  ${H('core:pick', 'state', "ranked[0]?.score > -Infinity ? 'ranked' : 'noRanked'", 'pick.action', 'ranked')}\n  if (pick.note) ctx.note(pick.action);` },
  // runnerAI.ts: the loop guard and the free-action cut (vetoes in scoreMain); the ranking's rows
  { file: 'ai/runnerAI.ts', at: '    if (!spendsClick && this.freeActions.exhausted) return -Infinity;', to: `    if (!spendsClick && this.freeActions.exhausted) { ${H('main:loopGuard', 'state', "'x'", 'action')} return -Infinity; }` },
  { file: 'ai/runnerAI.ts', at: '    if (!spendsClick && score <= 0) return -Infinity;', to: `    if (!spendsClick && score <= 0) { ${H('main:freeCut', 'state', "'x'", 'action', 'score')} return -Infinity; }` },
  // runner/prompt.ts: the honest view's paths (real state)
  { file: 'ai/runner/prompt.ts', at: "  if (todayPathKind(state)) return { action: todaysAnswer(state, ports), path: 'today' };", to: `  if (todayPathKind(state)) { ${H('view:path', 'state', "'today'")} return { action: todaysAnswer(state, ports), path: 'today' }; }` },
  { file: 'ai/runner/prompt.ts', at: "  if (isLegalAction(state, action)) return { action, path: 'view' };", to: `  if (isLegalAction(state, action)) { ${H('view:path', 'state', "'view'")} return { action, path: 'view' }; }` },
  { file: 'ai/runner/prompt.ts', at: "  if (best) return { action: best, path: 'again' };", to: `  if (best) { ${H('view:path', 'state', "'again'")} return { action: best, path: 'again' }; }` },
  { file: 'ai/runner/prompt.ts', at: "  return { action: first ?? action, path: 'last' };", to: `  ${H('view:path', 'state', "'last'")}\n  return { action: first ?? action, path: 'last' };` },
  // runner/inRun.ts: the walk refused, or its step had no legal action (a fact gap)
  { file: 'ai/runner/inRun.ts', at: "    note(go ? 'serverContinue' : 'refused');", to: `    note(go ? 'serverContinue' : 'refused');\n    if (go) ${H('walk:serverContinue', 'state', "'x'")}\n    else ${H('walk:refused', 'state', 'String(a.refused)')}` },
  { file: 'ai/runner/inRun.ts', at: "  if (!t) note('gaps');", to: `  if (!t) { note('gaps'); ${H('walk:gap', 'state', "'x'")} }` },
  // prompts.ts todayAnswer: each branch (the hook reads side and the prompt's card)
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'mulligan') {", to: `  if (prompt.kind === 'mulligan') {\n    ${H('ta:mulligan', 'state', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: '  if (prompt.kind === \'effect_choice\' && isPsiStep(prompt.source.step)) {', to: `  if (prompt.kind === 'effect_choice' && isPsiStep(prompt.source.step)) {\n    ${H('ta:psi', 'state', 'side', 'prompt.source.cardCode')}` },
  {
    file: 'ai/prompts.ts',
    at: "  if (side === 'runner' && prompt.kind === 'effect_choice' && prompt.source.step === 'prevent_damage') {",
    to: `  if (side === 'runner' && prompt.kind === 'effect_choice' && prompt.source.step === 'prevent_damage') {\n    ${H('ta:airbladeX', 'state', 'side', 'prompt.source.cardCode')}`,
  },
  { file: 'ai/prompts.ts', at: "  if (prompt.kind === 'discard' && side === 'corp') {", to: `  if (prompt.kind === 'discard' && side === 'corp') {\n    ${H('ta:discard', 'state', 'side', "''")}` },
  { file: 'ai/prompts.ts', at: "  if (servers && prompt.kind === 'effect_choice') {", to: `  if (servers && prompt.kind === 'effect_choice') {\n    ${H('ta:runServer', 'state', 'side', 'prompt.source.cardCode')}` },
  { file: 'ai/prompts.ts', at: '    if (own) return { ...base, choice: own };', to: `    if (own) { ${H('ta:entry', 'state', 'side', 'prompt.source.cardCode')} return { ...base, choice: own }; }` },
  {
    file: 'ai/prompts.ts',
    at: "  if (prompt.kind === 'effect_cards' && prompt.max - prompt.min >= 2 && prompt.candidateIds.length > 4) {",
    to: `  if (prompt.kind === 'effect_cards' && prompt.max - prompt.min >= 2 && prompt.candidateIds.length > 4) {\n    ${H('ta:greedy', 'state', 'side', "'source' in prompt ? prompt.source.cardCode : ''")}`,
  },
  {
    file: 'ai/prompts.ts',
    at: '  return scoredAnswer(state, side, prompt, memory, synergy, at) ?? promptAnswers(state, side, synergy)[0];',
    to: `  const __sa = scoredAnswer(state, side, prompt, memory, synergy, at);\n  ${H('ta:chain', 'state', 'side', "('source' in prompt ? prompt.source.cardCode : '') + (__sa ? '' : '|none')")}\n  return __sa ?? promptAnswers(state, side, synergy)[0];`,
  },
  { file: 'ai/prompts.ts', at: '  return best;\n}\n\n/**\n * F117 bar 7', to: `  if (bestScore === -Infinity && best) ${H('chain:noneScored', 'state', 'side', "'source' in prompt ? prompt.source.cardCode : ''")}\n  return best;\n}\n\n/**\n * F117 bar 7` },
  { file: 'ai/prompts.ts', at: "  if (illegalAnswerStats.on) illegalAnswerStats[legal ? 'replaced' : 'noLegal']++;", to: `  if (illegalAnswerStats.on) illegalAnswerStats[legal ? 'replaced' : 'noLegal']++;\n  ${H('net:x04b', 'state', 'side', "legal ? 'replaced' : 'noLegal'")}` },
];
const EVAL_PATCHES: Patch[] = [{ file: 'ai/prompts.ts', at: '\nfunction scoredAnswer(', to: '\nexport function scoredAnswer(' }];

function makeTree(name: string, patches: Patch[]): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const { file, at, to } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`${name} tree: the patch does not match once in ${file}: ${at.slice(0, 90)}`);
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}
async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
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

let S: any; // the play tree
let E: any; // the eval tree

// ---------------------------------------------------------------------------------------------------------------- rows
const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];
const kept: Record<string, number> = {};
function sample(cls: string, x: Record<string, unknown>) {
  const n = (kept[cls] = (kept[cls] ?? 0) + 1);
  if (n <= SAMPLES) samples.push({ cls, ...x });
}

/** The decision being played: its state (the object the agent is handed), and the sites hit for it. */
interface Top {
  state: any;
  promptId: string | null;
  hits: { site: string; args: any[] }[];
}
let TOP: Top | null = null;
const PROMPT_SITES = new Set(['ta:mulligan', 'ta:psi', 'ta:airbladeX', 'ta:accessOrder', 'ta:discard', 'ta:runServer', 'ta:entry', 'ta:greedy', 'ta:chain', 'chain:noneScored', 'net:x04b']);
/** The innermost caller of a hook (its stack's first frame in one of these files), or `played`. */
const CONTEXTS: [string, RegExp][] = [
  ['reply', /ai[\\/]runnerReply\.ts/],
  ['hold', /ai[\\/]corp[\\/]hold\.ts/],
  ['oracle', /ai[\\/]oracle\.ts/],
  ['search', /ai[\\/]search\.ts/],
  ['rollout', /ai[\\/]turnPlanner\.ts/],
];
Error.stackTraceLimit = 400;
function contextOf(): string {
  const frames = (new Error().stack ?? '').split('\n').slice(3);
  for (const f of frames) {
    // the oracle's playout is built in runnerReply.ts (setOraclePlayout, its line 18) and asked from oracle.ts
    if (/ai[\\/]runnerReply\.ts:18:/.test(f)) continue;
    for (const [name, re] of CONTEXTS) if (re.test(f)) return name;
  }
  return 'top';
}
const CTX_SITES = new Set(['core:run', 'walk:serverContinue', 'walk:refused', 'walk:gap', 'core:counted', 'main:freeCut', 'ta:psi', 'ta:airbladeX', 'ta:discard', 'ta:entry', 'ta:greedy', 'ta:mulligan']);
(globalThis as any).__ov = (site: string, state: any, ...args: any[]) => {
  const side = PROMPT_SITES.has(site) ? args[0] : 'runner';
  if (side !== 'runner') return;
  bump(`all:${site}`);
  if (CTX_SITES.has(site)) {
    const what = site === 'core:run' ? `:${args[0]}` : site === 'ta:entry' ? `:${args[1]}` : site === 'walk:refused' ? `:${args[0]}` : '';
    bump(`ctx:${state === TOP?.state ? 'played' : contextOf()}:${site}${what}`);
  }
  if (!TOP) return;
  if (PROMPT_SITES.has(site)) {
    // Asked on the honest view (another object): the played prompt is the one with the decision's prompt id
    if (TOP.promptId === null || state.pendingPrompts?.[0]?.id !== TOP.promptId) return;
    TOP.hits.push({ site, args });
    return;
  }
  if (state === TOP.state) TOP.hits.push({ site, args });
};

// ---------------------------------------------------------------------------------------------------------------- side asks
const asRunner = <T>(board: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(board, 'runner', fn));
const same = (a: any, b: any) => {
  if (!a || !b) return false;
  const norm = (x: any) => {
    const c = x.choice ?? x;
    if (c.cardInstanceIds) return JSON.stringify({ ...c, cardInstanceIds: [...c.cardInstanceIds].sort() });
    return JSON.stringify(c);
  };
  return a.type === b.type && norm(a) === norm(b);
};
const choiceOf = (a: any) => (a?.choice ? JSON.stringify(a.choice) : JSON.stringify(a ?? null));

/** The honest view the deciding Runner's chain answers on (runnerAI.ts promptAnswer, runner/prompt.ts), on the eval tree. */
function honestView(s: any, memory: Map<string, string>, synergy: boolean): any {
  const view = E.tp.runnerDecisionView(s, memory);
  const ports = { view, slots: (x: any) => E.reply.runnerUnknownSlots(x, memory), memory, synergy, answer: (x: any) => E.prompts.answerPrompt(x, 'runner', memory, synergy) };
  return E.rprompt.honestPromptView(s, ports).view;
}
/** What answers without the override: the generic chain (scoredAnswer) on the honest view. */
function chainWithout(s: any, memory: Map<string, string>, synergy: boolean): { action: any; legal: boolean } {
  return asRunner(s, () => {
    const hv = honestView(s, memory, synergy);
    const p = E.core.activePrompt(hv);
    const a = E.prompts.withChainWork(hv, (at: any) => E.prompts.scoredAnswer(hv, 'runner', p, memory, synergy, at)) ?? E.prompts.promptAnswers(hv, 'runner', synergy)[0];
    return { action: a, legal: !!a && E.core.isLegalAction(s, a) };
  });
}

/** Baker's deleted hook (36015 at 18abcbb, cards/vantagePoint.ts), on the board the chain read (the honest view). */
function bakerHook(state: any, prompt: any, memory: Map<string, string>, synergy: boolean): string {
  const value = (id: string) => E.runs.serverValue(state, id, 0, memory, synergy && E.synergy.tuning.wary) - (id === 'archives' ? 0 : E.runs.spendCost(state, 1));
  const best = ['hq', 'rd'].sort((a, b) => value(b) - value(a))[0];
  const pick = value(best) > value('archives') ? best : 'no';
  return prompt.options.some((o: any) => o.id === pick) ? pick : `${pick}(not offered)`;
}
/** Knickknack O'Brian's deleted hook (35033 at 18abcbb, cards/elevation.ts), on the honest view. */
function knickHook(state: any, prompt: any): string[] {
  const C = E.core;
  const cards = prompt.candidateIds.map((id: string) => C.findCardAnywhere(state, id)).filter(Boolean);
  const rig = E.evaluate.runnerRigValue(state);
  const breaksRezzedIce = (breaker: any) => {
    const breaks = E.ice.breakerScript(breaker)?.breaks;
    if (!breaks) return false;
    return Object.values(state.corp.servers).some((server: any) => server.ice.some((ice: any) => ice.isRezzed && (breaks === 'any' || E.ice.iceSubtypes(ice, state).includes(breaks))));
  };
  const loss = (c: any) => {
    const { programs, hardware, resources } = state.runner.rig;
    const without = { programs: programs.filter((x: any) => x !== c), hardware: hardware.filter((x: any) => x !== c), resources: resources.filter((x: any) => x !== c) };
    const lost = rig - E.evaluate.runnerRigValue({ ...state, runner: { ...state.runner, rig: without } }) - E.cardPlans.principiaFuel(state, c);
    if (!E.ice.isIcebreaker(c)) return lost;
    const back = state.runner.grip.some((g: any) => g.cardCode === c.cardCode || g.cardCode === '35004');
    const reinstall = E.install.runnerInstallCost(state, c) + E.vm.CLICK;
    const needed = breaksRezzedIce(c);
    return Math.min(lost, back ? reinstall : Infinity) * (needed ? 1 : 0.5);
  };
  const spent = cards
    .map((c: any) => ({ c, net: loss(c) - 0.5 * ((C.cardDef(c).cost ?? 0) + E.vm.cardRate(state, 'runner', 'now')) }))
    .filter((x: any) => x.net < 0)
    .sort((a: any, b: any) => a.net - b.net);
  return spent[0] ? [spent[0].c.instanceId] : [];
}

// ---------------------------------------------------------------------------------------------------------------- per decision
interface Ctx {
  pool: string;
  seed: string | number;
  agents: any;
  moves: string[];
}

/** Read a played Runner decision: `before` the state handed in, `played` the action, `hits` the sites hit. */
function readDecision(c: Ctx, before: any, played: any, hits: { site: string; args: any[] }[]) {
  const P = (k: string, n = 1) => {
    bump(`${c.pool}:${k}`, n);
    bump(`*:${k}`, n);
  };
  const prompt = S.core.activePrompt(before);
  const memory: Map<string, string> = new Map(c.agents.runner.knownCards?.() ?? []);
  const synergy = !!c.agents.runner.synergy;
  const site = (name: string) => hits.find(h => h.site === name);
  P('decisions');
  if (prompt) {
    P('d:prompt');
    const how = site('core:prompt')?.args[0] ?? 'unseen';
    P(`prompt:${how}`);
    const ta = hits.find(h => h.site.startsWith('ta:'));
    if (how === 'chainPath') {
      const view = site('view:path')?.args[0];
      if (view) P(`view:${view}`);
      if (ta) {
        const tag = ta.site === 'ta:entry' ? `ta:entry:${ta.args[1]}` : ta.site === 'ta:chain' ? `ta:chain${String(ta.args[1]).endsWith('|none') ? ':none' : ''}` : ta.site;
        P(tag);
        // An override that fired in play: what the chain answers without it
        const override = ['ta:mulligan', 'ta:psi', 'ta:airbladeX', 'ta:accessOrder', 'ta:discard', 'ta:entry'].includes(ta.site);
        if (override) {
          try {
            const w = chainWithout(before, memory, synergy);
            const d = same(w.action, played) ? 'same' : 'differs';
            P(`${tag}:${d}`);
            if (!w.legal) P(`${tag}:withoutIllegal`);
            if (d === 'differs') sample(tag, { pool: c.pool, seed: c.seed, T: before.turnNumber, step: 'source' in prompt ? prompt.source.step : prompt.kind, played: choiceOf(played), without: choiceOf(w.action) });
          } catch (e) {
            P(`${tag}:askError`);
            if ((kept.askError = (kept.askError ?? 0) + 1) <= 3) out({ kind: 'askError', pool: c.pool, seed: c.seed, error: (e as Error).stack?.slice(0, 500) });
          }
        }
      } else P('ta:none');
      if (site('chain:noneScored')) P('chain:noneScored');
      const net = site('net:x04b');
      if (net) P(`net:x04b:${net.args[1]}`);
    }
    // Count 1: Baker's redirect, Knickknack's run-begin trash
    if ('source' in prompt && prompt.side === 'runner') {
      const code = prompt.source.cardCode;
      const step = prompt.source.step;
      if ((code === BAKER && step === 'redirect') || (code === KNICKKNACK && step === 'trash')) {
        const name = code === BAKER ? 'baker' : 'knick';
        P(`c1:${name}:prompts`);
        P(`c1:${name}:path:${how}`);
        try {
          const hookPick = asRunner(before, () => {
            const hv = honestView(before, memory, synergy);
            const hp = E.core.activePrompt(hv);
            return code === BAKER ? bakerHook(hv, hp, memory, synergy) : knickHook(hv, hp);
          });
          const playedPick = code === BAKER ? played?.choice?.optionId : [...(played?.choice?.cardInstanceIds ?? [])].sort();
          const d = JSON.stringify(code === BAKER ? hookPick : [...(hookPick as string[])].sort()) === JSON.stringify(playedPick) ? 'same' : 'differs';
          P(`c1:${name}:${d}`);
          const label = (ids: any) => (Array.isArray(ids) ? (ids.length ? ids.map((id: string) => S.core.cardDef(S.core.findCardAnywhere(before, id)).title).join('+') : 'none') : ids);
          P(`c1:${name}:played:${label(playedPick)}`.slice(0, 120));
          sample(`c1:${name}`, { pool: c.pool, seed: c.seed, T: before.turnNumber, server: before.activeRun?.server, how, played: label(playedPick), hook: label(hookPick), d, credits: before.runner.credits, offered: code === KNICKKNACK ? prompt.candidateIds.map((id: string) => S.core.cardDef(S.core.findCardAnywhere(before, id)).title) : prompt.options.map((o: any) => o.id) });
        } catch (e) {
          P(`c1:${name}:askError`);
          if ((kept.c1Error = (kept.c1Error ?? 0) + 1) <= 3) out({ kind: 'c1Error', pool: c.pool, seed: c.seed, error: (e as Error).stack?.slice(0, 500) });
        }
      }
    }
    return;
  }
  if (before.activeRun) {
    P('d:run');
    const r = site('core:run');
    const how = r?.args[0] ?? 'unseen';
    P(`run:${how}`);
    if (how !== 'walk') {
      const why = site('walk:refused') ? `refused:${site('walk:refused')!.args[0]}` : site('walk:gap') ? 'gap' : 'other';
      const a = r?.args[1];
      const phase = before.activeRun.phase;
      P(`run:${how}:${why}`);
      P(`run:${how}:${phase}:${a?.type ?? '-'}`);
      sample(`run:${how}:${why}`, { pool: c.pool, seed: c.seed, T: before.turnNumber, server: before.activeRun.server, phase, action: a?.type });
    }
    return;
  }
  P('d:main');
  if (site('core:counted')) P('main:counted:rwsFull');
  const pick = site('core:pick');
  if (pick?.args[0] === 'noRanked') P('main:noRanked');
  if (site('main:loopGuard')) P('main:loopGuard');
  const cuts = hits.filter(h => h.site === 'main:freeCut');
  if (cuts.length) {
    P('main:freeCut:decisions');
    P('main:freeCut:vetoes', cuts.length);
    const ranked = pick?.args[2] as { action: any; score: number }[] | undefined;
    const top = ranked?.[0]?.score ?? -Infinity;
    const best = cuts.reduce((m, h) => (h.args[2] > m.args[2] ? h : m));
    if (best.args[2] > top) {
      P('main:freeCut:wouldTop');
      sample('freeCut:wouldTop', { pool: c.pool, seed: c.seed, T: before.turnNumber, vetoed: best.args[1]?.type, code: cardOf(before, best.args[1]), score: best.args[2], top, played: played?.type });
    }
  }
  // Count 1's riders: Baker's ability (the `baker` rider) and Shred (the `shred` rider), opportunities and plays
  const legal = S.core.getLegalActions(before, 'runner');
  const baker = before.runner.rig.programs.find((x: any) => x.cardCode === BAKER);
  if (baker && legal.some((a: any) => a.type === 'USE_ABILITY' && a.cardInstanceId === baker.instanceId)) {
    P('c1:bakerRider:legal');
    if (played?.type === 'USE_ABILITY' && played.cardInstanceId === baker.instanceId) P('c1:bakerRider:played');
  }
  const shred = before.runner.grip.find((x: any) => x.cardCode === SHRED);
  if (shred && legal.some((a: any) => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === shred.instanceId)) {
    P('c1:shredRider:legal');
    if (played?.type === 'PLAY_OPERATION_OR_EVENT' && cardOf(before, played) === SHRED) P('c1:shredRider:played');
  }
}
const cardOf = (s: any, a: any) => {
  if (!a?.cardInstanceId) return '';
  return [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find((c: any) => c.instanceId === a.cardInstanceId)?.cardCode ?? '';
};

/** One Runner decision asked on `g` (its next step), read; returns false when the game is over. */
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

function playDeal(pool: string, d: Deal, level: 'normal' | 'hard' = 'normal') {
  S.clear();
  E.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const opts = level === 'hard' ? { samples: SAMPLES_HARD, seed: 1 } : {};
  const agents = { runner: S.createAgent('runner', level, opts), corp: S.createAgent('corp', level, opts) };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, cd, rd)), agents);
  const c: Ctx = { pool, seed: d.seed, agents, moves: [] };
  const before = { ...rows };
  const has = (code: string) => Object.keys(rd.cards).some(t => S.core.cardDef({ cardCode: code } as any)?.title === t);
  if (has(BAKER)) bump(`${pool}:c1:games:baker`);
  if (has(KNICKKNACK)) bump(`${pool}:c1:games:knick`);
  if (has(SHRED)) bump(`${pool}:c1:games:shred`);
  bump(`${pool}:games`);
  bump('*:games');
  let steps = 0;
  for (; steps < MAX_STEPS && !g.state.winner; steps++) {
    if (!stepRead(c, g)) break;
    c.moves.push(JSON.stringify(g.last));
    // Shred's own prompt (the Corp's: trash X from HQ or let the run go on)
    const p = S.core.activePrompt(g.state);
    if (p && 'source' in p && p.source.cardCode === SHRED && p.side === 'corp') bump(`${pool}:c1:shredRider:corpPrompt`);
  }
  const hash = createHash('sha1').update(c.moves.join('\n')).digest('hex').slice(0, 12);
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([k, v]) => v && !k.startsWith('*:') && !k.startsWith('all:') && !k.startsWith('ctx:')));
  out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, steps, hash, rows: delta });
}

function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const src = file.split('/').pop()!.replace(/\.json$/, '');
  S.clear();
  E.clear();
  let s: any;
  if (r.startsAt === 'state') s = structuredClone(r.state);
  else {
    s = S.core.createInitialGameState(S.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
  }
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const c: Ctx = { pool: 'human', seed: src, agents, moves: [] };
  const cards = r.config?.runnerDeck?.cards ?? {};
  const has = (code: string) => Object.keys(cards).some(t => S.core.cardDef({ cardCode: code } as any)?.title === t);
  if (has(BAKER)) bump('human:c1:games:baker');
  if (has(KNICKKNACK)) bump('human:c1:games:knick');
  if (has(SHRED)) bump('human:c1:games:shred');
  bump('human:games');
  bump('*:games');
  const before = { ...rows };
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    const as = { ...s, stops: { corp: 'ai', runner: 'ai' } };
    if (S.core.actingSide(as) === 'runner' && !as.winner) {
      const w = as.priority;
      const asks = !(as.pendingPrompts.length === 0 && w && w.holder !== as.activePlayer);
      if (asks) {
        try {
          const cg = new S.GameRunner(structuredClone(as), agents);
          stepRead(c, cg);
        } catch {
          bump('human:askError');
        }
      }
    }
    try {
      s = S.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
  }
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([k, v]) => v && !k.startsWith('*:') && !k.startsWith('all:') && !k.startsWith('ctx:')));
  out({ kind: 'deal', pool: 'human', seed: src, ai: r.config?.ai ?? null, T: s.turnNumber, winner: s.winner ?? null, stopped, rows: delta });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  const pdir = makeTree('play', NOPATCH ? [] : PLAY_PATCHES);
  const edir = makeTree('eval', EVAL_PATCHES);
  {
    const [ai, po, core, decks, hv, ev, vm, iv] = await load(pdir, ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const files = ['ai/index.ts', 'core/index.ts', 'ai/runs.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'ai/synergy.ts', 'ai/runnerReply.ts', 'ai/runner/prompt.ts', 'ai/evaluate.ts', 'ai/cardPlans.ts', 'core/engine/ice.ts', 'core/engine/actions/install.ts'];
    const [, core, runs, tp, hv, prompts, vm, pricing, ev, iv, synergy, reply, rprompt, evaluate, cardPlans, ice, install] = await load(edir, files);
    E = { core, runs, tp, hv, prompts, vm, pricing, synergy, reply, rprompt, evaluate, cardPlans, ice, install, clear: clearOf(hv, ev, vm, iv) };
  }
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'hard') {
      const recs: Deal[] = JSON.parse(readFileSync(RECORDS.batch, 'utf8'));
      for (const d of recs.slice(0, HARD_DEALS)) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f.replace(/\.json$/, ''))) sources.push({ pool, id: join(hd, f) });
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, nopatch: NOPATCH });
  for (const src of mine) {
    try {
      if (src.pool === 'human') playHuman(src.id as string);
      else playDeal(src.pool, src.id as Deal, src.pool === 'hard' ? 'hard' : 'normal');
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, rows, samples, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `o-ov-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
