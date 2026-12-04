/**
 * F201/F202 bar 1, lockstep (brief netrunner-ai/fixes/f201-f202/brief.md rev 1, section 4). Measurement only; nothing in
 * src. A copy of scripts/cleanup/lane6-c/lockstep.ts with its tags changed.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the base's own game;
 *   parent  PARENT's src (default BASE);
 *   tip     TIP's src (a full SHA; default this checkout's src), with the tag counters.
 * Every decision (chooseAction, either side) and every priority window is asked of both trees, with fresh agents carrying
 * the playing agent's fields, in a seeded order per board. A moved pick is tagged by what the tip read inside it, in order:
 *   'winNow'       winNow's bound counted an agenda's scoreProgress (Issuaq's counter on a score);
 *   'curve'        progress read a side whose winning score is not 7 (Issuaq's counters);
 *   'requirement'  advancementRequirement read a requirement other than the printed one (OD, FoI, Regulatory Capture);
 *   'tagUse'       Freedom of Information's tagUse was read;
 *   'other'        none of these (bar: 0; named by the prompt's card or the action type, `otherBy`).
 * Each deal says whether its Corp deck holds Issuaq's identity or one of the three agendas (`f20xDeck`): bar 1 is 0 moved
 * picks on the deals without, and only the four classes on the deals with.
 * Pools: batch and nrdb (the recorded deal sets), human (the fixtures), and 'parhelion': the Thule "HB SG+PH" and Issuaq
 * "Initialize Deck" Corp decks against every NRDB Runner deck, seeds 1..PH_SEEDS (the paired batch's decks).
 *
 *   ARGS="BASE=<full sha> POOL=nrdb DEALS=1001 MAX_STEPS=300" npx vite-node scripts/fixes/f201-f202/lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/fixes/f201-f202/lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,parhelion
 * Summed by scripts/fixes/f201-f202/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const sha = (x: string) => /^[0-9a-f]{40}$/.test(x);
if (!sha(BASE)) throw new Error('BASE=<full sha> is required');
const PARENT = process.env.PARENT || BASE;
const TIP = process.env.TIP ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f201-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';
type TreeName = 'play' | 'parent' | 'tip';
type Hits = { win: number; curve: number; req: number; tagUse: number };

/** A pick as text, a prompt's card list sorted (the same cards in another order are the same answer). */
const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

/** umirror-count.ts snapshot/copyFields: plain data cloned, class instances by their fields, functions skipped. */
type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}

/** GameRunner.step's window: the side not taking its turn holds priority, no prompt open. */
const isWindow = (s: GameState): boolean => s.pendingPrompts.length === 0 && !!s.priority && s.priority.holder !== s.activePlayer;
/** What a moved pick is about: the active prompt's card and step, or its kind, or the action's type. */
const aboutOf = (core: any, s: GameState, pick: string): string => {
  const p = core.activePrompt(s);
  if (p && 'source' in p) return `${p.source.cardCode}:${p.source.step ?? ''}`;
  if (p) return p.kind;
  try {
    return JSON.parse(pick)?.type ?? '?';
  } catch {
    return '?';
  }
};

/** cMain, cWin, cOther (Corp); rMain, rRun, rWin (Runner). */
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === 'window') return side === 'corp' ? 'cWin' : 'rWin';
  if (side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !core.activePrompt(s) && !s.turnStep ? 'cMain' : 'cOther';
  return s.activeRun ? 'rRun' : 'rMain';
}

// ------------------------------------------------------------------------------------------------ patches
type Patch = { file: string; from: string; to: string; optional?: boolean };
/** The tip's counters (globalThis.__f2t). */
const header = (g: string) => `const L6 = ((globalThis as any).${g} ??= { win: 0, curve: 0, req: 0, tagUse: 0 });\n`;
const TIP_TAGS: Patch[] = [
  {
    file: 'ai/winNow.ts',
    from: 'const scoreProgress = (state: GameState, agenda: CardInstance): number => CARDS[state.corp.identity.cardCode]?.scoreProgress?.(state, agenda) ?? 0;',
    to: 'const scoreProgress = (state: GameState, agenda: CardInstance): number => ((n: number) => (n > 0 && L6.win++, n))(CARDS[state.corp.identity.cardCode]?.scoreProgress?.(state, agenda) ?? 0);',
  },
  {
    file: 'ai/valueModel.ts',
    from: '  return state[side].score + WINNING_SCORE - pointsToWin(state, side);',
    to: '  return ((p: number) => (p !== WINNING_SCORE && L6.curve++, state[side].score + WINNING_SCORE - p))(pointsToWin(state, side));',
  },
  {
    file: 'core/engine/cardEffects.ts',
    from: '  const change = getCardScript(card.cardCode)?.advancementRequirement?.(state, card) ?? 0;',
    to: '  const change = getCardScript(card.cardCode)?.advancementRequirement?.(state, card) ?? 0;\n  if (change) L6.req++;',
  },
  {
    file: 'ai/cards/parhelion.ts',
    from: "does: (_state, n) => ({ advance: Math.min(n, 4) }), clock: false",
    to: "does: (_state, n) => (L6.tagUse++, { advance: Math.min(n, 4) }), clock: false",
  },
];

function patch(dir: string, patches: Patch[], g: string) {
  for (const p of patches) {
    const f = join(dir, 'src', p.file);
    const text = readFileSync(f, 'utf8');
    if (p.optional && !text.includes(p.from)) continue;
    if (text.split(p.from).length !== 2) throw new Error(`patch: ${p.file} does not hold exactly one ${p.from.slice(0, 80)}`);
    const h = header(g);
    writeFileSync(f, (text.includes(h) ? '' : h) + text.replace(p.from, () => p.to));
  }
}

function fetchSha(x: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${x}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${x}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function trees(): Record<TreeName, string> {
  rmSync(root, { recursive: true, force: true });
  for (const x of [BASE, PARENT, ...(sha(TIP) ? [TIP] : [])]) fetchSha(x);
  const dirs = { play: join(root, 'play'), parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${PARENT} src | tar -x -C ${dirs.parent}`);
  if (sha(TIP)) execSync(`git archive ${TIP} src | tar -x -C ${dirs.tip}`);
  else cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true });
  // NO_TAGS=1: the tip untagged, for the time bar alone (the tags' own cost is not the change's)
  if (process.env.NO_TAGS !== '1') patch(dirs.tip, TIP_TAGS, '__f2t');
  return dirs;
}

const G = (g: string): any => ((globalThis as any)[g] ??= { win: 0, curve: 0, req: 0, tagUse: 0 });
const hits = (): Hits => {
  const t = G('__f2t');
  return { win: t.win, curve: t.curve, req: t.req, tagUse: t.tagUse };
};
const PH_CORP = ['HB SG+PH', 'Initialize Deck'];
const PH_SEEDS = Number(process.env.PH_SEEDS ?? 2);
/** Whether a Corp deck holds Issuaq's identity or an agenda whose requirement F202 reads. */
const F20X = /Issuaq Adaptics|Ontological Dependence|Freedom of Information|Regulatory Capture/;

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { po: any }> = {};
  for (const n of ['play', 'parent', 'tip'] as const) {
    const t = await loadTree(n, dirs[n]);
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/playout.ts')) };
  }

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human' && p !== 'parhelion'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('parhelion'))
    for (const corpDeck of PH_CORP)
      for (const r of NRDB_TEST_DECKS.filter(x => x.side === 'runner'))
        for (let seed = 1; seed <= PH_SEEDS; seed++)
          if (!DEALS.length || DEALS.includes(String(seed))) sources.push({ pool: 'parhelion', seed, corpDeck, runnerDeck: r.name });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, parent: PARENT, tip: TIP || 'checkout', sources: mine.length, loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, { n: number; parentMs: number; tipMs: number; parentMax: number; tipMax: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      const diffBy: Record<string, number> = {};
      const otherBy: Record<string, number> = {};
      let nDiff = 0;
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const core = T.parent.core;
      // Decisions (moved or not) where the tip read each fact
      const step0 = { win: 0, curve: 0, req: 0, tagUse: 0 };

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; hit?: Hits } => {
        const t = T[n];
        const h0 = hits();
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === 'window') {
          const w = s2.priority!;
          const asked = t.core.wantsStop(s2, side, w);
          a = null;
          if (asked && side === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server')) a = agent.chooseRez?.(s2, t.po.rezCandidates(s2, w.step)) ?? null;
          else if (asked && side === 'runner' && w.step === 'corp_action') a = agent.chooseOffTurn?.(s2) ?? null;
          a ??= { type: 'PASS', player: side } as GameAction;
        } else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        const h1 = hits();
        const hit = n === 'tip' ? { win: h1.win - h0.win, curve: h1.curve - h0.curve, req: h1.req - h0.req, tagUse: h1.tagUse - h0.tagUse } : undefined;
        return { pick: pickKey(a), ms, hit };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; hit?: Hits }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const th = res.tip.hit!;
        for (const f of ['win', 'curve', 'req', 'tagUse'] as const) if (th[f]) step0[f]++;
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.tipMax = Math.max(D.tipMax, res.tip.ms);
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const tag = `${k}:${th.win ? 'winNow' : th.curve ? 'curve' : th.req ? 'requirement' : th.tagUse ? 'tagUse' : 'other'}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
        otherBy[about] = (otherBy[about] ?? 0) + 1;
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, k, run: run ? `${run.server}/${run.phase}${run.breachInstead ? `>${run.breachInstead}` : ''}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
        }
      };

      let turns = 0;
      let winner: string | null = null;
      if (source.pool !== 'human') {
        const play = T.play;
        play.clear();
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        const agents: Record<Side, any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
        const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(source.seed, c, r)), agents);
        let asked: { s: GameState; side: Side; fields: Fields; real: string }[] = [];
        for (const side of ['corp', 'runner'] as const) {
          const ag = agents[side];
          const f = ag.chooseAction.bind(ag);
          ag.chooseAction = (s: GameState) => {
            const at = { s: structuredClone(s), side, fields: snapshot(ag) };
            const a = f(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const s: GameState = g.state;
          if (isWindow(s)) {
            const side = s.priority!.holder as Side;
            decision(structuredClone(s), side, 'window', snapshot(agents[side]));
          }
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x.s, x.side, 'act', x.fields, x.real);
          if (!more || late) break;
        }
        turns = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(source.file!, 'utf8'));
        let s: GameState = core.createInitialGameState(T.parent.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        T.parent.clear();
        const live: Record<Side, any> = { corp: T.parent.createAgent('corp', 'normal'), runner: T.parent.createAgent('runner', 'normal') };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner) decision(s, side, isWindow(s) ? 'window' : 'act', snapshot(live[side]));
          s = core.executeAction(s, move);
          step++;
        }
        turns = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, parentMs: r1(v.parentMs), tipMs: r1(v.tipMs), parentMax: r1(v.parentMax), tipMax: r1(v.tipMax) }])),
        nDiff,
        diffBy,
        diffs,
        otherBy,
        copyDiff,
        ...(source.corpDeck ? { corpDeck: source.corpDeck, runnerDeck: source.runnerDeck, f20xDeck: F20X.test(JSON.stringify(DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck) ?? {})) } : {}),
        step0,
      });
    } catch (e) {
      out({ kind: 'error', pool: source.pool, seed: source.seed, file: source.file, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
