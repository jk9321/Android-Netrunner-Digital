/**
 * R-C1 W2 commit 3 (brief rc1-w2-readers-move.md C3, 4.4's D2; rev 0a C4): where src/ai reads a function, by file and
 * enclosing function, for the fence test (tests/codeHealth.test.ts). Every reference to the name counts (a call, an alias,
 * a function passed on), but its own declaration and import or export lists. The enclosing function is the outermost
 * named function or method around the reference; inside a card entry's object, `<card code>.<hook>`; at module level,
 * the variable's name or `(module)`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const ROOT = new URL('../../src/ai/', import.meta.url);
const files = () => (readdirSync(ROOT, { recursive: true }) as string[]).filter(f => f.endsWith('.ts')).map(f => f.replace(/\\/g, '/'));
const parsed = new Map<string, ts.SourceFile>();
const source = (f: string) => {
  if (!parsed.has(f)) parsed.set(f, ts.createSourceFile(f, readFileSync(new URL(f, ROOT), 'utf8'), ts.ScriptTarget.Latest, true));
  return parsed.get(f)!;
};

const nameOf = (n: ts.Node): string | undefined => {
  const name = (n as { name?: ts.Node }).name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) ? name.text : undefined;
};
const isFunctionLike = (n: ts.Node) => ts.isArrowFunction(n) || ts.isFunctionExpression(n);

/** The enclosing function of a reference (see the header). */
function enclosing(node: ts.Node): string {
  let outer: string | undefined;
  const props: string[] = [];
  let variable: string | undefined;
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isConstructorDeclaration(n)) {
      const name = ts.isConstructorDeclaration(n) ? 'constructor' : nameOf(n);
      if (name) outer = ts.isMethodDeclaration(n) && ts.isClassLike(n.parent) && n.parent.name ? `${n.parent.name.text}.${name}` : name;
    } else if (ts.isVariableDeclaration(n) && n.initializer) {
      const name = nameOf(n);
      if (name && (isFunctionLike(n.initializer) || ts.isSourceFile(n.parent.parent.parent))) variable = name;
    } else if (ts.isPropertyAssignment(n) || (ts.isMethodDeclaration(n) && ts.isObjectLiteralExpression(n.parent))) {
      const name = nameOf(n);
      if (name) props.unshift(name);
    }
  }
  if (outer) return outer;
  if (props.length >= 2 && /^\d+$/.test(props[0])) return `${props[0]}.${props[1]}`;
  return variable ?? '(module)';
}

/** Each place src/ai reads `name`, as `file#function` (sorted, with repeats once). */
export function readersOf(name: string): string[] {
  const out = new Set<string>();
  for (const f of files()) {
    const text = readFileSync(new URL(f, ROOT), 'utf8');
    if (!new RegExp(`\\b${name}\\b`).test(text)) continue;
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === name) {
        const p = n.parent;
        const declared = (ts.isFunctionDeclaration(p) || ts.isVariableDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyAccessExpression(p) || ts.isParameter(p)) && (p as { name?: ts.Node }).name === n;
        const listed = ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p);
        if (!declared && !listed) out.add(`${f}#${enclosing(n)}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(source(f));
  }
  return [...out].sort();
}
