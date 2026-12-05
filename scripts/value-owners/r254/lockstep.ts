/**
 * R-254's lockstep (a known rig card lost; brief runner-rework/briefs/rd-254-known-card-loss.md rev 1 + rev 2, section
 * Measurement, and Corp co-read rd-254-corp-coread.md C1): copied from R-253's (scripts/value-owners/r253/lockstep.ts).
 * Measurement only; nothing in src.
 *
 * Trees, each its own module graph (runner-rework/facts-trees.ts loadTree), from git:
 *   play     BASE: plays the self-play deals (Normal v Normal), so every board is the base's own game; never asked;
 *   base     BASE again (beta);
 *   r1 .. tip  each commit of COMMITS (name:sha, in order), the last the branch tip.
 * Every decision (chooseAction, either side) and every priority window is asked of base and tip, with fresh agents
 * carrying the playing agent's fields, in a seeded order per board. A moved pick is put on the first commit that moves it.
 *
 * Classes of a board: 'econ' a profiled no-hook card in the rig (Telework Contract, Open Market: rev 1 item 1), 'counters'
 * an icebreaker holding virus or power counters (rev 1 item 2), 'lethe' a rezzed Lethe (rev 2, the bounced card's click).
 *
 * Take agreement (M8, co-read C1): at every Corp take in a run (an effect_cards prompt of an ice of the run's server, its
 * candidates installed Runner cards, one picked), the walk's predicted take against the AI Corp's actual answer, base and
 * tip, overall and on econ boards, trash and bounce apart:
 *   line   the take on that ice in the walk's line (runLine, the Runner's frame), asked at the Runner's last decision of
 *          the run before the take (or the run's start); the first take on that ice not yet met in the run;
 *   static the candidate with the highest lostCardPrice (its own counters; ties to the lower index in the walk's rig
 *          order, programs, hardware, resources): the take with no rest of the walk.
 *
 *   ARGS="BASE=<full sha> COMMITS=r1:<sha>,tip:<sha> POOL=batch,nrdb,human" npx vite-node scripts/value-owners/r254/lockstep.ts
 * Summed by scripts/value-owners/r254/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const COMMITS = (process.env.COMMITS ?? '').split(',').filter(Boolean).map(x => {
  const [name, sha] = x.split(':');
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`COMMITS: ${x} needs name:<full sha>`);
  return { name, sha };
});
if (COMMITS.length < 1) throw new Error('COMMITS=c1:<sha>,...,tip:<sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/r254-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
/** The last turn played of the LEO deal (pool f199; C3: deal 1142 to T23); 0 = to the end. */
const MAX_T = Number(process.env.MAX_T ?? 0);
const KEEP = Number(process.env.KEEP ?? 20);
const CHECK = Number(process.env.CHECK ?? 10);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';

const LETHE = '36051';
const ECON = new Set(['30027', '35022']);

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
const rigOf = (s: GameState): any[] => {
  const r = (s.runner as any).rig;
  return [...r.programs, ...r.hardware, ...r.resources];
};
function classesOf(core: any, s: GameState): string[] {
  const rig = rigOf(s);
  const out: string[] = [];
  if (rig.some(c => ECON.has(c.cardCode))) out.push('econ');
  if (rig.some(c => /Icebreaker/.test(core.cardDef(c).keywords ?? '') && ((c.tokens?.virus ?? 0) > 0 || (c.tokens?.power ?? 0) > 0))) out.push('counters');
  const ice: any[] = Object.values((s.corp as any).servers).flatMap((sv: any) => sv.ice);
  if (ice.some(c => c.isRezzed && c.cardCode === LETHE)) out.push('lethe');
  return out;
}

/** A Corp take in a run: the open prompt is the Corp's pick of one installed Runner card for an ice of the run's server. */
function takeOf(s: GameState): { ice: string; ids: string[]; bounce: boolean } | null {
  const p: any = s.pendingPrompts[0];
  const run: any = s.activeRun;
  if (!p || !run || p.side !== 'corp' || p.kind !== 'effect_cards' || p.max !== 1) return null;
  const ice = (s.corp as any).servers[run.server]?.ice ?? [];
  if (!ice.some((c: any) => c.instanceId === p.source?.instanceId)) return null;
  const rig = new Set(rigOf(s).map(c => c.instanceId));
  if (!p.candidateIds.length || !p.candidateIds.every((id: string) => rig.has(id))) return null;
  return { ice: p.source.instanceId, ids: p.candidateIds, bounce: /grip|stack/i.test(p.message ?? '') };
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
  const T: Record<string, Tree & { po: any; runLine: any; walkWorth: any; work: { last: { work: number; capped: boolean } | null } }> = {};
  for (const n of names) {
    fetchSha(shas[n]);
    const d = join(root, n);
    mkdirSync(d, { recursive: true });
    execSync(`git archive ${shas[n]} src | tar -x -C ${d}`);
    const t = await loadTree(n, d);
    // The cap read (co-read C2): a sink on base and the tips, its onWork the Corp look-ahead decision's work and cap
    const work: { last: { work: number; capped: boolean } | null } = { last: null };
    if (n !== 'play') {
      const sink = (await import(/* @vite-ignore */ join(d, 'src/ai/diagnostics.ts'))).installDiagnostics();
      sink.onWork = (w: number, capped: boolean) => (work.last = { work: w, capped });
    }
    const runLine = await import(/* @vite-ignore */ join(d, 'src/ai/runner/runLine.ts'));
    const walkWorth = await import(/* @vite-ignore */ join(d, 'src/ai/runner/walkWorth.ts'));
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(d, 'src/ai/playout.ts')), runLine, walkWorth, work };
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
      /** The walk's predicted take on each ice of the run, by tree (line), and the agreement counts (M8, co-read C1). */
      let pred: Record<string, Map<string, string[]>> = {};
      const takes: Record<string, number> = {};
      const takeRows: Record<string, unknown>[] = [];
      const bump = (k: string) => (takes[k] = (takes[k] ?? 0) + 1);
      /** The Corp's rez windows that moved (D2): the tip rezzes where the base passed, or passes where the base rezzed. */
      const rezDir = { tipRez: 0, tipPass: 0, other: 0 };
      /** Corp look-ahead decisions (act asks with an onWork) and the capped ones, base and tip (co-read C2). */
      const cap = { look: 0, base: 0, tip: 0, either: 0 };
      /** Corp first differences split: cap moves (base or tip capped) and real ones (bar: 0); Runner first differences (bar: 0). */
      const firstDiff = { runnerClass: 0, runnerOther: 0, corpCap: 0, corpClass: 0, corpOther: 0 };
      const capMoves: Record<string, unknown>[] = [];
      const core = T.base.core;

      const ask = (n: string, s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; work?: { work: number; capped: boolean } | null } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        t.work.last = null;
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
        return { pick: pickKey(a), ms, work: how === 'act' && side === 'corp' ? t.work.last : null };
      };

      /** The Runner's frame of `n`'s tree on `s` (its plan and the decision's hands). */
      const runnerFrame = <X>(n: string, s: GameState, fn: () => X): X => T[n].pricing.asSide('runner', () => T[n].handValues.inDecision(s, 'runner', fn));
      /** The walk's line on the run's server, base and tip: its Corp takes, by ice, as rig instance ids (M8). */
      const predict = (s: GameState) => {
        const server = (s.activeRun as any).server;
        pred = {};
        for (const n of ['base', tipName]) {
          const m = new Map<string, string[]>();
          try {
            T[n].clear();
            const s2 = structuredClone(s);
            const a = runnerFrame(n, s2, () => T[n].runLine.runLine(s2, server));
            for (const x of a.line ?? []) if (x.kind === 'corp' && x.what === 'takes') m.set(x.ice, [...(m.get(x.ice) ?? []), a.rig[x.choice]]);
          } catch {
            /* no line: the take is counted as not predicted */
          }
          pred[n] = m;
        }
      };
      /** The static take: the candidate with the highest lostCardPrice in the walk's rig order, ties to the lower index. */
      const staticTake = (n: string, s: GameState, ids: string[]): string | null => {
        try {
          T[n].clear();
          const s2 = structuredClone(s);
          const order = rigOf(s2).filter(c => ids.includes(c.instanceId));
          let best: string | null = null;
          let top = -Infinity;
          runnerFrame(n, s2, () => {
            for (const c of order) {
              const v = T[n].walkWorth.lostCardPrice(s2, c, c.tokens?.virus ?? 0, c.tokens?.power ?? 0);
              if (v > top) {
                top = v;
                best = c.instanceId;
              }
            }
          });
          return best;
        } catch {
          return null;
        }
      };
      /** A Corp take in a run: the walk's predicted take (line, static) against the AI Corp's actual answer, base and tip. */
      const takeRead = (s: GameState, cls: string[], real: string | undefined, basePick: string, tipPick: string) => {
        const t = takeOf(s);
        if (!t) return;
        const picked = (k: string): string | null => {
          try {
            return JSON.parse(k)?.choice?.cardInstanceIds?.[0] ?? null;
          } catch {
            return null;
          }
        };
        const actual = real !== undefined ? picked(pickKey(JSON.parse(real))) : picked(basePick);
        if (!actual) return;
        const groups = ['all', t.bounce ? 'bounce' : 'trash', ...(cls.includes('econ') ? ['econ'] : []), ...(cls.includes('lethe') ? ['lethe'] : [])];
        const row: Record<string, unknown> = { step, T: s.turnNumber, ice: t.ice, n: t.ids.length, bounce: t.bounce, cls, actual, tipCorp: picked(tipPick) };
        for (const g of groups) bump(`${g}:n`);
        if (t.ids.length < 2) {
          for (const g of groups) bump(`${g}:single`);
          return;
        }
        for (const g of groups) bump(`${g}:choice`);
        if (picked(tipPick) !== picked(basePick)) for (const g of groups) bump(`${g}:corpMoved`);
        for (const n of ['base', tipName]) {
          const tag = n === 'base' ? 'base' : 'tip';
          const line = pred[n]?.get(t.ice)?.shift();
          const st = staticTake(n, s, t.ids);
          row[`${tag}Line`] = line ?? null;
          row[`${tag}Static`] = st;
          for (const g of groups) {
            if (line !== undefined) {
              bump(`${g}:${tag}LineHas`);
              if (line === actual) bump(`${g}:${tag}LineAgree`);
            }
            if (st === actual) bump(`${g}:${tag}StaticAgree`);
          }
        }
        if (row.baseLine !== row.tipLine || row.baseStatic !== row.tipStatic) for (const g of groups) bump(`${g}:predMoved`);
        if (takeRows.length < KEEP * 2) takeRows.push(row);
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
        const res: Record<string, { pick: string; ms: number; work?: { work: number; capped: boolean } | null }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        if (side === 'corp' && how === 'act') takeRead(s, cls, real, res.base.pick, res[tipName].pick);
        if (side === 'runner' && how === 'act' && s.activeRun) predict(s);
        for (const c of cls) classBoards[c] = (classBoards[c] ?? 0) + 1;
        if (cls.length) tagTurn = turnKey;
        const D = (dec[k] ??= { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0 });
        D.n++;
        D.baseMs += res.base.ms;
        D.tipMs += res[tipName].ms;
        D.baseMax = Math.max(D.baseMax, res.base.ms);
        D.tipMax = Math.max(D.tipMax, res[tipName].ms);
        if (real !== undefined && res.base.pick !== pickKey(JSON.parse(real))) copyDiff++;
        const same = res.base.pick === res[tipName].pick;
        const bw = res.base.work;
        const tw = res[tipName].work;
        const capped = !!(bw?.capped || tw?.capped);
        if (bw || tw) {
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
        const took = cls.length > 0;
        if (side === 'runner') firstDiff[took ? 'runnerClass' : 'runnerOther']++;
        else if (took) firstDiff.corpClass++;
        else if (capped) {
          firstDiff.corpCap++;
          if (capMoves.length < KEEP) capMoves.push({ step, T: s.turnNumber, k, cls, baseWork: bw?.work, tipWork: tw?.work, baseCapped: !!bw?.capped, tipCapped: !!tw?.capped, base: res.base.pick.slice(0, 160), tip: res[tipName].pick.slice(0, 160) });
        } else firstDiff.corpOther++;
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
          diffs.push({ step, T: s.turnNumber, k, cls, side, capped, first, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, about: aboutOf(core, s, res.base.pick), base: res.base.pick.slice(0, 200), tip: res[tipName].pick.slice(0, 200) });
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
          const before: GameState = g.state;
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x.s, x.side, 'act', x.fields, x.real);
          // After this step's asks (their boards are before it): the run's start: the walk's line as the run begins (refreshed at each Runner decision in the run)
          if (!before.activeRun && g.state.activeRun && !late) predict(structuredClone(g.state));
          if (!g.state.activeRun) pred = {};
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
          const was = !!s.activeRun;
          s = core.executeAction(s, move);
          if (!was && s.activeRun && !late) predict(s);
          if (!s.activeRun) pred = {};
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
        takes,
        takeRows,
        rezDir,
        cap,
        firstDiff,
        capMoves,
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
