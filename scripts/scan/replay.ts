/**
 * The misplay scanner's replay pass (design step0-design.md 3B; CI `ai-script`, split 256). Picks suspect learn games
 * from step files (scripts/scan/games.mjs), and each piece replays its share at the game's OWN step SHA with the full
 * record: every alarm (scripts/alarms.ts, alarmsMisplay.ts), money and runs. Learn games replay exactly from (SHA, step
 * file, pair, arm); each result says whether the replay ended as recorded (`same`). For each game the board at the start
 * of its leading alarm's turn is dumped too (lossLog.ts DUMP_TURN), for a triage thread to load.
 *
 *   SHARD=k/n OUT_DIR=<dir> npx vite-node scripts/scan/replay.ts -- --learn <block dir> [--learn ...] [--kinds decked,fast]
 *     [--per-kind 150] [--ref origin/ai-batch-results] [--no-dump] [--done <earlier run id> ...]
 *     or [--sample <pairs> [--step <k>]]: both arms of that many pairs spread over the step (rates per arm)
 *     [--at <full sha>]: play the picked games at that SHA (lockstep of a fix on the same learn deals and tables)
 *     [--judge]: every Runner main-phase run judged by the engine (scripts/scan/judgeHook.ts), as 'plan vs engine' alarms
 *   then: node scripts/scan/replay-sum.mjs <dir with the pieces' files> <out dir>
 *
 * How a game at an older SHA is played: a git worktree of that SHA (node_modules linked when its package-lock.json is
 * this tree's, else installed), with scripts/alarms.ts, alarmsMisplay.ts and deckLedger.ts laid over from this tree and one line of the
 * SHA's corp-losses.ts switched to the full record (the line this tree's LEARN_FULL reads). Nothing under src/ changes, so
 * the game plays as it did in training (`RULE-SCRIPT-RULES`: the replay never asks the AI anything beside the game). A SHA
 * whose corp-losses.ts lacks that line, or whose tree fails to load the overlay, is reported, not replayed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { markBothArms, pickSuspects, readGames } from './games.mjs';

/** Signal keys for --kinds (ARGS are plain words): the games.mjs signal each picks. */
const KIND_KEYS: Record<string, string> = {
  decked: 'Corp decked',
  fast: 'fast Corp loss',
  unfinished: 'unfinished at the step limit',
  thrown: 'Corp agenda thrown away',
};
/** The line of corp-losses.ts the overlay switches, and what it becomes (this tree's LEARN_FULL record). */
const LEAN_LINE = 'const rec = { ...lean, ...(g.capped ? { capped: true } : {}), ...(g.crashed ? { crashed: g.crashed } : {}) };';
const FULL_LINE = "const rec = process.env.LEARN_FULL === '1' ? { ...g, pair: job.pair, arm: job.arm } : { ...lean, ...(g.capped ? { capped: true } : {}), ...(g.crashed ? { crashed: g.crashed } : {}) };";
const OVERLAY = ['scripts/alarms.ts', 'scripts/alarmsMisplay.ts', 'scripts/deckLedger.ts', 'scripts/scan/judgeHook.ts'];
/** --judge: corp-losses.ts imports the plan-vs-engine hook first (scripts/scan/judgeHook.ts), so each Runner run is judged */
const JUDGE_LINE = "import './scan/judgeHook';";

type Game = { file: string; sha: string; step: number; pair: number; arm: 'plus' | 'minus'; corp: string; runner: string; seconds: number; end?: { corp: number; runner: number; reason: string; turns: number }; signals: { kind: string }[]; bothArms?: string[] };

const args = process.argv.slice(2).filter(a => a !== '--');
const opt = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const ref = opt('ref')[0] ?? 'origin/ai-batch-results';
const kinds = (opt('kinds')[0] ?? 'decked,fast,unfinished').split(',').map(k => KIND_KEYS[k] ?? (() => { throw new Error(`replay: unknown kind ${k} (${Object.keys(KIND_KEYS).join(', ')})`); })());
const perKind = Number(opt('per-kind')[0] ?? 150);
const dump = !args.includes('--no-dump');
const judgeRuns = args.includes('--judge');
// --at <full sha>: play each picked game at this SHA instead of its step's (same learn deal, tables, pair and arm): a
// lockstep of a fix on exactly the games that showed a pattern; `same` then reads against the recorded end at the old SHA
const at = opt('at')[0];
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outDir = resolve(process.env.OUT_DIR ?? 'scan-replay');
const here = process.cwd();
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Runs `fn` once across this runner's processes (a mkdir lock; the others wait for its done mark). */
function once(name: string, fn: () => void) {
  const dir = join('/tmp/scan-locks', name);
  mkdirSync('/tmp/scan-locks', { recursive: true });
  if (existsSync(`${dir}.done`)) return;
  try {
    mkdirSync(dir);
  } catch {
    for (let i = 0; i < 1800 && !existsSync(`${dir}.done`) && !existsSync(`${dir}.failed`); i++) spawnSync('sleep', ['1']);
    if (existsSync(`${dir}.failed`)) throw new Error(`${name}: failed in another process`);
    return;
  }
  try {
    fn();
    writeFileSync(`${dir}.done`, '');
  } catch (e) {
    writeFileSync(`${dir}.failed`, String(e));
    throw e;
  }
}

/**
 * Runs `fn` holding this runner's git lock (a mkdir lock, waited on): two processes fetching into one shallow clone at
 * once fail on its shallow file, so every git write here goes through it.
 */
function withGitLock<T>(fn: () => T): T {
  const dir = '/tmp/scan-locks/git';
  mkdirSync('/tmp/scan-locks', { recursive: true });
  for (let i = 0; ; i++) {
    try {
      mkdirSync(dir);
      break;
    } catch {
      if (i > 1800) throw new Error('git lock: waited 30 minutes');
      spawnSync('sleep', ['1']);
    }
  }
  try {
    return fn();
  } finally {
    rmdirSync(dir);
  }
}

/** The step files read from the ref (the learn shards' files are not in this tree). */
function stepFile(path: string): string {
  const local = join('/tmp/scan-steps', path);
  once(`step-${path.replace(/\W+/g, '-')}`, () => {
    mkdirSync(join(local, '..'), { recursive: true });
    writeFileSync(local, existsSync(path) ? readFileSync(path) : execFileSync('git', ['show', `${ref}:${path}`], { maxBuffer: 1 << 30 }));
  });
  return local;
}

/** A worktree of `sha` ready to play: modules, the alarm overlay, the full-record line. */
function tree(sha: string): string {
  const wt = `/tmp/scan-wt/${sha}`;
  once(`wt-${sha}`, () => {
    withGitLock(() => {
      try {
        git(here, 'cat-file', '-e', `${sha}^{commit}`);
      } catch {
        git(here, 'fetch', '-q', '--depth=1', 'origin', sha);
      }
      // a worktree left by an earlier run in this container is reused when it holds the SHA
      const holds = () => {
        try {
          return existsSync(wt) && git(wt, 'rev-parse', 'HEAD').trim() === sha;
        } catch {
          return false;
        }
      };
      if (!holds()) git(here, 'worktree', 'add', '-f', '--detach', wt, sha);
    });
    const sameLock = existsSync(join(wt, 'package-lock.json')) && readFileSync(join(wt, 'package-lock.json'), 'utf8') === readFileSync(join(here, 'package-lock.json'), 'utf8');
    if (existsSync(join(wt, 'node_modules'))) {
      // linked or installed by an earlier run
    } else if (sameLock) symlinkSync(join(here, 'node_modules'), join(wt, 'node_modules'));
    else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: wt, stdio: 'ignore' });
    for (const f of OVERLAY) {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      copyFileSync(join(here, f), join(wt, f));
    }
    let cl = readFileSync(join(wt, 'scripts/corp-losses.ts'), 'utf8');
    if (cl.includes(LEAN_LINE)) cl = cl.replace(LEAN_LINE, FULL_LINE);
    else if (!cl.includes("process.env.LEARN_FULL === '1'")) throw new Error(`${sha}: corp-losses.ts has no lean-record line to switch`);
    if (judgeRuns && !cl.startsWith(JUDGE_LINE)) cl = `${JUDGE_LINE}\n${cl}`;
    writeFileSync(join(wt, 'scripts/corp-losses.ts'), cl);
  });
  return wt;
}

/** One learn game at its SHA: the full record (and, with `dumpAt`, the board at that turn's start for that side). */
function play(g: Game, dumpAt?: { turn: number; side: string; file: string }): { record?: Record<string, unknown>; error?: string } {
  const env = { ...process.env, LEARN_FULL: '1', LEARN_STEP: stepFile(g.file), LEARN_PAIRS: `${g.pair}-${g.pair + 1}`, SHARD: `${g.arm === 'plus' ? 0 : 1}/2`, TRACE: '' };
  if (dumpAt) Object.assign(env, { DUMP_TURN: String(dumpAt.turn), DUMP_SIDE: dumpAt.side, DUMP_FILE: dumpAt.file });
  const r = spawnSync('npx', ['vite-node', 'scripts/corp-losses.ts', '--', '1', 'normal'], { cwd: tree(at ?? g.sha), env, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) return { error: (r.stderr || `exit ${r.status}`).trim().split('\n').slice(-3).join(' | ').slice(0, 400) };
  try {
    const recs = JSON.parse(r.stdout.trim().split('\n').pop() ?? '[]') as Record<string, unknown>[];
    return { record: recs[0] };
  } catch {
    return { error: 'no record on stdout' };
  }
}

{
  // the step files live on the results branch, which a CI checkout of this ref does not have
  if (ref.startsWith('origin/'))
    once('fetch-results', () => {
      withGitLock(() => {
        try {
          git(here, 'rev-parse', '--verify', '-q', ref);
        } catch {
          git(here, 'fetch', '-q', '--depth=1', 'origin', `${ref.slice(7)}:refs/remotes/${ref}`);
        }
      });
    });
  const games = markBothArms(readGames({ learn: opt('learn'), ref })) as Game[];
  // --sample N [--step k]: both arms of N pairs spread evenly over the step's pairs (a rate per arm, e.g. a keep test's
  // candidate against its base on the same deals), in place of the suspect pick
  const sample = Number(opt('sample')[0] ?? 0);
  const onlyStep = opt('step')[0];
  const suspects = (
    sample
      ? (() => {
          const pool = games.filter(g => (onlyStep ? g.step === Number(onlyStep) : true));
          const pairs = [...new Set(pool.map(g => `${g.file}#${g.pair}`))];
          const stride = Math.max(1, pairs.length / sample);
          const picked = new Set(Array.from({ length: Math.min(sample, pairs.length) }, (_, i) => pairs[Math.floor(i * stride)]));
          return pool.filter(g => picked.has(`${g.file}#${g.pair}`)).map(g => ({ ...g, why: `sample ${g.arm}` }));
        })()
      : pickSuspects(games, kinds, perKind)
  ) as (Game & { why: string })[];
  // --done <run id> ...: skip the suspects an earlier ai-script run of the same picks already replayed (its
  // scripts/<run>.tar.gz on the results branch), so a run that lost pieces is finished without replaying the rest
  const done = new Set<number>();
  for (const run of opt('done'))
    for (const name of execFileSync('tar', ['tz'], { input: execFileSync('git', ['show', `${ref}:scripts/${run}.tar.gz`], { maxBuffer: 1 << 30 }), encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n'))
      if (/\/game-\d+\.json$/.test(name)) done.add(Number(name.match(/game-(\d+)\.json$/)![1]));
  mkdirSync(outDir, { recursive: true });
  const todo = suspects.map((g, i) => ({ g, i })).filter(({ i }) => !done.has(i));
  todo.forEach(({ g, i }, j) => {
    if (j % shards !== shard) return;
    const t0 = Date.now();
    const { record, error } = play(g);
    const end = g.end;
    const same = !!record && !!end && record.corpScore === end.corp && record.runnerScore === end.runner && record.reason === end.reason && record.turns === end.turns;
    const alarms = (record?.alarms ?? []) as { kind: string; turn: number; side: string }[];
    // the leading alarm: the first of the misplay kinds, else the first alarm; its board is dumped
    const lead = alarms.find(a => !['Corp went broke', 'Corp stayed broke'].includes(a.kind)) ?? alarms[0];
    let board: string | undefined;
    if (dump && lead && same) {
      const file = join(outDir, `board-${i}.json`);
      // the dump stops the game at that turn (lossLog.ts DUMP_TURN), so the file is the result, not a record
      play(g, { turn: lead.turn, side: lead.side, file });
      if (existsSync(file)) board = `board-${i}.json`;
    }
    const rest = { ...(record ?? {}) };
    delete rest.alarms;
    writeFileSync(
      join(outDir, `game-${i}.json`),
      JSON.stringify({ index: i, why: g.why, file: g.file, sha: g.sha, ...(at ? { playedAt: at } : {}), step: g.step, pair: g.pair, arm: g.arm, corp: g.corp, runner: g.runner, recorded: end, same, error, alarms, lead, board, secs: Math.round((Date.now() - t0) / 1000), record: record ? rest : undefined })
    );
    console.log(`${i} ${g.why} ${g.corp} vs ${g.runner}: ${error ? `error ${error}` : `${same ? 'same' : 'DIFFERENT'} end, ${alarms.length} alarms${board ? ', board dumped' : ''}`}`);
  });
}
