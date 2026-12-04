/**
 * Learned round 1, part 1 (part1-brief.md 2.3, red team S3): the census of state that outlives one call in src/ai, by
 * the syntax tree, not a grep. Lists every module-level binding and class field whose initializer is mutable (Map, Set,
 * WeakMap, WeakSet or any other `new X`, an object or array literal, a `let` or `var`), so that each one is given an
 * action (actions.ts): its key carries the table id, it is emptied between tables, or it holds no priced value (why).
 * tests/learnCensus.test.ts fails on a row with no action and on an action with no row.
 *
 *   npx vite-node scripts/learn/census/print.ts             the rows and their actions, as tab-separated text
 */
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface CensusRow {
  /** `file:name`, file relative to src/ai without .ts (`valueModel:buildTargets`, `corpAI:HeuristicCorpAI.memory`). */
  key: string;
  file: string;
  line: number;
  kind: 'let' | 'new' | 'object' | 'array' | 'field';
  /** The initializer's first 80 characters. */
  init: string;
}

const strip = (e: ts.Expression): ts.Expression => {
  while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
  return e;
};

/** The kind of a mutable initializer, or undefined (a number, a string, a function, a frozen or computed value). */
function mutableKind(init: ts.Expression | undefined): CensusRow['kind'] | undefined {
  if (!init) return undefined;
  const e = strip(init);
  if (ts.isNewExpression(e)) return 'new';
  if (ts.isObjectLiteralExpression(e)) return 'object';
  if (ts.isArrayLiteralExpression(e)) return 'array';
  return undefined;
}

export function census(repo: string): CensusRow[] {
  const root = join(repo, 'src/ai');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(f => f.endsWith('.ts')).map(f => join(root, f)).sort();
  const rows: CensusRow[] = [];
  for (const path of files) {
    const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true);
    const file = relative(root, path).replace(/\\/g, '/').replace(/\.ts$/, '');
    const add = (name: string, node: ts.Node, kind: CensusRow['kind'], init: ts.Node | undefined) =>
      rows.push({
        key: `${file}:${name}`,
        file,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        kind,
        init: (init?.getText(sf) ?? '').replace(/\s+/g, ' ').slice(0, 80),
      });
    for (const st of sf.statements) {
      if (ts.isVariableStatement(st)) {
        const isLet = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== ts.NodeFlags.Const;
        for (const d of st.declarationList.declarations) {
          const name = d.name.getText(sf);
          const kind = isLet ? 'let' : mutableKind(d.initializer);
          if (kind) add(name, d, kind, d.initializer);
        }
      }
      if (ts.isClassDeclaration(st) && st.name) {
        for (const m of st.members) {
          if (ts.isPropertyDeclaration(m) && m.initializer) {
            const kind = mutableKind(m.initializer);
            if (kind) add(`${st.name.text}.${m.name.getText(sf)}`, m, 'field', m.initializer);
          }
        }
      }
    }
  }
  return rows;
}
