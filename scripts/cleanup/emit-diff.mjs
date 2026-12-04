// Cleanup lane 2 proof: every src/ai file's JS emit with comments removed (TypeScript transpileModule, removeComments)
// is the same on the base ref and the working tree, so a comment-only change cannot change the code.
// Usage: node scripts/cleanup/emit-diff.mjs [base ref, default origin/beta]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

const base = process.argv[2] ?? 'origin/beta';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const opts = { compilerOptions: { removeComments: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } };
const emit = (src, file) => ts.transpileModule(src, { ...opts, fileName: file }).outputText;
const files = new Set([...git('ls-tree', '-r', '--name-only', base, 'src/ai').split('\n'), ...git('ls-files', 'src/ai').split('\n')].filter(f => f.endsWith('.ts')));
let same = 0;
const diff = [];
for (const f of [...files].sort()) {
  const before = git('ls-tree', base, f).trim() ? git('show', `${base}:${f}`) : null;
  const after = existsSync(f) ? readFileSync(f, 'utf8') : null;
  if (before === null || after === null) { diff.push(`${f}: ${before === null ? 'added' : 'deleted'}`); continue; }
  if (emit(before, f) === emit(after, f)) same++;
  else diff.push(`${f}: emit differs`);
}
console.log(`base ${git('rev-parse', base).trim()}; ${files.size} files under src/ai; ${same} identical emits; ${diff.length} differ`);
for (const d of diff) console.log(`  ${d}`);
process.exit(diff.length ? 1 : 0);
