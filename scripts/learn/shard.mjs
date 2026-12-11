/**
 * Learned round 1: one learn process under a supervisor (the wall-clock game cap and the memory guard).
 *
 *   node scripts/learn/shard.mjs <records.json> -- <command...>      (e.g. npx vite-node scripts/corp-losses.ts -- 1 normal)
 *
 * corp-losses.ts checks the step's time cap only before each AI decision, so a game stuck inside one decision (or in the
 * engine) runs on past it, and a runaway can starve the whole runner (runner-1 step 8, 12-05). Here the child writes the
 * game in play to LEARN_PROGRESS and each finished record to LEARN_OUT (one JSON line). The supervisor:
 *   - kills the child (its whole process group) when a game has run gameCapSeconds + grace, records that game capped
 *     (`killed: wall clock`; the method reads it as a loss for that arm, as for any capped game), and restarts it: the
 *     child skips the games already in LEARN_OUT and goes on from the next one;
 *   - when the child dies on its own (out of memory under NODE_OPTIONS --max-old-space-size, or any crash) inside a
 *     game, records that game crashed (`process died ...`; no result, so the pair drops) and restarts it;
 *   - stops with an error after `maxRestarts` restarts, or when the child dies twice between games (a crash that is not a game's);
 *   - writes every record as one JSON array to <records.json> when the child finishes.
 * The cap comes from the step file (LEARN_STEP's settings.gameCapSeconds); GAME_CAP_GRACE (seconds, default 60) is the margin.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';

/**
 * The records in a LEARN_OUT file: its complete lines only. The child may be writing the last line as this reads (no
 * newline yet), so text after the final newline is left out, and a line that does not parse is skipped.
 */
export const readLines = file => {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  const lines = text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean);
  return lines.flatMap(l => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
};
/** A child that died mid-write leaves a partial last line: cut it before anything is appended after it. */
export const dropPartialTail = file => {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  if (text && !text.endsWith('\n')) truncateSync(file, Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1)));
};
const readJson = file => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const key = r => `${r.pair}/${r.arm}`;

/**
 * Runs `command` until it finishes, restarting it after a kill or a death in a game. Resolves with the records and the
 * events (kills, deaths, restarts) it logged; rejects when the restarts run out.
 */
export async function supervise({ command, env = process.env, out, progress, capSeconds, graceSeconds = 60, maxRestarts = 8, pollMs = 2000, log = m => console.error(m) }) {
  rmSync(out, { force: true });
  rmSync(progress, { force: true });
  const events = [];
  const note = m => {
    events.push(m);
    log(`learn shard: ${m}`);
  };
  let restarts = 0;
  let idleDeaths = 0;
  for (;;) {
    const child = spawn(command[0], command.slice(1), { env: { ...env, LEARN_OUT: out, LEARN_PROGRESS: progress }, stdio: ['ignore', 'ignore', 'inherit'], detached: true });
    let killedFor = null;
    const timer = capSeconds > 0
      ? setInterval(() => {
          // a read that fails is retried at the next tick: the clock never takes the supervisor down
          try {
            const p = readJson(progress);
            if (!p || p.started === undefined || killedFor) return;
            if (readLines(out).some(r => key(r) === key(p))) return;
            const secs = (Date.now() - p.started) / 1000;
            if (secs > capSeconds + graceSeconds) {
              killedFor = { ...p, secs };
              try {
                process.kill(-child.pid, 'SIGKILL');
              } catch {
                child.kill('SIGKILL');
              }
            }
          } catch (err) {
            log(`learn shard: clock check skipped (${String(err?.message ?? err).slice(0, 120)})`);
          }
        }, pollMs)
      : null;
    const { code, signal } = await new Promise(res => child.on('exit', (c, s) => res({ code: c, signal: s })));
    if (timer) clearInterval(timer);
    // the group's other processes (vite-node under npx) go with it
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
    dropPartialTail(out);
    const p = readJson(progress);
    const inGame = p && p.started !== undefined && !readLines(out).some(r => key(r) === key(p));
    if (killedFor && readLines(out).some(r => key(r) === key(killedFor))) {
      // the game ended as the kill went out: its own record stands
      note(`game ${key(killedFor)} finished as it was killed: kept its record`);
    } else if (killedFor) {
      const secs = Math.round(killedFor.secs * 10) / 10;
      writeFileSync(out, JSON.stringify({ pair: killedFor.pair, arm: killedFor.arm, seed: killedFor.seed, corpDeck: killedFor.corpDeck, runnerDeck: killedFor.runnerDeck, capped: true, killed: 'wall clock', secs }) + '\n', { flag: 'a' });
      note(`game ${key(killedFor)} (seed ${killedFor.seed}) killed at ${secs} s (cap ${capSeconds} s + ${graceSeconds} s): recorded capped`);
    } else if (code === 0) {
      const records = readLines(out);
      return { records, events };
    } else if (inGame) {
      const how = signal ? `signal ${signal}` : `exit code ${code}`;
      const secs = Math.round(((Date.now() - p.started) / 1000) * 10) / 10;
      writeFileSync(out, JSON.stringify({ pair: p.pair, arm: p.arm, seed: p.seed, corpDeck: p.corpDeck, runnerDeck: p.runnerDeck, crashed: `process died (${how}) in this game, e.g. out of memory`, secs }) + '\n', { flag: 'a' });
      note(`process died (${how}) in game ${key(p)} (seed ${p.seed}) after ${secs} s: recorded crashed`);
    } else {
      idleDeaths++;
      note(`process died (${signal ? `signal ${signal}` : `exit code ${code}`}) between games`);
      if (idleDeaths >= 2) throw new Error(`learn shard: the process died twice outside a game; ${events.length} events: ${events.join(' | ')}`);
    }
    rmSync(progress, { force: true });
    if (++restarts > maxRestarts) throw new Error(`learn shard: more than ${maxRestarts} restarts: ${events.join(' | ')}`);
    note(`restart ${restarts} of at most ${maxRestarts}`);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [outPath, sep, ...command] = process.argv.slice(2);
  if (!outPath || sep !== '--' || !command.length) {
    console.error('usage: node scripts/learn/shard.mjs <records.json> -- <command...>');
    process.exit(2);
  }
  const step = process.env.LEARN_STEP ? JSON.parse(readFileSync(process.env.LEARN_STEP, 'utf8')) : null;
  const capSeconds = Number(process.env.GAME_CAP ?? step?.settings?.gameCapSeconds ?? 0);
  const graceSeconds = Number(process.env.GAME_CAP_GRACE ?? 60);
  supervise({ command, out: `${outPath}.lines`, progress: `${outPath}.progress`, capSeconds, graceSeconds })
    .then(({ records, events }) => {
      writeFileSync(outPath, JSON.stringify(records));
      if (events.length) console.error(`learn shard: ${records.length} records, ${events.length} events`);
    })
    .catch(err => {
      console.error(String(err?.message ?? err));
      process.exit(1);
    });
}
