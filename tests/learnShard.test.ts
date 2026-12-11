import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without types
import { dropPartialTail, readLines, supervise } from '../scripts/learn/shard.mjs';

// A stand-in for corp-losses.ts in learn mode: FAKE_GAMES lists pair/arm:what, played in order, skipping games already
// in LEARN_OUT; what is a number of ms (the game ends, the tuned side wins), "hang" (a stuck game) or "oom" (the process dies)
const FAKE = `
const fs = require('fs');
const out = process.env.LEARN_OUT, progress = process.env.LEARN_PROGRESS;
const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\\n').filter(Boolean).map(l => { const r = JSON.parse(l); return r.pair + '/' + r.arm; }) : []);
const games = process.env.FAKE_GAMES.split(',').map(g => g.split(':'));
(async () => {
  for (const [id, what] of games) {
    if (done.has(id)) continue;
    const [pair, arm] = id.split('/');
    fs.writeFileSync(progress, JSON.stringify({ pair: Number(pair), arm, seed: 7, started: Date.now() }));
    if (what === 'hang') for (;;) {}
    if (what === 'halfhang') { fs.appendFileSync(out, '{"pair":' + pair + ',"arm":"' + arm + '","winner":"run'); for (;;) {} }
    if (what === 'slowline') {
      const line = JSON.stringify({ pair: Number(pair), arm, winner: 'runner', secs: 0.1 });
      fs.appendFileSync(out, line.slice(0, 20));
      await new Promise(r => setTimeout(r, 150));
      fs.appendFileSync(out, line.slice(20) + '\\n');
      continue;
    }
    if (what === 'oom') process.exit(134);
    await new Promise(r => setTimeout(r, Number(what)));
    fs.appendFileSync(out, JSON.stringify({ pair: Number(pair), arm, winner: 'runner', secs: 0.1 }) + '\\n');
  }
  fs.writeFileSync(progress, JSON.stringify({ finished: Date.now() }));
})();
`;

const run = (games: string, opts: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-shard-'));
  return supervise({
    command: [process.execPath, '-e', FAKE],
    env: { ...process.env, FAKE_GAMES: games },
    out: join(dir, 'lines'),
    progress: join(dir, 'progress'),
    capSeconds: 0.3,
    graceSeconds: 0.2,
    pollMs: 50,
    log: () => {},
    ...opts,
  }) as Promise<{ records: { pair: number; arm: string; capped?: boolean; killed?: string; crashed?: string }[]; events: string[] }>;
};

describe('learn shard supervisor (wall-clock cap, memory guard)', () => {
  it('kills a stuck game past cap + grace, records it capped, and goes on from the next game', async () => {
    const { records, events } = await run('0/plus:10,0/minus:hang,1/plus:10,1/minus:10');
    expect(records.map(r => `${r.pair}/${r.arm}`)).toEqual(['0/plus', '0/minus', '1/plus', '1/minus']);
    expect(records[1]).toMatchObject({ capped: true, killed: 'wall clock' });
    expect(records.filter(r => r.capped).length).toBe(1);
    expect(events.some(e => /killed at/.test(e))).toBe(true);
  }, 20000);
  it('a process that dies in a game (out of memory) records that game crashed and restarts', async () => {
    const { records } = await run('0/plus:10,0/minus:oom,1/plus:10');
    expect(records.map(r => `${r.pair}/${r.arm}`)).toEqual(['0/plus', '0/minus', '1/plus']);
    expect(records[1].crashed).toMatch(/process died \(exit code 134\)/);
  }, 20000);
  it('stops after its restarts run out', async () => {
    await expect(run('0/plus:hang,0/minus:hang,1/plus:hang', { maxRestarts: 1 })).rejects.toThrow(/more than 1 restarts/);
  }, 20000);
  it('the CLI writes the records as one array', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'learn-shard-cli-'));
    const { execFileSync } = await import('node:child_process');
    execFileSync(process.execPath, ['scripts/learn/shard.mjs', join(dir, 'out.json'), '--', process.execPath, '-e', FAKE], { env: { ...process.env, FAKE_GAMES: '0/plus:10,0/minus:10', GAME_CAP: '5' }, stdio: 'ignore' });
    expect(JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')).length).toBe(2);
  }, 20000);
  it('a half-written last line is not a record, and never stops the clock', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'learn-shard-lines-'));
    const f = join(dir, 'lines');
    writeFileSync(f, '{"pair":0,"arm":"plus"}\nnot json\n{"pair":1,"arm":"min');
    expect(readLines(f)).toEqual([{ pair: 0, arm: 'plus' }]);
    dropPartialTail(f);
    expect(readFileSync(f, 'utf8')).toBe('{"pair":0,"arm":"plus"}\nnot json\n');
    dropPartialTail(f);
    expect(readFileSync(f, 'utf8')).toBe('{"pair":0,"arm":"plus"}\nnot json\n');
    // the clock polls every 10 ms while each record is written in two parts 150 ms apart
    const { records } = await run('0/plus:slowline,0/minus:slowline,1/plus:slowline', { pollMs: 10, capSeconds: 5 });
    expect(records.map(r => `${r.pair}/${r.arm}`)).toEqual(['0/plus', '0/minus', '1/plus']);
  }, 20000);
  it('a game killed mid-write: the partial line is cut and the game recorded capped once', async () => {
    const { records } = await run('0/plus:10,0/minus:halfhang,1/plus:10');
    expect(records.map(r => `${r.pair}/${r.arm}`)).toEqual(['0/plus', '0/minus', '1/plus']);
    expect(records[1]).toMatchObject({ capped: true, killed: 'wall clock' });
  }, 20000);
});
