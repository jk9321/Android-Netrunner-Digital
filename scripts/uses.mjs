#!/usr/bin/env node
/**
 * Who uses one symbol, by the TypeScript compiler's find-references (not grep: a same-named local, a string or a comment
 * is not a use; an aliased import, a re-export and a property shorthand are). For peels and duplicate hunts
 * (RULE-CHECKS-BEFORE-PUSH).
 *
 *   node scripts/uses.mjs <name>                 a top-level declaration of that name under src/ (asks which if several)
 *   node scripts/uses.mjs <path>:<name>          the declaration in that file (e.g. src/ai/runs.ts:icePrice)
 *   options: --src (leave out tests/, worker/, server/), --files (one line per file with its count)
 *
 * Covers the tsconfig program (src, tests, worker, server, and the scripts tests import); other scripts/ files are outside
 * it, so their uses are not listed. About 5 s: the compiler loads the whole program once.
 */
import ts from 'typescript';
import { readFileSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (abs) => relative(ROOT, abs).replace(/\\/g, '/');
const args = process.argv.slice(2);
const srcOnly = args.includes('--src');
const byFile = args.includes('--files');
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('usage: node scripts/uses.mjs [<path>:]<name> [--src] [--files]');
  process.exit(2);
}
const [wantFile, wantName] = target.includes(':') ? target.split(':') : [undefined, target];

const config = ts.getParsedCommandLineOfConfigFile(join(ROOT, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
const files = config.fileNames;
const versions = new Map(files.map((f) => [f, '1']));
const host = {
  getScriptFileNames: () => files,
  getScriptVersion: (f) => versions.get(f) ?? '1',
  getScriptSnapshot: (f) => (existsSync(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, 'utf8')) : undefined),
  getCurrentDirectory: () => ROOT,
  getCompilationSettings: () => config.options,
  getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
  readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists,
  getDirectories: ts.sys.getDirectories,
};
const service = ts.createLanguageService(host, ts.createDocumentRegistry());
const program = service.getProgram();

/** Top-level declarations named `name`: [{ file, pos }] (the name's position). */
function declarations(name) {
  const out = [];
  for (const sf of program.getSourceFiles()) {
    const path = rel(sf.fileName);
    if (!path.startsWith('src/') || (wantFile && path !== wantFile)) continue;
    for (const st of sf.statements) {
      const names = [];
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) names.push(st.name);
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name);
      for (const n of names) if (n.text === name) out.push({ file: sf.fileName, pos: n.getStart(sf) });
    }
  }
  return out;
}

const found = declarations(wantName);
if (found.length === 0) {
  console.error(`no top-level declaration of ${wantName}${wantFile ? ` in ${wantFile}` : ' under src/'}`);
  process.exit(1);
}
if (found.length > 1) {
  console.error(`${wantName} is declared in ${found.length} files; name one: ${found.map((d) => `${rel(d.file)}:${wantName}`).join(', ')}`);
  process.exit(1);
}
const [decl] = found;
const refs = (service.findReferences(decl.file, decl.pos) ?? []).flatMap((s) => s.references);
const rows = new Map();
for (const r of refs) {
  const path = rel(r.fileName);
  if (srcOnly && !path.startsWith('src/')) continue;
  const sf = program.getSourceFile(r.fileName);
  const { line } = sf.getLineAndCharacterOfPosition(r.textSpan.start);
  const text = sf.text.split('\n')[line].trim();
  const kind = r.isDefinition ? 'def' : /^\s*(import|export)\b/.test(text) ? 'import' : 'use';
  if (!rows.has(path)) rows.set(path, []);
  rows.get(path).push({ line: line + 1, kind, text: text.length > 140 ? `${text.slice(0, 137)}...` : text });
}
const order = [...rows.keys()].sort((a, b) => (a === rel(decl.file) ? -1 : b === rel(decl.file) ? 1 : a.localeCompare(b)));
const uses = [...rows.values()].flat().filter((r) => r.kind === 'use').length;
console.log(`${wantName} (${rel(decl.file)}): ${uses} uses in ${order.filter((p) => rows.get(p).some((r) => r.kind === 'use')).length} files`);
for (const path of order) {
  const rs = rows.get(path);
  if (byFile) {
    console.log(`  ${path}: ${rs.filter((r) => r.kind === 'use').length}`);
    continue;
  }
  console.log(path);
  for (const r of rs) console.log(`  ${String(r.line).padStart(5)} ${r.kind.padEnd(6)} ${r.text}`);
}
