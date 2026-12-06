/**
 * R-270's lockstep (brief runner-rework/briefs/rd-270-playout-prompt-memo.md rev 1: the Runner's work cap), copied from
 * R-264's (scripts/runner-rework/r264/lockstep.ts). Measurement only; nothing in src.
 *
 * Trees as R-264's: play (BASE, plays the deals), base (BASE), then each commit of COMMITS in order, the last the tip.
 * Every decision and priority window is asked of base and tip; a moved pick is put on the first commit that moves it.
 * Besides R-264's reports: each tree's look-ahead work by side (diagnostics onWork, its side since R-270), the Runner's
 * planner decisions' work on the tip (`rw`, the cap's sizing: their p99) and on base, and the Runner's capped share; a
 * moved Runner pick on a decision the tip's cap stopped is first-differenced as 'runner:cap' and kept in `capMoves`.
 *
 *   ARGS="BASE=<full sha> COMMITS=a:<sha>,tip:<sha> POOL=batch,nrdb,human" npx vite-node scripts/runner-rework/r270/lockstep.ts
 *
 * The kept Runner table (S1 of the rev 1 red team) without committing it here: BASE the part 7 ship branch's commit (its
 * src/ai/params/round-1.json plays the kept table), and a commit given as `name:<sha>@<over>-<from>`: <sha>'s src with
 * every src file <over> changed since <from> taken from <over> (a file both changed since <from> is refused). So
 * `tip:<R-270 sha>@<ship sha>-<beta sha the ship merged>` is R-270 on the ship branch's tables.
 * Summed by scripts/runner-rework/r270/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';
import { CARDS } from '../../../src/ai/cards';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const COMMITS = (process.env.COMMITS ?? '').split(',').filter(Boolean).map(x => {
  const [name, spec] = x.split(':');
  const [sha, overlay] = (spec ?? '').split('@');
  const [over, from] = (overlay ?? '').split('-');
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`COMMITS: ${x} needs name:<full sha>`);
  if (overlay !== undefined && !(/^[0-9a-f]{40}$/.test(over ?? '') && /^[0-9a-f]{40}$/.test(from ?? ''))) throw new Error(`COMMITS: ${x}: the overlay is @<full sha>-<full sha>`);
  return { name, sha, over: overlay === undefined ? undefined : { over, from } };
});
if (COMMITS.length < 1) throw new Error('COMMITS=c1:<sha>,...,tip:<sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/r270-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
/** The last turn played of the LEO deal (pool f199; C3: deal 1142 to T23); 0 = to the end. */
const MAX_T = Number(process.env.MAX_T ?? 0);
const KEEP = Number(process.env.KEEP ?? 60);
const CHECK = Number(process.env.CHECK ?? 10);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';

/** The cards with a Corp run stopper entry (LEO Construction, The Red Room, Event Horizon, B-1001, Anoetic Void, ...). */
const STOPPERS = new Set(Object.entries(CARDS).flatMap(([code, c]) => ((c as any).stopper ? [code] : [])));

const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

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

const isWindow = (s: GameState): boolean => s.pendingPrompts.length === 0 && !!s.priority && s.priority.holder !== s.activePlayer;

/** The board's classes: what each item can move. */
function classesOf(_core: any, s: GameState): string[] {
  const ice: any[] = Object.values((s.corp as any).servers).flatMap((sv: any) => sv.ice);
  const roots: any[] = Object.values((s.corp as any).servers).flatMap((sv: any) => sv.root);
  const out: string[] = [];
  if ([(s.corp as any).identity, ...ice, ...roots].some(c => c && STOPPERS.has(c.cardCode))) out.push('stop');
  return out;
}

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
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === 'window') return side === 'corp' ? 'cWin' : 'rWin';
  if (side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !core.activePrompt(s) && !s.turnStep ? 'cMain' : 'cOther';
  return s.activeRun ? 'rRun' : 'rMain';
}

function fetchSha(sha: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

async function main() {
  rmSync(root, { recursive: true, force: true });
  const names = ['play', 'base', ...COMMITS.map(c => c.name)];
  const shas: Record<string, string> = { play: BASE, base: BASE, ...Object.fromEntries(COMMITS.map(c => [c.name, c.sha])) };
  const tipName = COMMITS[COMMITS.length - 1].name;
  type Work = { work: number; capped: boolean; side: Side };
  const T: Record<string, Tree & { po: any; work: { last: Work | null }; fires: any; walk: { q: number; w: number } }> = {};
  for (const n of names) {
    fetchSha(shas[n]);
    const d = join(root, n);
    mkdirSync(d, { recursive: true });
    execSync(`git archive ${shas[n]} src | tar -x -C ${d}`);
    const over = COMMITS.find(c => c.name === n)?.over;
    if (over) {
      fetchSha(over.over);
      fetchSha(over.from);
      const files = execSync(`git diff --name-only ${over.from} ${over.over} -- src`, { encoding: 'utf8' }).split('\n').filter(Boolean);
      const both = execSync(`git diff --name-only ${over.from} ${shas[n]} -- ${files.join(' ')}`, { encoding: 'utf8' }).trim();
      if (both) throw new Error(`overlay on ${n}: changed on both sides: ${both}`);
      execSync(`git archive ${over.over} ${files.join(' ')} | tar -x -C ${d}`);
      out({ kind: 'overlay', tree: n, files });
    }
    const t = await loadTree(n, d);
    // The cap read (co-read C2): a sink on base and the tips, its onWork the Corp look-ahead decision's work and cap
    const work: { last: Work | null } = { last: null };
    if (n !== 'play') {
      const sink = (await import(/* @vite-ignore */ join(d, 'src/ai/diagnostics.ts'))).installDiagnostics();
      // A tree before R-270 calls it for the Corp's look-ahead only, with no side
      sink.onWork = (w: number, capped: boolean, side?: Side) => (work.last = { work: w, capped, side: side ?? 'corp' });
    }
    const fires = (await import(/* @vite-ignore */ join(d, 'src/ai/runs.ts'))).accessFires;
    const walk = (await import(/* @vite-ignore */ join(d, 'src/ai/walk/traversal.ts'))).walkWork;
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(d, 'src/ai/playout.ts')), work, fires, walk };
  }
  const chain = ['base', ...COMMITS.map(c => c.name)];

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human' && p !== 'f199'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  // F199's own deal (the trace's corp-losses pairing, not in the batch or nrdb records): LEO against They Are Huge With It
  if (POOLS.includes('f199')) sources.push({ pool: 'f199', seed: 1142, corpDeck: 'Totes Undefeated Leo', runnerDeck: 'They Are Huge With It' });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
  if (POOLS.includes('human')) for (const f of EXTRA_HUMAN) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: 82, file: f });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, commits: COMMITS, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, { n: number; baseMs: number; tipMs: number; baseMax: number; tipMax: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      /** Moved picks by commit, then by `${kind}:${tag}`. */
      const byCommit: Record<string, Record<string, number>> = {};
      const otherBy: Record<string, number> = {};
      /** Moved picks by kind, first commit and the tip's paths fired in that ask (the trace). */
      const tracedBy: Record<string, number> = {};
      const classBoards: Record<string, number> = {};
      let tagTurn = -1;
      let nDiff = 0;
      let cancels = 0;
      let checked = 0;
      let copyDiff = 0;
      let step = 0;
      let late = false;
      /** The Corp's rez windows that moved (D2): the tip rezzes where the base passed, or passes where the base rezzed. */
      const rezDir = { tipRez: 0, tipPass: 0, other: 0 };
      /** Corp look-ahead decisions (act asks with an onWork) and the capped ones, base and tip (co-read C2). */
      const cap = { look: 0, base: 0, tip: 0, either: 0 };
      /** The Runner's planner decisions (act asks with a Runner onWork on either tree) and the capped ones; the work on each. */
      const capR = { look: 0, base: 0, tip: 0, either: 0 };
      const rw: { tip: number[]; base: number[] } = { tip: [], base: [] };
      /** Every ask's ms (whole ms) by tree and side: the per-decision p99 and max per side (P3's restated bar). */
      const ms: Record<'base' | 'tip', Record<Side, number[]>> = { base: { corp: [], runner: [] }, tip: { corp: [], runner: [] } };
      /** First differences by side and class (Hammer first; bar: 0 outside 'hammer'); Corp cap moves apart. */
      const firstDiff: Record<string, number> = {};
      const bumpFirst = (k: string) => (firstDiff[k] = (firstDiff[k] ?? 0) + 1);
      const capMoves: Record<string, unknown>[] = [];
      /** The tip's walk questions and its fired ones (item B), and every fired ask (bar 3, the Corp's report 6). */
      const walkQ = { base: 0, tip: 0, fired: 0, jack: 0 };
      /** Item C: asks that read Tāo's swap (runs.ts accessFires tao), their time on each tree, and the fired ones. */
      const tao = { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0, fired: 0, corp: 0 };
      const fired: Record<string, unknown>[] = [];
      const capByClass: Record<string, { look: number; base: number; tip: number }> = {};
      const core = T.base.core;

      const ask = (n: string, s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; work?: Work | null; fired?: number; jack?: number; q?: number; tao?: number } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        t.work.last = null;
        const f = t.fires;
        const had = f && 'walkCoarse' in f;
        if (had) Object.assign(f, { on: true, walkCoarse: 0, walkJack: 0, tao: 0 });
        const q0 = t.walk.q;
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
        const fired = had ? f.walkCoarse : 0;
        const jack = had ? f.walkJack : 0;
        if (had) f.on = false;
        return { pick: pickKey(a), ms, tao: had ? f.tao : 0, work: how === 'act' ? t.work.last : null, fired, jack, q: t.walk.q - q0 };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const cls = classesOf(core, s);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        const order = (source.seed * 31 + step * 131) % 2 ? ['base', tipName] : [tipName, 'base'];
        const res: Record<string, { pick: string; ms: number; work?: Work | null; fired?: number; jack?: number; q?: number; tao?: number }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const tipRes = res[tipName];
        walkQ.tip += tipRes.q ?? 0;
        walkQ.base += res.base.q ?? 0;
        if (tipRes.tao) {
          cls.push('tao');
          tao.n++;
          tao.baseMs += res.base.ms;
          tao.tipMs += tipRes.ms;
          tao.baseMax = Math.max(tao.baseMax, res.base.ms);
          tao.tipMax = Math.max(tao.tipMax, tipRes.ms);
          if (tipRes.fired || tipRes.jack) tao.fired++;
          if (side === 'corp') tao.corp++;
        }
        if (tipRes.fired || tipRes.jack) {
          cls.push('fired');
          walkQ.fired += tipRes.fired ?? 0;
          walkQ.jack += tipRes.jack ?? 0;
          // DUMP=<dir>: the fired ask's board, for the off-CI accuracy probe (exact vs bounded worth, bar 3)
          if (process.env.DUMP) writeFileSync(join(process.env.DUMP, `fired-${source.pool}-${source.seed}-${step}.json`), JSON.stringify({ side, how, fields, state: s }));
          if (fired.length < 200) fired.push({ step, T: s.turnNumber, side, k, fired: tipRes.fired, jack: tipRes.jack, moved: res.base.pick !== tipRes.pick, base: res.base.pick.slice(0, 160), tip: tipRes.pick.slice(0, 160), tipMs: Math.round(tipRes.ms), baseMs: Math.round(res.base.ms) });
        }
        for (const c of cls) classBoards[c] = (classBoards[c] ?? 0) + 1;
        if (cls.length) tagTurn = turnKey;
        ms.base[side].push(Math.round(res.base.ms));
        ms.tip[side].push(Math.round(res[tipName].ms));
        const D = (dec[k] ??= { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0 });
        D.n++;
        D.baseMs += res.base.ms;
        D.tipMs += res[tipName].ms;
        D.baseMax = Math.max(D.baseMax, res.base.ms);
        D.tipMax = Math.max(D.tipMax, res[tipName].ms);
        if (real !== undefined && res.base.pick !== pickKey(JSON.parse(real))) copyDiff++;
        const same = res.base.pick === res[tipName].pick;
        const bwAny = res.base.work;
        const twAny = res[tipName].work;
        const rb = bwAny?.side === 'runner' ? bwAny : null;
        const rt = twAny?.side === 'runner' ? twAny : null;
        if (rb || rt) {
          capR.look++;
          if (rb?.capped) capR.base++;
          if (rt?.capped) capR.tip++;
          if (rb?.capped || rt?.capped) capR.either++;
          if (rt) rw.tip.push(Math.round(rt.work));
          if (rb) rw.base.push(Math.round(rb.work));
        }
        const runnerCapped = !!(rb?.capped || rt?.capped);
        const bw = bwAny?.side === 'corp' ? bwAny : null;
        const tw = twAny?.side === 'corp' ? twAny : null;
        const capped = !!(bw?.capped || tw?.capped);
        if (bw || tw) {
          const cc = (capByClass[cls.includes('stop') ? 'stop' : 'other'] ??= { look: 0, base: 0, tip: 0 });
          cc.look++;
          if (bw?.capped) cc.base++;
          if (tw?.capped) cc.tip++;
          cap.look++;
          if (bw?.capped) cap.base++;
          if (tw?.capped) cap.tip++;
          if (capped) cap.either++;
        }
        const full = !same || (CHECK > 0 && (source.seed * 7 + step) % CHECK === 0);
        if (!full) return;
        if (same) checked++;
        for (const n of chain.slice(1, -1)) res[n] = ask(n, s, side, how, fields);
        const tag = `${k}:${cls.join('+') || (tagTurn === turnKey ? 'sameTurn' : 'other')}`;
        let moved = false;
        for (let i = 1; i < chain.length; i++) {
          if (res[chain[i]].pick === res[chain[i - 1]].pick) continue;
          moved = true;
          const c = (byCommit[chain[i]] ??= {});
          c[tag] = (c[tag] ?? 0) + 1;
        }
        if (same) {
          if (moved) cancels++;
          return;
        }
        nDiff++;
        // DUMP_MOVED=1: every moved Runner pick's board and agent fields under OUT_DIR, to read the moved picks (S1)
        if (process.env.DUMP_MOVED && process.env.OUT_DIR && side === 'runner')
          writeFileSync(join(process.env.OUT_DIR, `moved-${source.pool}-${source.seed}-${step}.json`), JSON.stringify({ pool: source.pool, seed: source.seed, step, T: s.turnNumber, side, how, k, runnerDeck: source.runnerDeck, base: res.base.pick, tip: res[tipName].pick, baseWork: rb?.work, tipWork: rt?.work, tipCapped: !!rt?.capped, fields, state: s }));
        const where = cls.includes('fired') ? 'fired' : cls.includes('stop') ? 'stop' : 'other';
        if (side === 'corp' && where === 'other' && capped) {
          bumpFirst('corp:cap');
          if (capMoves.length < KEEP) capMoves.push({ step, T: s.turnNumber, side, k, cls, baseWork: bw?.work, tipWork: tw?.work, baseCapped: !!bw?.capped, tipCapped: !!tw?.capped, base: res.base.pick.slice(0, 160), tip: res[tipName].pick.slice(0, 160) });
        } else if (side === 'runner' && runnerCapped) {
          bumpFirst('runner:cap');
          if (capMoves.length < KEEP) capMoves.push({ step, T: s.turnNumber, side, k, cls, baseWork: rb?.work, tipWork: rt?.work, baseCapped: !!rb?.capped, tipCapped: !!rt?.capped, base: res.base.pick.slice(0, 160), tip: res[tipName].pick.slice(0, 160) });
        } else bumpFirst(`${side}:${where}`);
        if (side === 'corp' && how === 'window') {
          const pass = (p: string) => p.includes('"PASS"');
          rezDir[pass(res.base.pick) && !pass(res[tipName].pick) ? 'tipRez' : !pass(res.base.pick) && pass(res[tipName].pick) ? 'tipPass' : 'other']++;
        }
        {
          const first = chain.find((n, i) => i > 0 && res[n].pick !== res[chain[i - 1]].pick);
          const key = `${k}:${first}`;
          tracedBy[key] = (tracedBy[key] ?? 0) + 1;
        }
        if (!cls.length) {
          const about = `${tag}:${aboutOf(core, s, res.base.pick)}`;
          otherBy[about] = (otherBy[about] ?? 0) + 1;
          if (process.env.PROBE) {
            const r = s.runner as any;
            const rig = r.rig;
            out({ kind: 'probe', step, T: s.turnNumber, picks: Object.fromEntries(chain.map(n => [n, res[n].pick.slice(0, 120)])), grip: r.grip.map((c: any) => c.cardCode), stackTop: r.stack.slice(0, 6).map((c: any) => c.cardCode), rig: [...rig.programs, ...rig.hardware, ...rig.resources].map((c: any) => c.cardCode + (c.hostedOnId ? '@' + c.hostedOnId : '')), credits: r.credits, clicks: r.clicks });
          }
        }
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          const first = chain.find((n, i) => i > 0 && res[n].pick !== res[chain[i - 1]].pick);
          diffs.push({ pool: source.pool, seed: source.seed, step, T: s.turnNumber, k, cls, side, capped, runnerCapped, runnerWork: rt?.work, first, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, about: aboutOf(core, s, res.base.pick), base: res.base.pick.slice(0, 200), tip: res[tipName].pick.slice(0, 200) });
        }
      };

      let turns = 0;
      let winner: string | null = null;
      let corpDeck = source.corpDeck;
      let runnerDeck = source.runnerDeck;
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
          if (MAX_T && source.pool === 'f199' && s.turnNumber > MAX_T) break;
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
        corpDeck = report.config?.corpDeck?.name ?? report.config?.corpDeck?.identity ?? 'human';
        runnerDeck = report.config?.runnerDeck?.name ?? report.config?.runnerDeck?.identity ?? 'human';
        let s: GameState = core.createInitialGameState(T.base.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        T.play.clear();
        const live: Record<Side, any> = { corp: T.play.createAgent('corp', 'normal'), runner: T.play.createAgent('runner', 'normal') };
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
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, baseMs: r1(v.baseMs), tipMs: r1(v.tipMs), baseMax: r1(v.baseMax), tipMax: r1(v.tipMax) }])),
        nDiff,
        byCommit,
        otherBy,
        classBoards,
        checked,
        cancels,
        copyDiff,
        corpDeck,
        runnerDeck,
        rezDir,
        cap,
        capR,
        rw,
        ms,
        firstDiff,
        capMoves,
        walkQ,
        tao,
        fired,
        capByClass,
        tracedBy,
        diffs,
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
