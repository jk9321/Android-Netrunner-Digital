/**
 * One price for an extra access, whole games, measurement only: each deal played three times, the code without it (`base`, the
 * tree of commit base=<full sha>), this tree's on both sides (`both`), and this tree's Corp against the base's Runner (`corp`).
 * Every agent plays from its own copy of src/, so no cache or switch is shared; the engine and the game loop are this tree's in
 * every arm, and every reading below is the base's, on a copy of the board, so the arms are read alike and no pick is touched.
 *   ARGS="from=89900000 per=19 base=<sha>" SHARD=0/256 bun scripts/r563/pair.ts     max=<n>: n deals a shard
 *   held=1: the pairings with a held-back list on either side, totals only: their rows name no list and no card.
 *   only=<file>: these deals in place of from and per, a JSON list of [range's first seed, place in it] (the ones a stopped runner left out). read=0: no readings (a check
 *   that they change no move).
 * One JSON line a deal. A game that stopped without a winner has done 0: count it apart, never as a loss.
 * An arm's readings: odds, R&D's agenda odds as the Runner reads them at each of its turns' start; rd, one row a run that is to
 * breach R&D as it begins, [Runner turn, cards it could access, cards accessed in R&D, points stolen]; hq, the same for HQ;
 * inst, [card, turn it goes down, turn it leaves the rig or 0] for each installed card that gives accesses; play, [card, turn] for events; breach, the R&D and HQ breaches
 * made with such a card in the rig; twin, The Twinning's copies [discarded to hand size, in hand as the game ends].
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r563' });
const src = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string): string => src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '89900000')), per = Number(arg('per', '1')), max = Number(arg('max', '1e9')), held = arg('held', '') === '1', base = arg('base', ''), only = arg('only', ''), reads = arg('read', '1') !== '0';
if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('base=<full sha> is missing');

const root = process.cwd(), today = join(root, 'src-base');
// Four processes start at once on a runner: git lets one fetch at a time, and the first finished copy is the one all read
if (!existsSync(today)) {
  for (let go = 0; ; go++) {
    try { execSync(`git cat-file -e ${base}^{tree} 2>/dev/null || git fetch --depth=1 origin ${base}`); break; } catch (e) { if (go === 20) throw e; execSync('sleep 3'); }
  }
  const own = `${today}.${process.pid}`;
  mkdirSync(own, { recursive: true });
  execSync(`git archive ${base} src | tar -x --strip-components=1 -C ${own}`);
  try { renameSync(own, today); } catch { rmSync(own, { recursive: true, force: true }); }
}
// In this order: the engine's index first (its modules register with each other as they load)
const load = async (at: string): Promise<any> => {
  const got: any = {};
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool', value: 'ai/valueModel', pool2: 'ai/hiddenPool', access: 'ai/accessPrices', inRun: 'ai/runner/inRun', fx: 'core/engine/cardEffects' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const N = await load(join(root, 'src')), B = await load(today);
/** The cards that give extra accesses, by their text (Conduit, Docklands Pass, The Twinning, Jailbreak); an identity is not one. */
const gives = (code: string): boolean => {
  const d = N.core.getCardDefinition(code);
  return d.type_code !== 'identity' && /access(?: up to)? \w+ additional cards?|access that many additional cards/i.test(d.text ?? '');
};
/** The server a run that has just begun is to breach, and how many of its random cards it could access: the run card's, the rig's and the offered ones in. */
const couldAccess = (state: any): { at: string; n: number } | undefined => {
  const s = structuredClone(state), run = s.activeRun, o = B.inRun.inRunOptions(s, undefined);
  if (o.noBreach) return undefined;
  const at = o.breachAs ?? B.access.breachedServer(run), before = o.extraAccesses ?? 0;
  if (at !== 'rd' && at !== 'hq') return undefined;
  const more = B.access.breachAccesses(s, at, { runServer: run.server, before }), me = s.runner.identity;
  // Mercury's once-a-turn offer is a prompt of its own, in no count of the rig's
  const mercury = /^Mercury/.test(N.core.cardDef(me).title) && N.fx.turnFlag(s, N.fx.onceKey(me)) === 0 ? 1 : 0;
  return { at, n: 1 + before + more.accesses + more.offered + mercury };
};
const ARMS = { base: { corp: B, runner: B }, both: { corp: N, runner: N }, corp: { corp: N, runner: B } } as const;
type Arm = keyof typeof ARMS;

const pool: any[] = N.pool.STANDARD_POOL_DECKS, back = (d: any): boolean => N.pool.STANDARD_HELD_BACK.includes(d.id);
const pairings = pool.filter(d => d.side === 'runner').flatMap(runner => pool.filter(d => d.side === 'corp').map(corp => ({ runner, corp }))).filter(p => (back(p.runner) || back(p.corp)) === held);

/** What killed a flatlined Runner, as the log's damage line says it. */
const killer = (s: any): string => {
  const lines: string[] = s.log.map((l: any) => l.message), at = lines.findLastIndex(x => x.includes('the Runner was flatlined'));
  return /\(([^()]*(?:\([^()]*\))?[^()]*)\)\.?$/.exec(lines[at] ?? '')?.[1] ?? '';
};
const newProgram = (b: any, s: any): boolean => s.runner.rig.programs.some((c: any) => !b.runner.rig.programs.some((d: any) => d.instanceId === c.instanceId));
const kind = (id: string): string => (id.startsWith('remote') ? 'remote' : id);
function play(arm: Arm, seed: number, { runner, corp }: { runner: any; corp: any }): { moves: string[]; out: any } {
  for (const t of [N, B]) t.value.clearBuildTargets();
  const { createInitialGameState } = N.core;
  const g = new N.playout.GameRunner({ ...createInitialGameState(N.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: ARMS[arm].corp.ai.createAgent('corp', 'normal'), runner: ARMS[arm].runner.ai.createAgent('runner', 'normal') });
  const moves: string[] = [], ms: Record<string, number> = { corp: 0, runner: 0 }, runs: Record<string, number> = {}, pts: Record<string, number> = {};
  // Programs the Runner installs at an ice it encounters (runner/runInstall.ts): the runs with one, and how many of those got in
  let put = 0, putIn = 0, now = false;
  const odds: number[] = [], rows: Record<string, number[][]> = { rd: [], hq: [] }, inst: [string, number, number, string][] = [], uses: [string, number][] = [], breach = { rd: 0, hq: 0 }, twin = [0, 0];
  const twins = (x: any, ids?: string[]): number => x.runner.grip.filter((c: any) => c.cardCode === '33010' && (!ids || ids.includes(c.instanceId))).length;
  let row: number[] | undefined, turn = -1;
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state, t = performance.now();
    if (!g.step()) break;
    ms[g.last.player] += performance.now() - t;
    moves.push(JSON.stringify(g.last));
    const s = g.state;
    if (reads) {
      if (s.activePlayer === 'runner' && s.turnNumber !== turn) { turn = s.turnNumber; odds.push(+B.pool2.zoneAgendaOdds(structuredClone(s)).rd.toFixed(3)); }
      if (s.activeRun && !b.activeRun && !s.activeRun.accessOnly) { const c = couldAccess(s); if (c) rows[c.at].push((row = [odds.length, c.n, 0, 0])); }
      const rig = (x: any): any[] => [...x.runner.rig.programs, ...x.runner.rig.hardware, ...x.runner.rig.resources], had = new Set(rig(b).map(c => c.instanceId));
      for (const c of rig(s)) if (!had.has(c.instanceId) && gives(c.cardCode)) inst.push([N.core.cardDef(c).title, odds.length, 0, c.instanceId]);
      const still = new Set(rig(s).map(c => c.instanceId));
      for (const i of inst) if (!i[2] && !still.has(i[3])) i[2] = Math.max(1, odds.length);
      if (g.last.type === 'PLAY_OPERATION_OR_EVENT') { const c = b.runner.grip.find((x: any) => x.instanceId === g.last.cardInstanceId); if (c && gives(c.cardCode)) uses.push([N.core.cardDef(c).title, odds.length]); }
      if (g.last.player === 'runner' && (g.last as any).choice?.kind === 'discard') twin[0] += twins(b, (g.last as any).choice.cardInstanceIds);
      if (row) {
        const at = rows.rd.includes(row) ? 'rd' : 'hq', fresh = s.log.slice(b.log.length).filter((l: any) => l.event === 'access');
        // An R&D access names its card to the Runner alone; Byte!, revealed, is R&D's too while R&D is breached
        row[2] += fresh.filter((l: any) => (at === 'hq' ? !l.secret : l.secret?.publicMessage.startsWith('Runner accessed a card in R&D') || N.core.getCardScript(l.cardCode)?.revealedOnRdAccess)).length;
        row[3] += s.runner.score - b.runner.score;
        if (s.activeRun?.breached && !b.activeRun?.breached || (!s.activeRun && b.activeRun && !b.activeRun.breached && fresh.length)) if (rig(s).some(c => gives(c.cardCode))) breach[at]++;
        if (!s.activeRun) row = undefined;
      }
    }
    if (s.activeRun && !b.activeRun) runs[kind(s.activeRun.server)] = (runs[kind(s.activeRun.server)] ?? 0) + 1;
    if (b.activeRun?.encounter && g.last.player === 'runner' && newProgram(b, s)) now = true;
    if (b.activeRun && !s.activeRun) { if (now) { put++; putIn += +!!s.runsThisTurn.at(-1)?.successful; } now = false; }
    if (s.runner.score > b.runner.score) { const at = b.activeRun ? kind(b.activeRun.server) : 'no run'; pts[at] = (pts[at] ?? 0) + s.runner.score - b.runner.score; }
  }
  twin[1] = twins(g.state);
  const s = g.state, dead = /flatline/i.test(s.winReason ?? '');
  return { moves, out: { win: +(s.winner === 'runner'), dead: +dead, mr: +(dead && /Measured Response/.test(killer(s))), done: +!!s.winner, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, put, putIn, runs, pts, cms: Math.round(ms.corp), rms: Math.round(ms.runner), ...(reads ? { odds, rd: rows.rd, hq: rows.hq, breach, twin, ...(held ? {} : { inst: inst.map(i => i.slice(0, 3)), play: uses }) } : {}) } };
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
    console.log(JSON.stringify({ ...row, same: { both: same('both'), corp: same('corp') }, base: got.base.out, both: got.both.out, corp: got.corp.out }));
  } catch (e) {
    console.log(JSON.stringify({ ...row, err: String(e).slice(0, 200) }));
  }
}
