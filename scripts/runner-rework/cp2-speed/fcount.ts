/**
 * R-C1 CP2 speed, rev 2's F144 (iii) count (ruling on rev 1, 2026-11-30 16:45Z; red team F-2, F-3, F-4): what scoring one
 * answer per group of copies would save, with the red team's key, and the value differences inside each group today.
 * Measurement only: a scratch copy of this checkout's src with passive hooks (patches.ts MUSE, MUSE_SCORES, MUSE_BUDGET).
 *
 * Two answers of one prompt are copies when they are equal except for the instance ids of the cards they name, and every
 * named card is in a loose zone (stack, heap, grip, HQ, R&D; faceup and facedown Archives apart) with no instance state
 * (the card equals a fresh instance but for its id). A make-room answer's trash-first list stays in the key by instance
 * id. A named card's code is in the key only where the deciding side's pricing knows it (its hand's known set, or a null
 * set: every card known) or in a public zone (heap, faceup Archives); otherwise its instance id (no merge). The variant
 * `shown` also keys by code a card in the decider's own deck that the prompt shows (a search), for comparison.
 *
 * Per answered prompt at the top of a chain (every prompt, both sides): its options, the groups under each key, the
 * evaluate calls the copies after the first of each group took, the largest score difference inside a group, and whether
 * the pick would change (the best answer is not its group's first). Summed per source per deal.
 *
 *   SHARD=0/256 npx vite-node scripts/runner-rework/cp2-speed/fcount.ts -- POOL=batch,nrdb
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { MUSE, MUSE_BUDGET, MUSE_SCORES, makeTree } from './patches';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/cp2-fcount', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

const BASE_KEYS = new Set(['instanceId', 'cardCode', 'isRezzed', 'advancementCounters', 'tokens', 'hostedCardIds']);
/** No instance state: a fresh instance but for its id (no counters, tokens, hosted cards, marks or any other field set). */
function plainCard(c: any): boolean {
  if (c.isRezzed || c.advancementCounters || Object.values(c.tokens ?? {}).some(v => v) || (c.hostedCardIds ?? []).length) return false;
  for (const [k, v] of Object.entries(c)) if (!BASE_KEYS.has(k) && v !== undefined && v !== false && !(Array.isArray(v) && !v.length)) return false;
  return true;
}
/** The loose zone a card is in, or null (installed, scored, hosted, nowhere). */
function zoneOf(s: any, id: string): { zone: string; card: any } | null {
  const zones: [string, any[]][] = [
    ['stack', s.runner.stack],
    ['heap', s.runner.heap],
    ['grip', s.runner.grip],
    ['hq', s.corp.hq],
    ['rd', s.corp.rd],
    ['archUp', s.corp.archives.faceUp],
    ['archDown', s.corp.archives.faceDown],
  ];
  for (const [zone, list] of zones) {
    const card = list.find((c: any) => c.instanceId === id);
    if (card) return { zone, card };
  }
  return null;
}

async function main() {
  const dir = makeTree(root, [...MUSE, ...MUSE_SCORES, ...MUSE_BUDGET]);
  const t = await loadTree('fcount', dir);
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const sources = dealsOf(POOLS, DEALS);
  out({ kind: 'start', shard, shards, sources: sources.length });
  for (let i = shard; i < sources.length; i += shards) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool: sources[i].pool, seed: sources[i].d.seed });
      continue;
    }
    const { pool: p, d } = sources[i];
    try {
      deal(t, pool, p, d);
    } catch (e) {
      out({ kind: 'error', pool: p, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}

function deal(t: any, decks: any[], p: string, d: any) {
  t.clear();
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
  type Opt = { strict: string; shown: string; score: number; ev: number; where?: string };
  type Open = { src: string; side: string; opts: Opt[]; ev: number; one: boolean; shownIds: Set<string> };
  const open: Open[] = [];
  const bySrc: Record<string, any> = {};
  /** The answer's key with each named card's identity token (code or instance id) and zone in place of its id. */
  const keyOf = (s: any, side: string, action: any, prompt: any, shownIds: Set<string>, shown: boolean): string => {
    const names: Set<string> = new Set();
    if (action?.type === 'RESOLVE_PROMPT') {
      const ch = action.choice;
      if (ch.kind === 'effect_cards') ch.cardInstanceIds.forEach((id: string) => names.add(id));
      if (ch.kind === 'effect_choice') for (const m of String(ch.optionId).match(/inst-\d+/g) ?? []) names.add(m);
    }
    if (prompt?.source?.data?.install && typeof prompt.source.data.cardId === 'string') names.add(prompt.source.data.cardId);
    const known = t.pricing.pricing().known[side] as Set<string> | null;
    const hand = side === 'runner' ? 'grip' : 'hq';
    const deck = side === 'runner' ? 'stack' : 'rd';
    const token: Record<string, string> = {};
    for (const id of names) {
      const z = zoneOf(s, id);
      if (!z || !plainCard(z.card)) return `unique|${JSON.stringify(action)}`;
      const public_ = z.zone === 'heap' || z.zone === 'archUp';
      const knows = public_ || (z.zone === hand && (known === null || known.has(id))) || (shown && z.zone === deck && shownIds.has(id));
      token[id] = `${z.zone}:${knows ? z.card.cardCode : id}`;
    }
    const ch = action.choice ? { ...action.choice } : undefined;
    if (ch?.cardInstanceIds) ch.cardInstanceIds = ch.cardInstanceIds.map((id: string) => token[id] ?? id);
    if (ch?.optionId) ch.optionId = String(ch.optionId).replace(/inst-\d+/g, (m: string) => token[m] ?? m);
    const data = prompt?.source?.data?.cardId && token[prompt.source.data.cardId] ? token[prompt.source.data.cardId] : '';
    return JSON.stringify({ ...action, ...(ch ? { choice: ch } : {}), data });
  };
  /** WHERE=1: each named card's zone, its position there and the zone's codes in order (why a group's copies differ). */
  const whereOf = (s: any, action: any, prompt: any): string => {
    const ids = new Set<string>();
    const ch = action?.choice;
    if (ch?.kind === 'effect_cards') ch.cardInstanceIds.forEach((id: string) => ids.add(id));
    if (ch?.kind === 'effect_choice') for (const m of String(ch.optionId).match(/inst-\d+/g) ?? []) ids.add(m);
    if (prompt?.source?.data?.install && typeof prompt.source.data.cardId === 'string') ids.add(prompt.source.data.cardId);
    const zones: Record<string, any[]> = { grip: s.runner.grip, stack: s.runner.stack, heap: s.runner.heap, hq: s.corp.hq, rd: s.corp.rd };
    return [...ids].map(id => {
      for (const [z, list] of Object.entries(zones)) {
        const i = list.findIndex((c: any) => c.instanceId === id);
        if (i >= 0) return `${id} ${z}@${i} [${list.map((c: any) => c.cardCode).join(',')}]`;
      }
      return `${id} ?`;
    }).join('; ');
  };
  (globalThis as any).__f144 = {
    ev: () => {
      if (open.length) open[open.length - 1].ev++;
    },
    scored: (s: any, prompt: any, action: any, score: number, depth: number, oneStep?: boolean) => {
      const top = open[open.length - 1];
      if (!top || depth !== 0) return;
      if (oneStep) {
        top.one = true;
        return;
      }
      const ev = top.ev - top.opts.reduce((a, o) => a + o.ev, 0);
      const where = process.env.WHERE ? whereOf(s, action, prompt) : undefined;
      top.opts.push({ strict: keyOf(s, top.side, action, prompt, top.shownIds, false), shown: keyOf(s, top.side, action, prompt, top.shownIds, true), score, ev, where });
    },
    wrap: (f: () => any, state: any, side: string) => {
      const pr = t.core.activePrompt(state);
      const src = pr && 'source' in pr ? `${pr.source.cardCode}:${pr.source.step ?? ''}` : (pr?.kind ?? '-');
      // The cards the prompt shows from the decider's own deck (a search lists them as its choices)
      const shownIds = new Set<string>();
      for (const id of JSON.stringify(pr ?? {}).match(/inst-\d+/g) ?? []) shownIds.add(id);
      const o: Open = { src, side, opts: [], ev: 0, one: false, shownIds };
      open.push(o);
      try {
        return f();
      } finally {
        open.pop();
        if (!o.one && o.opts.length > 1) {
          const s = (bySrc[`${side}|${src}`] ??= { n: 0, opts: 0, ev: 0, strict: { groups: 0, saved: 0, diffGroups: 0, maxDiff: 0, pickMoves: 0 }, shown: { groups: 0, saved: 0, diffGroups: 0, maxDiff: 0, pickMoves: 0 } });
          s.n++;
          s.opts += o.opts.length;
          s.ev += o.ev;
          const best = o.opts.reduce((b, x) => (x.score > b.score ? x : b), o.opts[0]);
          for (const k of ['strict', 'shown'] as const) {
            const groups = new Map<string, Opt[]>();
            for (const x of o.opts) (groups.get(x[k]) ?? groups.set(x[k], []).get(x[k])!).push(x);
            const a = s[k];
            a.groups += groups.size;
            for (const list of groups.values()) {
              a.saved += list.slice(1).reduce((n, x) => n + x.ev, 0);
              const diff = Math.max(...list.map(x => x.score)) - Math.min(...list.map(x => x.score));
              if (diff > 0) a.diffGroups++;
              if (process.env.WHERE && k === 'strict' && diff > 1e-9 && a.diffGroups <= 3) out({ kind: 'where', src, side, list: list.map(x => ({ score: x.score, where: x.where })) });
              a.maxDiff = Math.max(a.maxDiff, diff);
            }
            if (groups.get(best[k])![0] !== best && groups.get(best[k])![0].score !== best.score) a.pickMoves++;
          }
        }
      }
    },
  };
  let step = 0;
  for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
  (globalThis as any).__f144 = undefined;
  out({ kind: 'deal', pool: p, seed: d.seed, steps: step, bySrc });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
