/**
 * R-C1 CP2 speed, F144 trace (brief rc1-cp2-speed-f143-f144.md, step 1): a scratch copy of src with passive hooks plays a
 * deal; inside each Corp main decision from T_FROM on, every top-level prompt answer (answerPrompt with no chain position)
 * is counted by the prompt's source card and step: calls, evaluate calls inside, ms, and how many of its boards repeat an
 * earlier board of the decision (the whole state, and the state with the stack's order left out).
 *   ARGS="POOL=nrdb DEAL=1271 T_FROM=16 T_TO=18" npx vite-node scripts/archive/runner-rework/cp2-speed/trace-muse.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { serialize } from 'node:v8';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { loadTree } from '../../../runner-rework/facts-trees';
import { MUSE, MUSE_BUDGET, MUSE_SCORES, makeTree } from '../../../runner-rework/cp2-speed/patches';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const POOL = process.env.POOL ?? 'nrdb';
const DEAL = Number(process.env.DEAL ?? 1271);
const T_FROM = Number(process.env.T_FROM ?? 0);
const T_TO = Number(process.env.T_TO ?? 999);
const RECORDS: Record<string, string> = { batch: '46375938025', nrdb: '46377390531' };
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const hash = (x: unknown) => createHash('sha1').update(serialize(x)).digest('hex').slice(0, 12);

async function main() {
  const dir = makeTree(resolve(`node_modules/.cache/f144/${POOL}-${DEAL}`), [...MUSE, ...MUSE_SCORES, ...MUSE_BUDGET]);
  const t = await loadTree('trace', dir);
  const deals: any[] = JSON.parse(readFileSync(`scripts/runner-rework/cp2-speed/deals-${RECORDS[POOL]}.json`, 'utf8'));
  const d = deals.find(x => x.seed === DEAL);
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = pool.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = pool.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
  out({ kind: 'start', pool: POOL, deal: DEAL, corp: d.corpDeck, runner: d.runnerDeck });
  let D: any = null;
  let evals = 0;
  let depth = 0;
  const groups = { answers: 0, options: 0, codes: 0, sameCodeGroups: 0, sameCodeEqual: 0, sameCodeDiff: 0, maxDiff: 0, redo: 0, redoEvals: 0, oneStepOptions: 0 };
  let redoAt = -1;
  let cur: any[] | null = null;
  (globalThis as any).__f144 = {
    ev: () => void evals++,
    redo: (state: any) => {
      const p = t.core.activePrompt(state);
      if (D && cur && p?.source?.cardCode === '34091') {
        groups.redo++;
        redoAt = evals;
        cur.length = 0;
      }
    },
    scored: (state: any, prompt: any, action: any, score: number, depth: number, oneStep: boolean) => {
      if (!D || !cur || depth !== 0 || prompt?.source?.cardCode !== '34091' || prompt.source.step !== 'install') return;
      if (oneStep) groups.oneStepOptions++;
      if (cur.length >= (prompt.candidateIds?.length ?? 99) + 1 && (groups as any).stacks === undefined)
        (groups as any).stacks = new Error()
          .stack!.split('\n')
          .slice(2, 30)
          .map(x => x.trim().replace(/\(.*\/src\//, '('))
          .join(' < ');
      const ids = action.choice?.cardInstanceIds ?? [];
      const card = ids[0] ? t.core.findCardAnywhere(state, ids[0]) : null;
      const zone = !card ? '-' : state.runner.stack.some((c: any) => c.instanceId === ids[0]) ? 'stack' : state.runner.heap.some((c: any) => c.instanceId === ids[0]) ? 'heap' : 'grip';
      const tf = (action.choice?.trashFirst ?? action.trashFirst ?? [])
        .map((x: string) => t.core.findCardAnywhere(state, x)?.cardCode ?? x)
        .sort()
        .join('+');
      if (!(groups as any).sample) (groups as any).sample = JSON.stringify(action).slice(0, 300);
      cur.push({ code: card ? `${card.cardCode}@${zone}/${tf}` : 'none', score });
    },
    wrap: (f: () => any, state: any, side: string) => {
      if (!D || depth > 0) return f();
      const p = t.core.activePrompt(state);
      const src = p && 'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : (p?.kind ?? '-');
      depth++;
      const muse = src === '34091:install';
      if (muse) cur = [];
      const e0 = evals;
      const t0 = now();
      try {
        return f();
      } finally {
        depth--;
        if (muse && cur) {
          if (redoAt >= 0) groups.redoEvals += redoAt - e0;
          redoAt = -1;
          groups.answers++;
          groups.options += cur.length;
          const by = new Map<string, number[]>();
          for (const x of cur) by.set(x.code, [...(by.get(x.code) ?? []), x.score]);
          groups.codes += by.size;
          for (const list of by.values()) {
            if (list.length < 2) continue;
            groups.sameCodeGroups++;
            if (list.every(v => v === list[0])) groups.sameCodeEqual++;
            else {
              groups.sameCodeDiff++;
              groups.maxDiff = Math.max(groups.maxDiff, Math.max(...list) - Math.min(...list));
            }
          }
          cur = null;
        }
        const k = `${side} ${src}`;
        const row = (D.by[k] ??= { calls: 0, evals: 0, ms: 0, full: new Set(), noStack: new Set(), repFull: 0, repFullEvals: 0, repNoStack: 0, repNoStackEvals: 0, options: 0 });
        const e = evals - e0;
        row.calls++;
        row.evals += e;
        row.ms += now() - t0;
        row.options += p?.kind === 'effect_cards' ? p.candidateIds.length : p?.kind === 'effect_choice' ? p.options.length : 0;
        if (src.startsWith('34091')) {
          const fh = hash(state);
          const ns = hash({ ...state, runner: { ...state.runner, stack: [...state.runner.stack].map((x: any) => x.instanceId).sort() } });
          if (row.full.has(fh)) {
            row.repFull++;
            row.repFullEvals += e;
          } else row.full.add(fh);
          if (row.noStack.has(ns)) {
            row.repNoStack++;
            row.repNoStackEvals += e;
          } else row.noStack.add(ns);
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
    D = { by: {} };
    const e0 = evals;
    const t0 = now();
    try {
      return corpChoose(s);
    } finally {
      const by = Object.fromEntries(
        Object.entries(D.by)
          .sort((a: any, b: any) => b[1].evals - a[1].evals)
          .slice(0, 6)
          .map(([k, v]: any) => [
            k,
            {
              calls: v.calls,
              evals: v.evals,
              ms: Math.round(v.ms),
              optionsPerCall: Math.round((v.options / v.calls) * 10) / 10,
              ...(k.includes('34091')
                ? { distinctFull: v.full.size, repFull: v.repFull, repFullEvals: v.repFullEvals, distinctNoStack: v.noStack.size, repNoStack: v.repNoStack, repNoStackEvals: v.repNoStackEvals }
                : {}),
            },
          ]),
      );
      out({ kind: 'dec', T: s.turnNumber, step, ms: Math.round(now() - t0), evals: evals - e0, groups, by });
      D = null;
    }
  };
  for (; step < 6000 && !g.state.winner && g.state.turnNumber <= T_TO; step++) if (!g.step()) break;
  out({ kind: 'end', T: g.state.turnNumber, steps: step });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
