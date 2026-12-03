/**
 * R-C2 Part 2a step 0 (brief netrunner-ai/runner-rework/briefs/rc2-part2a-one-scale.md rev 1; red team S4): the server a
 * run event's prompt is answered with against the server its row was ranked on. Count only: each tree is a copy of a src
 * with one play-identical hook (scoreMain's server-prompt and Window rows report the server bestServer ranked them on).
 *
 * Trees: `base` (BASE's src, from git: the commit before step 0) and `branch` (this checkout's src). Each deal is played
 * by each tree's own Normal agents, and on each tree's game:
 *   played   the deciding Runner's picks that open a Runner server prompt (a run event or ability: Jailbreak, Overclock,
 *            Tread Lightly, Red Team, Window of Opportunity ...), by card
 *   differs  of those, the ones whose server answered at that prompt (the game's own answer) is not the server the pick's
 *            row was ranked on (the top-level ranking's own bestServer: the first one asked for that action in the decision)
 *   changed  at every top-level Runner server prompt of the game, the other tree's answer (a fresh agent with the playing
 *            Runner's memory) against the game's answer: the answered-server changes (per game)
 *   control  the same tree's fresh agent against the game's answer (0 expected: the fresh agent is the playing one's twin)
 * Target after step 0 (the brief): `differs` 0 on the branch's game, except the walk-scale exceptions it names (R-189:
 * Hannah's click back, which the ranking prices on the walk's scale on success only).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/rc2/step0-server.ts -- BASE=<sha> POOL=batch,nrdb
 *   ARGS="BASE=10c66435 POOL=batch DEALS=1001" npx vite-node scripts/archive/runner-rework/rc2/step0-server.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { armSource } from '../../../tag-owner/trees';
import { type Patch, type Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2s0-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const G = globalThis as any;
const g = '(globalThis as any)';

/** The ranked server: scoreMain's two bestServer rows (the server prompt's, Window of Opportunity's), reported as asked. */
const HOOKS: Patch[] = [
  {
    file: 'ai/runnerAI.ts',
    at: '      const best = bestServer(paidView, prompt.options.map(o => o.id), () => options).worth; // reader 1, the best alone (C6)',
    to: `      const __b = bestServer(paidView, prompt.options.map(o => o.id), () => options); ${g}.__s0?.(action, __b.server); const best = __b.worth;`,
    optional: true,
  },
  {
    file: 'ai/runnerAI.ts',
    at: '        const best = bestServer({ ...ready, runner: { ...ready.runner, clicks: state.runner.clicks } }, ask.options.map(o => o.id), () => options).worth;',
    to: `        const __b = bestServer({ ...ready, runner: { ...ready.runner, clicks: state.runner.clicks } }, ask.options.map(o => o.id), () => options); ${g}.__s0?.(action, __b.server); const best = __b.worth;`,
    optional: true,
  },
  // R-C2 Part 2a's two rows (runnerAI.ts scoreMain): the same report from the lined ask (bestLine)
  {
    file: 'ai/runnerAI.ts',
    at: '      const best = bestLine(paidView, prompt.options.map(o => o.id), () => options); // reader 1, the best alone (C6)',
    to: `      const best = bestLine(paidView, prompt.options.map(o => o.id), () => options); ${g}.__s0?.(action, best.server);`,
    optional: true,
  },
  {
    file: 'ai/runnerAI.ts',
    at: '        return this.onBoard(bestLine(board, ask.options.map(o => o.id), () => options), board, before);',
    to: `        const __b = bestLine(board, ask.options.map(o => o.id), () => options); ${g}.__s0?.(action, __b.server); return this.onBoard(__b, board, before);`,
    optional: true,
  },
];

const actionKey = (a: any) => `${a?.type}:${a?.cardInstanceId ?? ''}:${a?.abilityIndex ?? ''}`;
let capture: Map<string, string | null> | null = null;
G.__s0 = (action: any, server: string | null) => {
  if (!capture) return;
  const k = actionKey(action);
  if (!capture.has(k)) capture.set(k, server);
};

let T: Record<string, Tree> = {};
const isServerPrompt = (t: Tree, s: any) => {
  const p = t.core.activePrompt(s);
  return !s.activeRun && p?.kind === 'effect_choice' && p.side === 'runner' && p.options.length > 0 && p.options.every((o: any) => s.corp.servers[o.id]);
};
const isMainBoard = (t: Tree, s: any): boolean => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && t.core.actingSide(s) === 'runner' && s.runner.clicks > 0;
const bump = (c: Record<string, number>, k: string, n = 1) => void (c[k] = (c[k] ?? 0) + n);

function freshAnswer(t: Tree, memory: Map<string, string>, s: any): string | null {
  const a = t.createAgent('runner', 'normal');
  for (const [k, v] of memory) a.knownCards().set(k, v);
  const act = a.chooseAction(structuredClone(s));
  return act?.type === 'RESOLVE_PROMPT' ? (act.choice?.optionId ?? null) : null;
}

function playDeal(name: string, pool: string, d: Deal) {
  const t = T[name];
  const other = T[name === 'base' ? 'branch' : 'base'];
  for (const x of Object.values(T)) x.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: t.createAgent('runner', 'normal'), corp: t.createAgent('corp', 'normal') };
  const gr = new t.GameRunner(t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  const n: Record<string, number> = {};
  const cards: Record<string, { played: number; differs: number }> = {};
  const rows: any[] = [];
  let pending: { code: string; ranked: string | null | undefined; T: number } | null = null;
  for (let i = 0; i < MAX_STEPS && !gr.state.winner; i++) {
    const s = gr.state;
    const main = isMainBoard(t, s);
    const prompt = isServerPrompt(t, s);
    let otherAns: string | null = null;
    let ctrl: string | null = null;
    if (prompt) {
      // Asked before the step, on the board the game answers (no capture: these fresh agents' rankings are not the game's)
      const mem = new Map<string, string>(agents.runner.knownCards());
      for (const x of Object.values(T)) x.clear();
      otherAns = freshAnswer(other, mem, s);
      for (const x of Object.values(T)) x.clear();
      ctrl = freshAnswer(t, mem, s);
      for (const x of Object.values(T)) x.clear();
    }
    if (main) capture = new Map();
    let stepped: boolean;
    try {
      stepped = gr.step();
    } finally {
      const cap = capture;
      capture = null;
      if (main && cap) {
        const pick = gr.last;
        if (pick && (pick.type === 'PLAY_OPERATION_OR_EVENT' || pick.type === 'USE_ABILITY') && isServerPrompt(t, gr.state)) {
          const code = t.core.findCardAnywhere(s, pick.cardInstanceId)?.cardCode ?? '?';
          pending = { code, ranked: cap.get(actionKey(pick)), T: s.turnNumber };
        } else if (main) pending = null;
      }
    }
    if (!stepped) break;
    if (prompt) {
      const ans = gr.last?.type === 'RESOLVE_PROMPT' && gr.last.player === 'runner' ? (gr.last.choice?.optionId ?? null) : null;
      bump(n, 'prompts');
      if (otherAns !== ans) bump(n, 'changed');
      if (ctrl !== ans) bump(n, 'control');
      if (pending) {
        const c = (cards[pending.code] ??= { played: 0, differs: 0 });
        c.played++;
        bump(n, 'played');
        if (pending.ranked === undefined) bump(n, 'unranked');
        else if (pending.ranked !== ans) {
          c.differs++;
          bump(n, 'differs');
          rows.push({ T: pending.T, code: pending.code, ranked: pending.ranked, answered: ans, clicks: s.runner.clicks });
        }
        pending = null;
      }
    }
  }
  out({ kind: 'deal', tree: name, pool, seed: d.seed, winner: gr.state.winner ?? null, n, cards, rows });
}

async function main() {
  const t0 = Date.now();
  const base = process.env.BASE;
  // A full SHA: a runner's shallow clone fetches the base by id, and GitHub refuses an abbreviated one (run 46684633461)
  if (!base || !/^[0-9a-f]{40}$/.test(base)) throw new Error('BASE=<full 40-character sha> is needed');
  rmSync(root, { recursive: true, force: true });
  process.env.ARM_BASE = base;
  const baseSrc = armSource(join(root, 'git'), shard);
  T = { base: await loadTree('base', makeTree(root, 'base', HOOKS, baseSrc)), branch: await loadTree('branch', makeTree(root, 'branch', HOOKS)) };
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base });
  for (const { pool, d } of mine) {
    for (const name of ['base', 'branch']) {
      try {
        playDeal(name, pool, d);
      } catch (e) {
        out({ kind: 'error', tree: name, pool, seed: d.seed, error: (e as Error).stack?.slice(0, 500) });
      }
    }
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2s0-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
