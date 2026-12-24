/**
 * The main/beta push gate (.claude/hooks/gate-main-beta.mjs, RULE-GATE) finds the pushed commit wherever the command
 * runs it: from the clone, with `git -C`, or after `cd <clone>` in a session whose folder is not a repo. A push to main
 * or beta whose commit it can't find is blocked; pushes to other branches pass from anywhere.
 * Every case pushes a branch that is not the clean checked-out tree, so the gate blocks or passes without running
 * the fast checks.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HOOK = path.resolve('.claude/hooks/gate-main-beta.mjs');
let root = '';
let repo = '';
let outside = '';

const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, stdio: 'ignore' });

/** The hook's exit code for a Bash command run from `cwd` (2 = blocked). */
function gate(command: string, cwd: string): number | null {
  const payload = JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command } });
  return spawnSync('node', [HOOK], { input: payload, encoding: 'utf8' }).status;
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gate-'));
  repo = path.join(root, 'clone');
  outside = path.join(root, 'elsewhere');
  execFileSync('mkdir', ['-p', repo, outside]);
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'a');
  git('checkout', '-q', '-b', 'feature');
  writeFileSync(path.join(repo, 'a.txt'), 'b\n');
  git('commit', '-q', '-am', 'b');
  git('checkout', '-q', 'main');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the main/beta gate finds the pushed commit wherever the push runs', () => {
  it('blocks an unchecked push to beta from the clone', () => {
    expect(gate('git push origin feature:beta', repo)).toBe(2);
  });

  it('blocks it with git -C from outside the clone', () => {
    expect(gate(`git -C ${repo} push origin feature:beta`, outside)).toBe(2);
  });

  it('blocks it after cd into the clone from a folder that is not a repo', () => {
    expect(gate(`cd ${repo} && git push origin feature:beta`, outside)).toBe(2);
    expect(gate(`cd "${repo}" && git push origin feature:main > log 2>&1; echo rc $?`, outside)).toBe(2);
  });

  it('blocks a push to beta whose commit it cannot find', () => {
    expect(gate('git push origin HEAD:beta', outside)).toBe(2);
    expect(gate(`cd ${repo} && cd - && git push origin feature:beta`, outside)).toBe(2);
  });

  it('lets a push to an ai-* branch through from anywhere', () => {
    expect(gate(`cd ${repo} && git push -u origin feature:ai-gate-test`, outside)).toBe(0);
    expect(gate('git push -u origin ai-gate-test', outside)).toBe(0);
  });
});
