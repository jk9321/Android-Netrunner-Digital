/**
 * The Muse plan's check games, measurement only: each deal played twice, today's AIs (`base`, the tree of commit beta=<full sha>)
 * and this tree's on both sides (`build`). Every agent plays from its own copy of src/, so no cache or switch is shared; the
 * engine and the game loop are this tree's in both arms.
 *   ARGS="deck=umbrella from=89000000 per=75 beta=<sha>" SHARD=0/256 bun scripts/r557/games.ts     max=<n>: n deals a shard
 *   deck=umbrella|emerald: that list against the 12 open Corp lists, `per` deals each. deck=held: the held-back list the deck
 *   test turns on for (effectValues.ts searchDeck), totals only: its rows name no list.
 *   only=<file>: these places in the range in place of per, a JSON list (the deals a stopped runner left out).
 * One JSON line a deal. A game that stopped without a winner has done 0: count it apart, never as a loss.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r557' });
const src = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string): string => src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = arg('deck', ''), from = Number(arg('from', '')), per = Number(arg('per', '1')), max = Number(arg('max', '1e9')), beta = arg('beta', ''), only = arg('only', '');
if (!/^[0-9a-f]{40}$/.test(beta) || !['umbrella', 'emerald', 'held'].includes(deck) || !from) throw new Error('deck=, from= and beta=<full sha> are needed');

const root = process.cwd(), today = join(root, 'src-beta');
// Four processes start at once on a runner: git lets one fetch at a time, and the first finished copy is the one all read
if (!existsSync(today)) {
  for (let go = 0; ; go++) {
    try { execSync(`git cat-file -e ${beta}^{tree} 2>/dev/null || git fetch --depth=1 origin ${beta}`); break; } catch (e) { if (go === 20) throw e; execSync('sleep 3'); }
  }
  const own = `${today}.${process.pid}`;
  mkdirSync(own, { recursive: true });
  execSync(`git archive ${beta} src | tar -x --strip-components=1 -C ${own}`);
  try { renameSync(own, today); } catch { rmSync(own, { recursive: true, force: true }); }
}
// In this order: the engine's index first (its modules register with each other as they load)
const load = async (at: string): Promise<any> => {
  const got: any = {};
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool', value: 'ai/valueModel', fx: 'ai/effectValues', pricing: 'ai/pricing' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const N = await load(join(root, 'src')), B = await load(today);
const ARMS = { base: B, build: N } as const;
type Arm = keyof typeof ARMS;

const pool: any[] = N.pool.STANDARD_POOL_DECKS, back = (d: any): boolean => N.pool.STANDARD_HELD_BACK.includes(d.id);
const corps = pool.filter(d => d.side === 'corp' && !back(d)), held = deck === 'held';
const begin = (seed: number, corp: any, runner: any): any => ({ ...N.core.createInitialGameState(N.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } });
const on = (d: any): boolean => N.pricing.agentDecision('runner', () => N.fx.searchDeck(begin(1, corps[0], d)));
const lists = pool.filter(d => d.side === 'runner' && back(d) === held && (held || d.id.includes(deck)) && on(d));
if (lists.length !== 1 || corps.length !== 12) throw new Error(`lists ${lists.length}, Corps ${corps.length}`);

/** What killed a flatlined Runner, as the log's damage line says it. */
const killer = (s: any): string => {
  const lines: string[] = s.log.map((l: any) => l.message), at = lines.findLastIndex(x => x.includes('the Runner was flatlined'));
  return /\(([^()]*(?:\([^()]*\))?[^()]*)\)\.?$/.exec(lines[at] ?? '')?.[1] ?? '';
};
function play(arm: Arm, seed: number, corp: any, runner: any): { moves: string[]; out: any } {
  for (const t of [N, B]) t.value.clearBuildTargets();
  const { ai } = ARMS[arm];
  const g = new N.playout.GameRunner(begin(seed, corp, runner), { corp: ai.createAgent('corp', 'normal'), runner: ai.createAgent('runner', 'normal') });
  const moves: string[] = [], ms: Record<string, number> = { corp: 0, runner: 0 };
  // The Runner's choices over 20 s and over 60 s, and its slowest
  let over20 = 0, over60 = 0, slowest = 0, muse = 0;
  // Gauss and Euler put down (they are best on the turn they land), and those with no run from there to the turn's end
  let landed = 0, unrun = 0, fresh = new Set<string>();
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state, t = performance.now();
    if (!g.step()) break;
    const d = performance.now() - t;
    ms[g.last.player] += d;
    moves.push(JSON.stringify(g.last));
    for (const c of g.state.runner.rig.programs) {
      if (!['26024', '26087'].includes(c.cardCode) || b.runner.rig.programs.some((x: any) => x.instanceId === c.instanceId)) continue;
      landed++;
      fresh.add(c.instanceId);
    }
    if (g.state.activeRun) fresh.clear();
    if (g.state.activePlayer !== b.activePlayer || g.state.winner) {
      unrun += fresh.size;
      fresh = new Set();
    }
    if (g.last.player !== 'runner') continue;
    over20 += +(d > 20_000);
    over60 += +(d > 60_000);
    slowest = Math.max(slowest, d);
    const down = (s: any): number => s.runner.rig.programs.filter((c: any) => c.cardCode === '34091').length;
    muse += Math.max(0, down(g.state) - down(b));
  }
  const s = g.state, dead = /flatline/i.test(s.winReason ?? '');
  return { moves, out: { win: +(s.winner === 'runner'), dead: +dead, ...(dead && !held ? { by: killer(s) } : {}), done: +!!s.winner, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, muse, landed, unrun, n: moves.length, cms: Math.round(ms.corp), rms: Math.round(ms.runner), over20, over60, slowest: Math.round(slowest) } };
}

const deals: number[] = only ? JSON.parse(readFileSync(only, 'utf8')) : Array.from({ length: corps.length * per }, (_, i) => i);
for (let k = shard, n = 0; k < deals.length && n < max; k += shards, n++) {
  const i = deals[k], corp = corps[i % corps.length], seed = from + i;
  const row = { seed, ...(held ? {} : { deck, vs: corp.id }) };
  try {
    // The arms take turns at going first, so neither has the warm caches on every deal
    const names: Arm[] = Math.floor(i / shards) % 2 === i % 2 ? ['base', 'build'] : ['build', 'base'], got = {} as Record<Arm, ReturnType<typeof play>>;
    for (const a of names) got[a] = play(a, seed, corp, lists[0]);
    const same = +(got.build.moves.length === got.base.moves.length && got.build.moves.every((m, j) => m === got.base.moves[j]));
    console.log(JSON.stringify({ ...row, same, base: got.base.out, build: got.build.out }));
  } catch (e) {
    console.log(JSON.stringify({ ...row, err: String(e).slice(0, 200) }));
  }
}
