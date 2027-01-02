/**
 * R-364's whole games, measurement only: each deal played twice, today's AIs (`base`, the tree of commit beta=<full sha>) and
 * this tree's (`build`). Every agent plays from its own copy of src/, so no cache or switch is shared; the engine and the game
 * loop are this tree's in both arms.
 *   ARGS="from=91000000 per=68 lists=b1001 beta=<sha>" SHARD=0/256 bun scripts/r364/pair.ts     max=<n>: n deals a shard
 *   lists=b1001: the two Corp lists with B-1001 in place of the pool's.
 *   only=<file>: these deals in place of from and per, a JSON list of [range's first seed, place in it] (the ones a stopped runner left out).
 *   held=1: the pairings with a held-back list on either side, totals only: their rows name no list.
 * One JSON line a deal. A game that stopped without a winner has done 0: count it apart, never as a loss.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r364' });
const src = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string): string => src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '91000000')), per = Number(arg('per', '1')), max = Number(arg('max', '1e9')), held = arg('held', '') === '1', beta = arg('beta', ''), only = arg('only', '');
if (!/^[0-9a-f]{40}$/.test(beta)) throw new Error('beta=<full sha> is missing');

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
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool', nrdb: 'data/testDecks/nrdb', ids: 'data/testDecks/identityDecks', value: 'ai/valueModel' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const N = await load(join(root, 'src')), B = await load(today);
const ARMS = { base: { corp: B, runner: B }, build: { corp: N, runner: N } } as const;
type Arm = keyof typeof ARMS;

const pool: any[] = N.pool.STANDARD_POOL_DECKS, back = (d: any): boolean => N.pool.STANDARD_HELD_BACK.includes(d.id);
const all: any[] = [N.nrdb, N.ids].flatMap(m => Object.values(m)).filter(Array.isArray).flat();
const corps = arg('lists', '') === 'b1001' ? ['lib-steal-a-stoke', 'nrdb-dark-fate-but-its'].map(id => all.find(d => d.id === id)) : pool.filter(d => d.side === 'corp');
if (corps.some(d => !d)) throw new Error('a B-1001 list is missing');
const pairings = pool.filter(d => d.side === 'runner').flatMap(runner => corps.map(corp => ({ runner, corp }))).filter(p => (back(p.runner) || back(p.corp)) === held);

/** What the log's new lines say of the run stoppers (B-1001, The Red Room, Anoetic Void): runs they ended, trashes and the credits paid. */
const SYNAPSE = '35058';
const STOPPERS = '(?:B-1001|The Red Room|Anoetic Void)';
const ENDED = new RegExp(`^The run was ended \\(${STOPPERS}\\)`), TRASHED = new RegExp(`^Runner paid (\\d+) \\[credit\\] to trash ${STOPPERS}`);
const kind = (id: string): string => (id.startsWith('remote') ? 'remote' : id);
function play(arm: Arm, seed: number, { runner, corp }: { runner: any; corp: any }): { moves: string[]; out: any } {
  for (const t of [N, B]) t.value.clearBuildTargets();
  const { createInitialGameState } = N.core;
  const g = new N.playout.GameRunner({ ...createInitialGameState(N.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: ARMS[arm].corp.ai.createAgent('corp', 'normal'), runner: ARMS[arm].runner.ai.createAgent('runner', 'normal') });
  const moves: string[] = [], ms: Record<string, number> = { corp: 0, runner: 0 }, runs: Record<string, number> = {}, pts: Record<string, number> = {};
  let stopped = 0, twice = 0, trashed = 0, paid = 0, turn = -1, here = 0;
  // Runs made again the same turn on a server B-1001 ended a run on (`again`), and of those against Synapse the ones whose
  // server took its free install since the turn began (`landed`: a card new there in the Runner's turn)
  let again = 0, landed = 0;
  const ended = new Set<string>(), fresh = new Set<string>(), synapse = g.state.corp.identity?.cardCode === SYNAPSE;
  const at = (st: any, id: string): string[] => { const v = st.corp.servers[id]; return v ? [...v.ice, ...v.root].map((c: any) => c.instanceId) : []; };
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state, t = performance.now();
    if (!g.step()) break;
    ms[g.last.player] += performance.now() - t;
    moves.push(JSON.stringify(g.last));
    const s = g.state;
    if (s.activeRun && !b.activeRun) runs[kind(s.activeRun.server)] = (runs[kind(s.activeRun.server)] ?? 0) + 1;
    if (s.turnNumber !== turn) { turn = s.turnNumber; here = 0; ended.clear(); fresh.clear(); }
    if (synapse && s.activePlayer === 'runner' && b.activePlayer === 'runner') for (const id of Object.keys(s.corp.servers)) { const was = at(b, id); if (at(s, id).some(c => !was.includes(c))) fresh.add(id); }
    if (g.last.type === 'INITIATE_RUN' && ended.has(g.last.targetServerId)) { again++; if (fresh.has(g.last.targetServerId)) landed++; }
    for (const l of s.log.slice(b.log.length)) {
      if (b.activeRun && l.message.startsWith('The run was ended (B-1001)')) ended.add(b.activeRun.server);
      if (ENDED.test(l.message)) { stopped++; if (++here === 2) twice++; }
      const cost = TRASHED.exec(l.message);
      if (cost) { trashed++; paid += Number(cost[1]); }
    }
    if (s.runner.score > b.runner.score) { const at = b.activeRun ? kind(b.activeRun.server) : 'no run'; pts[at] = (pts[at] ?? 0) + s.runner.score - b.runner.score; }
  }
  const s = g.state, dead = /flatline/i.test(s.winReason ?? '');
  return { moves, out: { win: +(s.winner === 'runner'), dead: +dead, done: +!!s.winner, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, stopped, twice, trashed, paid, again, landed, runs, pts, cms: Math.round(ms.corp), rms: Math.round(ms.runner) } };
}

// The deals, each by its range's first seed and its place in it
const deals: [number, number][] = only ? JSON.parse(readFileSync(only, 'utf8')) : Array.from({ length: pairings.length * per }, (_, i) => [from, i]);
for (let k = shard, n = 0; k < deals.length && n < max; k += shards, n++) {
  const [first, i] = deals[k], p = pairings[i % pairings.length], seed = first + i, names = Object.keys(ARMS) as Arm[];
  const row = { seed, ...(held ? {} : { list: p.runner.id, vs: p.corp.id }) };
  try {
    // The arms take turns at going first, so none has the warm caches on every deal
    const turn = Math.floor(i / shards) % names.length, got = {} as Record<Arm, ReturnType<typeof play>>;
    for (const a of [...names.slice(turn), ...names.slice(0, turn)]) got[a] = play(a, seed, p);
    const same = (a: Arm): number => +(got[a].moves.length === got.base.moves.length && got[a].moves.every((m, k) => m === got.base.moves[k]));
    console.log(JSON.stringify({ ...row, same: same('build'), base: got.base.out, build: got.build.out }));
  } catch (e) {
    console.log(JSON.stringify({ ...row, err: String(e).slice(0, 200) }));
  }
}
