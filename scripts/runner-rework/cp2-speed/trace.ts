/**
 * R-C1 CP2 speed, F143 trace (brief netrunner-ai/runner-rework/briefs/rc1-cp2-speed-f143-f144.md, step 1). Measurement
 * only: a scratch copy of src with passive hooks (no line of logic changes) plays a deal by GameRunner; every runLine
 * question (askRun) is counted (walk nodes, memo hits, ms) and fingerprinted, and the large ones are saved (v8) for replay.
 *
 *   ARGS="POOL=batch DEAL=1141 T_FROM=20 SAVE=20000" npx vite-node scripts/runner-rework/cp2-speed/trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { serialize } from 'node:v8';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { PROTO_ALL, TRACE, makeTree } from './patches';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const POOL = process.env.POOL ?? 'batch';
const DEAL = Number(process.env.DEAL ?? 1141);
const T_FROM = Number(process.env.T_FROM ?? 0);
const T_TO = Number(process.env.T_TO ?? 999);
const SAVE = Number(process.env.SAVE ?? 20000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const OUT = resolve(process.env.OUT_DIR ?? `node_modules/.cache/f143/out`);
const RECORDS: Record<string, string> = {
  batch: '46375938025',
  nrdb: '46377390531',
};
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();

async function main() {
  mkdirSync(OUT, { recursive: true });
  const root = resolve(`node_modules/.cache/f143/${POOL}-${DEAL}${process.env.PROTO ? '-proto' : process.env.PLAIN ? '-plain' : ''}${process.env.TAG ? `-${process.env.TAG}` : ''}`);
  const dir = makeTree(root, process.env.PLAIN ? [] : process.env.PROTO ? [...TRACE, ...PROTO_ALL] : TRACE);
  const t = await loadTree('trace', dir);
  const deals: any[] = JSON.parse(readFileSync(`scripts/runner-rework/cp2-speed/deals-${RECORDS[POOL]}.json`, 'utf8'));
  const d = deals.find(x => x.seed === DEAL);
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  // PRE=batch:2511,nrdb:1041: deals played first in this process, whole, then clear() as u-time.ts does (R-164's repro)
  for (const pre of (process.env.PRE ?? '').split(',').filter(Boolean)) {
    const [pp, ss] = pre.split(':');
    const pd = (JSON.parse(readFileSync(`scripts/runner-rework/cp2-speed/deals-${RECORDS[pp]}.json`, 'utf8')) as any[]).find(x => x.seed === Number(ss));
    const pc = pool.find(x => x.side === 'corp' && x.name === pd.corpDeck);
    const pr = pool.find(x => x.side === 'runner' && x.name === pd.runnerDeck);
    t.clear();
    const pg = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(pd.seed, pc, pr)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
    let n = 0;
    for (; n < 6000 && !pg.state.winner; n++) if (!pg.step()) break;
    out({ kind: 'pre', pool: pp, deal: pd.seed, steps: n, winner: pg.state.winner ?? null });
  }
  if (process.env.PRE) t.clear();
  const c = pool.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = pool.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  const agents = {
    corp: t.createAgent('corp', 'normal'),
    runner: t.createAgent('runner', 'normal'),
  };
  // PICKS=file: every answer either agent gives in this deal, in order (R-164: the first one that differs between a fresh
  // process and one that played other deals first)
  const picks: string[] = [];
  const recorded = (agent: any) =>
    new Proxy(agent, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function' || prop === 'constructor') return v;
        return (...args: unknown[]) => {
          const res = v.apply(target, args);
          const s: any = args[0];
          if (s && typeof s === 'object' && 'turnNumber' in s) picks.push(`${s.turnNumber} ${agent.side ?? ''} ${String(prop)} ${JSON.stringify(res ?? null)}`);
          return res;
        };
      },
    });
  const g = new t.GameRunner(
    t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)),
    process.env.PICKS ? { corp: recorded(agents.corp), runner: recorded(agents.runner) } : agents,
  );
  if (process.env.PROTO) (globalThis as any).__f143on = true;
  out({
    kind: 'start',
    pool: POOL,
    deal: DEAL,
    corp: d.corpDeck,
    runner: d.runnerDeck,
  });

  // One Corp main decision's record
  let D: any = null;
  let nodes = 0;
  let hits = 0;
  let misses = 0;
  let curQ: any = null;
  let depth = 0;
  let errs = 0;
  (globalThis as any).__f143 = {
    n: () => void nodes++,
    hit: () => void hits++,
    miss: () => void misses++,
    q: (q: any, start: any) => {
      if (depth === 1 && curQ) {
        try {
          curQ.walkFp = createHash('sha1')
            .update(
              JSON.stringify({
                target: q.target,
                board: q.board,
                first: q.first,
                start,
                entry: q.entry,
                locked: q.locked,
              }),
            )
            .digest('hex')
            .slice(0, 12);
          curQ.ice = q.target.ice.map((i: any) => (i.rezzed ? `${i.id}:${i.subs.length}` : '-'));
          curQ.plans = Object.fromEntries(Object.entries(q.board.plans).map(([k, v]: any) => [k, v.length]));
        } catch (e) {
          if (!errs++)
            out({
              kind: 'hookError',
              where: 'q',
              error: String(e).slice(0, 300),
            });
        }
      }
    },
    wrap: (f: () => any, state: any, server: string, options: any, opts: any) => {
      if (!D || depth > 0) return f();
      depth++;
      const n0 = nodes;
      const h0 = hits;
      const m0 = misses;
      curQ = {
        server,
        inRun: !!state.activeRun,
        worthFn: !!opts.worth,
        line: opts.line !== false,
        caller: new Error()
          .stack!.split('\n')
          .slice(3, 9)
          .map(x =>
            x
              .trim()
              .replace(/^at /, '')
              .replace(/\(.*\/src\//, '('),
          )
          .join(' < '),
      };
      const t0 = now();
      try {
        return f();
      } finally {
        depth--;
        const q = curQ;
        curQ = null;
        q.ms = now() - t0;
        q.nodes = nodes - n0;
        q.hits = hits - h0;
        q.misses = misses - m0;
        try {
          q.fullFp = createHash('sha1')
            .update(
              serialize({
                state,
                server,
                options,
                opts: {
                  ...opts,
                  worth: opts.worth ? String(opts.worth) : undefined,
                },
              }),
            )
            .digest('hex')
            .slice(0, 12);
        } catch (e) {
          q.fullFp = 'err';
          if (!errs++)
            out({
              kind: 'hookError',
              where: 'fullFp',
              error: String(e).slice(0, 300),
            });
        }
        D.qs.push(q);
        if (q.nodes >= SAVE && D.saved < 4) {
          D.saved++;
          const file = join(OUT, `q-${POOL}-${DEAL}-T${D.T}-s${D.step}-${D.qs.length - 1}.bin`);
          try {
            writeFileSync(
              file,
              serialize({
                state,
                server,
                options,
                opts: {
                  ...opts,
                  worth: opts.worth ? String(opts.worth) : undefined,
                },
              }),
            );
          } catch (e) {
            if (!errs++)
              out({
                kind: 'hookError',
                where: 'save',
                error: String(e).slice(0, 300),
              });
          }
          q.file = file;
        }
      }
    },
  };
  const corp = agents.corp as any;
  const corpChoose = corp.chooseAction.bind(corp);
  let step = 0;
  corp.chooseAction = (s: any) => {
    const main = !s.winner && t.core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !t.core.activePrompt(s) && !s.turnStep;
    if (!main || s.turnNumber < T_FROM || s.turnNumber > T_TO) return corpChoose(s);
    D = { T: s.turnNumber, step, qs: [], saved: 0 };
    const t0 = now();
    let a: any;
    try {
      a = corpChoose(s);
      return a;
    } finally {
      const ms = now() - t0;
      const qs: any[] = D.qs;
      const seenWalk = new Map<string, number>();
      const seenFull = new Map<string, number>();
      let repWalk = 0,
        repWalkNodes = 0,
        repFull = 0,
        repFullNodes = 0;
      for (const q of qs) {
        if (seenWalk.has(q.walkFp)) {
          repWalk++;
          repWalkNodes += q.nodes;
        } else seenWalk.set(q.walkFp, 1);
        if (seenFull.has(q.fullFp)) {
          repFull++;
          repFullNodes += q.nodes;
        } else seenFull.set(q.fullFp, 1);
      }
      const tot = qs.reduce((a, q) => a + q.nodes, 0);
      if (tot >= Number(process.env.DUMP ?? 300000))
        writeFileSync(
          join(OUT, `qs-${POOL}-${DEAL}-T${D.T}-s${step}.json`),
          JSON.stringify(
            qs.map(({ server, inRun, worthFn, line, caller, ms, nodes, hits, misses, walkFp, fullFp, ice }) => ({
              server,
              inRun,
              worthFn,
              line,
              caller,
              ms: Math.round(ms),
              nodes,
              hits,
              misses,
              walkFp,
              fullFp,
              ice,
            })),
          ),
        );
      const callers: Record<string, [number, number]> = {};
      for (const q of qs) {
        const c = (callers[q.caller] ??= [0, 0]);
        c[0]++;
        c[1] += q.nodes;
      }
      const big = [...qs]
        .sort((a, b) => b.nodes - a.nodes)
        .slice(0, 5)
        .map(q => ({
          server: q.server,
          inRun: q.inRun,
          worthFn: q.worthFn,
          line: q.line,
          nodes: q.nodes,
          hits: q.hits,
          misses: q.misses,
          ms: Math.round(q.ms),
          ice: q.ice,
          plans: q.plans,
          walkFp: q.walkFp,
          fullFp: q.fullFp,
          file: q.file,
        }));
      out({
        kind: 'dec',
        T: D.T,
        step,
        clicks: s.corp.clicks,
        credits: s.corp.credits,
        a: JSON.stringify(a),
        ms: Math.round(ms),
        asks: qs.length,
        nodes: tot,
        askMs: Math.round(qs.reduce((a, q) => a + q.ms, 0)),
        repWalk,
        repWalkNodes,
        repFull,
        callers,
        repFullNodes,
        distinctWalk: seenWalk.size,
        big,
      });
      D = null;
    }
  };
  for (; step < MAX_STEPS && !g.state.winner && g.state.turnNumber <= T_TO; step++) if (!g.step()) break;
  if (process.env.PICKS) writeFileSync(process.env.PICKS, picks.join('\n') + '\n');
  out({
    kind: 'end',
    T: g.state.turnNumber,
    steps: step,
    winner: g.state.winner ?? null,
  });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
