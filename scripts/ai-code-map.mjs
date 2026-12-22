#!/usr/bin/env node
/**
 * Generates docs/ai-code-map.md: for every file under src/ai, what it is for (its first doc sentence), each export with
 * its first doc sentence, the src files that import it, and the registry quantity it owns (docs/ai-priced-quantities.md).
 * Read it before adding, moving or peeling AI code (RULE-CHECKS-BEFORE-PUSH); the "where things live" table stays in
 * docs/code-map.md.
 *
 *   node scripts/ai-code-map.mjs           rewrite the map
 *   node scripts/ai-code-map.mjs --check   exit 1 if the map is out of date (tests/aiCodeMap.test.ts runs the same check)
 *
 * Read from the compiler's syntax trees (imports resolved by path, no type checking), so it holds no line numbers and
 * changes only when an export, an import or a doc sentence changes. Who uses one symbol, by the compiler's
 * find-references: scripts/uses.mjs.
 */
import ts from 'typescript';
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MAP_PATH = join(ROOT, 'docs', 'ai-code-map.md');
const REGISTRY = join(ROOT, 'docs', 'ai-priced-quantities.md');

const rel = (abs) => relative(ROOT, abs).replace(/\\/g, '/');

/** Every .ts file under a directory (no tests, no .d.ts), sorted. */
function tsFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts') && !e.name.endsWith('.test.ts')) out.push(rel(p));
    }
  };
  if (existsSync(join(ROOT, dir))) walk(join(ROOT, dir));
  return out.sort();
}

function firstSentence(text, max = 140) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const m = flat.match(/^(.+?[.!?])(\s|$)/);
  let s = m ? m[1] : flat;
  if (s.length > max) s = `${s.slice(0, max - 3).trimEnd()}...`;
  return s.replace(/\|/g, '\\|');
}

function commentText(raw) {
  if (raw.startsWith('/*')) {
    return raw
      .replace(/^\/\*\*?/, '')
      .replace(/\*\/$/, '')
      .split('\n')
      .map((l) => l.replace(/^\s*\* ?/, ''))
      .filter((l) => !l.trim().startsWith('@'))
      .join(' ');
  }
  return raw.replace(/^\/\/\s?/, '');
}

/** The doc comment (or a run of // lines) directly above a node. */
function docOf(node, sf) {
  const full = sf.getFullText();
  const ranges = ts.getLeadingCommentRanges(full, node.getFullStart()) ?? [];
  if (!ranges.length) return '';
  const last = ranges[ranges.length - 1];
  const raw = full.slice(last.pos, last.end);
  if (raw.startsWith('/*')) return firstSentence(commentText(raw));
  const run = [];
  for (let i = ranges.length - 1; i >= 0 && full.slice(ranges[i].pos, ranges[i].pos + 2) === '//'; i--) run.unshift(commentText(full.slice(ranges[i].pos, ranges[i].end)));
  return firstSentence(run.join(' '));
}

/** A file's own description: the first comment in the file when it sits above the imports. */
function fileDoc(sf) {
  const full = sf.getFullText();
  const ranges = ts.getLeadingCommentRanges(full, 0) ?? [];
  const first = sf.statements[0];
  if (!ranges.length) return '';
  // The comment right above the first statement is that statement's doc, unless the statement is an import
  if (first && !ts.isImportDeclaration(first) && ranges.length === 1) return '';
  return firstSentence(commentText(full.slice(ranges[0].pos, ranges[0].end)), 200);
}

const isExported = (node) => (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0;

const sourceOf = (path) => ts.createSourceFile(path, readFileSync(join(ROOT, path), 'utf8'), ts.ScriptTarget.Latest, true);

/** The exports declared in one file: { name, kind, doc }; `export ... from` re-exports as kind 're-export'. */
function exportsOf(sf) {
  const out = [];
  const seen = new Set();
  const add = (name, kind, doc) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ name, kind, doc });
  };
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && isExported(st)) add(st.name.text, 'function', docOf(st, sf));
    else if (ts.isClassDeclaration(st) && st.name && isExported(st)) add(st.name.text, 'class', docOf(st, sf));
    else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && isExported(st)) add(st.name.text, 'type', docOf(st, sf));
    else if (ts.isEnumDeclaration(st) && isExported(st)) add(st.name.text, 'enum', docOf(st, sf));
    else if (ts.isVariableStatement(st) && isExported(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const fn = d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer));
        add(d.name.text, fn ? 'function' : 'const', docOf(st, sf));
      }
    } else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const e of st.exportClause.elements) add(e.name.text, st.moduleSpecifier ? 're-export' : 'export', '');
    }
  }
  return out;
}

/** The repo path a relative module specifier points at, or null (a package). */
function resolveSpec(fromPath, spec) {
  if (!spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromPath), spec)).replace(/\.js$/, '');
  for (const cand of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) if (existsSync(join(ROOT, cand)) && statSync(join(ROOT, cand)).isFile()) return cand;
  return null;
}

/**
 * Who imports what: Map<target file, Map<export name, Set<importer>>>, plus `*` for a namespace or side-effect import
 * and the whole-module re-exports (`export * from`).
 */
function importGraph(files) {
  const graph = new Map();
  const note = (target, name, importer) => {
    if (!graph.has(target)) graph.set(target, new Map());
    const m = graph.get(target);
    if (!m.has(name)) m.set(name, new Set());
    m.get(name).add(importer);
  };
  for (const file of files) {
    const sf = sourceOf(file);
    for (const st of sf.statements) {
      if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = resolveSpec(file, st.moduleSpecifier.text);
        if (!target) continue;
        if (ts.isImportDeclaration(st)) {
          const clause = st.importClause;
          if (!clause) note(target, '*', file);
          else {
            if (clause.name) note(target, 'default', file);
            const nb = clause.namedBindings;
            if (nb && ts.isNamespaceImport(nb)) note(target, '*', file);
            else if (nb) for (const e of nb.elements) note(target, (e.propertyName ?? e.name).text, file);
          }
        } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const e of st.exportClause.elements) note(target, (e.propertyName ?? e.name).text, file);
        } else note(target, '*', file);
      }
    }
  }
  return graph;
}

/**
 * The registry's owners: export name -> the quantities it owns. A table row's owner column (the second; names before a
 * "[names ...]" tail) and a "**Owner:**" line under a "### V<n>." heading.
 */
function registryOwners() {
  const owners = new Map();
  if (!existsSync(REGISTRY)) return owners;
  const add = (name, what) => {
    if (!owners.has(name)) owners.set(name, new Set());
    owners.get(name).add(what.replace(/\|/g, '\\|'));
  };
  const names = (cell) => [...cell.split(/\[(?:names|at) /)[0].matchAll(/`([A-Za-z_$][\w$]*)`/g)].map((m) => m[1]);
  let heading = '';
  let inValuation = false;
  for (const line of readFileSync(REGISTRY, 'utf8').split('\n')) {
    if (line.startsWith('## ')) inValuation = /Valuation/.test(line);
    const h = line.match(/^### (V\d+[a-z]?\. .+)$/);
    if (h) heading = h[1].trim();
    else if (line.startsWith('### ') || line.startsWith('## ')) heading = '';
    if (heading && /^- \*\*Owner:\*\*/.test(line)) for (const n of names(line.replace(/^- \*\*Owner:\*\*/, ''))) add(n, heading);
    if (!inValuation && line.startsWith('| ') && !/^\|\s*-/.test(line)) {
      const cells = line.split(/(?<!\\)\|/).map((c) => c.trim());
      // cells[0] is empty (the leading pipe); a header row has no backticks in its owner cell
      if (cells.length >= 4 && cells[1] && !/^(Quantity|File|Concept|Row|V\d)/.test(cells[1]) && !/\.ts`?$/.test(cells[1].split(' ')[0])) for (const n of names(cells[2])) add(n, cells[1].replace(/`/g, ''));
    }
  }
  return owners;
}

export function render() {
  const files = tsFiles('src/ai');
  const graph = importGraph(tsFiles('src'));
  const owners = registryOwners();
  const lines = [
    '# AI code map (generated)',
    '',
    'Generated by `node scripts/ai-code-map.mjs` from the TypeScript syntax trees; do not edit by hand. `tests/aiCodeMap.test.ts`',
    'fails when it is out of date: regenerate after any change to an export, an import or a doc comment under `src/ai`.',
    'Per file: its first doc sentence, then each export with its first doc sentence, **owner** of the registry quantity it',
    'owns (`docs/ai-priced-quantities.md`), and the `src/` files that import it ("no src importer": read only inside its',
    'file, by tests or scripts, or dead). One symbol\'s every use, by the compiler: `node scripts/uses.mjs <name>`.',
    'Where shared things live, by what they do: `docs/code-map.md`. On a merge conflict in this file, regenerate it.',
    '',
  ];
  let exportsTotal = 0;
  // src/ai files relative to src/ai, the rest from src/
  const short = (p) => (p.startsWith('src/ai/') ? p.slice('src/ai/'.length) : p);
  for (const file of files) {
    const sf = sourceOf(file);
    const exps = exportsOf(sf);
    const used = graph.get(file) ?? new Map();
    const importers = new Set([...used.values()].flatMap((s) => [...s]));
    exportsTotal += exps.length;
    lines.push(`## ${file}`, '');
    const doc = fileDoc(sf);
    if (doc) lines.push(doc, '');
    const whole = used.get('*');
    lines.push(`Imported by ${importers.size} src file${importers.size === 1 ? '' : 's'}${whole ? `; whole module by ${[...whole].sort().map(short).join(', ')}` : ''}.`, '');
    for (const e of exps) {
      const by = [...(used.get(e.name) ?? [])].sort().map(short);
      const own = owners.get(e.name);
      const parts = [`- \`${e.name}\` (${e.kind})`];
      if (e.doc) parts.push(e.doc);
      if (own) parts.push(`**owner**: ${[...own].sort().join('; ')}.`);
      parts.push(by.length ? `Used by: ${by.join(', ')}.` : 'No src importer.');
      lines.push(parts.join(' '));
    }
    lines.push('');
  }
  lines.splice(9, 0, `${files.length} files, ${exportsTotal} exports.`, '');
  return lines.join('\n');
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ai-code-map.mjs')) {
  const next = render();
  if (process.argv.includes('--check')) {
    const cur = existsSync(MAP_PATH) ? readFileSync(MAP_PATH, 'utf8') : '';
    if (cur !== next) {
      console.error('docs/ai-code-map.md is out of date: run node scripts/ai-code-map.mjs');
      process.exit(1);
    }
    console.log('AI code map is current');
  } else {
    writeFileSync(MAP_PATH, next);
    console.log(`wrote ${rel(MAP_PATH)} (${(next.length / 1024).toFixed(0)} KB)`);
  }
}
