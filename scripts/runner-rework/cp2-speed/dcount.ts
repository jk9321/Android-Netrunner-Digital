/**
 * R-C1 CP2 speed, rev 2's D count (ruling on rev 1, 2026-11-30 16:45Z): the bound on a scratch prototype (patches.ts
 * D_PROTO: a member of the Runner's reading; breach-only questions, a caller's own worth and questions asked inside a run
 * left out; Corp and chance nodes walked in full; a second walk in reverse break order, the max of the two) against the
 * exact walk. Measurement only; nothing here is on the branch's src.
 *
 * MODE=count plays the exact game and, at every question that may be bounded and meets B, asks it bounded too: exact and
 * bounded worths, the gap, `reaches` flips (questions with the line), -Infinity answers, rankRuns' NOTHING line (worth plus
 * the run's click at most 1e-9) crossed, nodes and ms. MODE=play plays with the bound on (the bounded answer is the
 * answer) and writes every pick, for the pick list against MODE=count's (the exact game), and the Corp's main decisions'
 * ms.
 *
 *   ARGS="MODE=count DEAL=batch:1141 B=20000" npx vite-node scripts/runner-rework/cp2-speed/dcount.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { D_PROTO, TRACE, makeTree } from './patches';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const MODE = process.env.MODE ?? 'count';
const [POOL, SEED] = (process.env.DEAL ?? 'batch:1141').split(':');
const B = Number(process.env.B ?? 20000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = {
  batch: '46375938025',
  nrdb: '46377390531',
};
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const G = globalThis as any;

async function main() {
  const dir = makeTree(resolve(`node_modules/.cache/cp2-dcount/${POOL}-${SEED}-${MODE}-${B}`), [...TRACE, ...D_PROTO]);
  const t = await loadTree('dcount', dir);
  const deals: any[] = JSON.parse(readFileSync(`scripts/runner-rework/cp2-speed/deals-${RECORDS[POOL]}.json`, 'utf8'));
  const d = deals.find(x => x.seed === Number(SEED));
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = pool.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = pool.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  t.clear();
  const agents = {
    corp: t.createAgent('corp', 'normal'),
    runner: t.createAgent('runner', 'normal'),
  };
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
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), {
    corp: recorded(agents.corp),
    runner: recorded(agents.runner),
  });
  let nodes = 0;
  let depth = 0;
  let T = 0;
  let step = 0;
  let decMet: string[] | null = null;
  const met: any[] = [];
  const walk = (f: () => any, bound: number | undefined, reverse: boolean) => {
    G.__dB = bound;
    G.__dRev = reverse;
    const n0 = nodes;
    const t0 = now();
    try {
      return { a: f(), n: nodes - n0, ms: now() - t0 };
    } finally {
      G.__dB = undefined;
      G.__dRev = undefined;
    }
  };
  const better = (x: any, y: any) => (y.a.worth > x.a.worth ? y : x);
  // SIZES=1 (F149, 21:14Z): every outermost question of each Corp main decision, eligible or not: its nodes and ms, and
  // whether it repeats an earlier one of the decision by its whole input less the game log (E's narrower key)
  const SIZES = !!process.env.SIZES;
  let dq: {
    n: number;
    elig: number;
    nodes: number;
    ms: number;
    max: number;
    b1k: number;
    b10k: number;
    b20k: number;
    b100k: number;
    rep: number;
    repMs: number;
    repNodes: number;
    keys: Map<string, boolean>;
  } | null = null;
  const sized = (f: () => any, state: any, server: string, options: any, opts: any, eligible: boolean) => {
    const n0 = nodes;
    const t0 = now();
    const a = f();
    if (dq) {
      const n = nodes - n0;
      const ms = now() - t0;
      const line = opts.line !== false;
      const key = `${createHash('sha1')
        .update(JSON.stringify({ ...state, log: undefined }))
        .digest('base64')}|${server}|${JSON.stringify(options)}|${opts.lost ?? ''}|${opts.breachOnly ? 'b' : ''}|${opts.worth ? 'w' : ''}`;
      const prior = dq.keys.get(key);
      dq.n++;
      if (eligible) dq.elig++;
      dq.nodes += n;
      dq.ms += ms;
      dq.max = Math.max(dq.max, n);
      if (n >= 1000) dq.b1k++;
      if (n >= 10000) dq.b10k++;
      if (n >= 20000) dq.b20k++;
      if (n >= 100000) dq.b100k++;
      if (prior !== undefined && (prior || !line) && !opts.worth) {
        dq.rep++;
        dq.repMs += ms;
        dq.repNodes += n;
      }
      if (prior === undefined || (line && !prior)) dq.keys.set(key, line);
    }
    return a;
  };
  G.__f143 = {
    n: () => void nodes++,
    wrap: (f: () => any, state: any, server: string, options: any, opts: any) => {
      if (depth > 0) return f();
      const eligible = !opts.breachOnly && !opts.worth && !state.activeRun;
      if (!eligible || (MODE === 'count' && !B)) {
        if (!SIZES) return f();
        depth++;
        try {
          return sized(f, state, server, options, opts, eligible);
        } finally {
          depth--;
        }
      }
      if (SIZES && MODE === 'count') {
        // The exact walk is the answer: count it, then (at B) the bounded walks as before
        depth++;
        let ex: any;
        try {
          const n0 = nodes;
          const t0 = now();
          ex = {
            a: sized(f, state, server, options, opts, true),
            n: nodes - n0,
            ms: now() - t0,
          };
        } finally {
          depth--;
        }
        if (ex.n < B) return ex.a;
        depth++;
        try {
          return metQ(f, state, server, opts, ex);
        } finally {
          depth--;
        }
      }
      depth++;
      try {
        if (MODE === 'play') {
          const fw = walk(f, B, false);
          if (fw.n <= B) return fw.a;
          const rv = walk(f, B, true);
          if (decMet) decMet.push(server);
          return better(fw, rv).a;
        }
        const ex = walk(f, undefined, false);
        if (ex.n < B) return ex.a;
        return metQ(f, state, server, opts, ex);
      } finally {
        depth--;
      }
    },
  };
  function metQ(f: () => any, state: any, server: string, opts: any, ex: any) {
    const fw = walk(f, B, false);
    const rv = walk(f, B, true);
    const bd = better(fw, rv);
    const click = t.runs.runClick(state);
    const caller = new Error()
      .stack!.split('\n')
      .slice(3, 6)
      .map(x =>
        x
          .trim()
          .replace(/^at /, '')
          .replace(/\(.*\/src\//, '(')
          .replace(/:\d+\)$/, ')')
      )
      .join(' < ');
    met.push({
      T,
      step,
      side: t.core.actingSide(state),
      server,
      line: opts.line !== false,
      caller,
      exact: ex.a.worth,
      fwd: fw.a.worth,
      rev: rv.a.worth,
      bounded: bd.a.worth,
      gap: ex.a.worth - bd.a.worth,
      above: bd.a.worth > ex.a.worth,
      reachesFlip: opts.line !== false && ex.a.reaches && !bd.a.reaches,
      firstFlip: opts.line !== false && ex.a.first !== bd.a.first,
      negInf: !Number.isFinite(bd.a.worth) && Number.isFinite(ex.a.worth),
      nothing: ex.a.worth + click > 1e-9 && !(bd.a.worth + click > 1e-9),
      n: { exact: ex.n, fwd: fw.n, rev: rv.n },
      ms: {
        exact: Math.round(ex.ms),
        fwd: Math.round(fw.ms),
        rev: Math.round(rv.ms),
      },
    });
    return ex.a;
  }
  const corp = agents.corp as any;
  const corpChoose = corp.chooseAction.bind(corp);
  const decs: any[] = [];
  corp.chooseAction = (s: any) => {
    const main = !s.winner && t.core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !t.core.activePrompt(s) && !s.turnStep;
    if (!main) return corpChoose(s);
    decMet = [];
    if (SIZES)
      dq = {
        n: 0,
        elig: 0,
        nodes: 0,
        ms: 0,
        max: 0,
        b1k: 0,
        b10k: 0,
        b20k: 0,
        b100k: 0,
        rep: 0,
        repMs: 0,
        repNodes: 0,
        keys: new Map(),
      };
    const t0 = now();
    let a: any;
    try {
      a = corpChoose(s);
      return a;
    } finally {
      const ms = now() - t0;
      const q = dq
        ? {
            ...dq,
            keys: undefined,
            ms: Math.round(dq.ms),
            repMs: Math.round(dq.repMs),
          }
        : undefined;
      if (ms > 2000 || decMet.length)
        decs.push({
          T: s.turnNumber,
          step,
          ms: Math.round(ms),
          bounded: decMet.length,
          servers: [...new Set(decMet)],
          a: JSON.stringify(a),
          ...(q ? { q } : {}),
        });
      decMet = null;
      dq = null;
    }
  };
  for (; step < MAX_STEPS && !g.state.winner; step++) {
    T = g.state.turnNumber;
    if (!g.step()) break;
  }
  if (process.env.PICKS) writeFileSync(process.env.PICKS, picks.join('\n') + '\n');
  out({
    kind: 'deal',
    mode: MODE,
    pool: POOL,
    seed: Number(SEED),
    B,
    steps: step,
    T: g.state.turnNumber,
    winner: g.state.winner ?? null,
    met,
    decs,
  });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
