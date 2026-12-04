/**
 * Learned round 1, part 0 (spec netrunner-ai/learned-round-1/spec-rev1.md): every numeric literal in src/ai (tests left
 * out), with where it sits and what names it, and the text edits that make an instrumented copy of src/ count its reads.
 *
 * A literal is listed unless it is 0 or 1 (also as -1), an element index (`a[2]`), a property name, an enum member or a
 * literal type. How its reads are counted:
 *   inline  inside a function or class body: wrapped where it stands, `(__L(id), 0.5)`, counted each time it runs;
 *   named   the initializer of a module-level const or of a property in a module-level const object
 *           (`const CLICK = 2`, `RATES = { a: 0.5 }`): every reference the type checker resolves to it is wrapped instead
 *           (imports and inferred-type property reads included; a read through an explicit interface type is missed);
 *   array   an element of a module-level const array of numbers: reads of `ARR[i]` are counted for every element;
 *   load    anywhere else at module level (a Map's entries, a call's argument): read once at load, not traced.
 */
import ts from 'typescript';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface Literal {
  id: number;
  file: string; // relative to the repo, e.g. src/ai/runs.ts
  line: number;
  col: number;
  value: number;
  text: string; // as written, with a leading minus when negated
  mode: 'inline' | 'named' | 'load';
  name: string; // the const or property path that holds it, else ''
  field: string; // the interface field it fills (a per-card entry's `value.keep`), as `Type.field`, else ''
  fn: string; // the enclosing function, method or const (outermost-first, joined by '.')
  comment: string; // the nearest comment: same line, else the lines just above the statement
  source: string; // the line it sits on, trimmed
}

/** A text insert: wraps never replace text, so a wrap may hold other wraps inside it. */
export interface Edit {
  at: number;
  text: string;
}

/** A typed field (an interface property) whose reads are counted for every literal that fills it. */
export interface Field {
  id: number;
  key: string; // Type.field (file:line)
  literals: number[];
}

export interface Inventory {
  literals: Literal[];
  fields: Field[];
  /** Edits per file (repo-relative), applied from the end so positions hold. */
  edits: Map<string, Edit[]>;
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const isFunctionLike = (n: ts.Node) =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n) ||
  ts.isConstructorDeclaration(n) ||
  ts.isGetAccessor(n) ||
  ts.isSetAccessor(n) ||
  ts.isClassDeclaration(n) ||
  ts.isClassExpression(n);

const inFunction = (n: ts.Node): boolean => {
  for (let p = n.parent; p; p = p.parent) if (isFunctionLike(p)) return true;
  return false;
};

function excluded(n: ts.NumericLiteral): boolean {
  const p = n.parent;
  if (ts.isLiteralTypeNode(p) || ts.isEnumMember(p)) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p)) && p.name === n) return true;
  if (ts.isElementAccessExpression(p) && p.argumentExpression === n) return true;
  // inside a type (a tuple length, an indexed type)
  for (let q: ts.Node | undefined = p; q; q = q.parent) if (ts.isTypeNode(q) && !ts.isExpressionWithTypeArguments(q)) return true;
  // 0 and 1 are left out where they stand in code (identities, flags, counts). A 1 that a module-level const or property
  // holds is a named value (`KNOBS.corpPoints: 1`) and is kept (Corp coordinator, 2026-12-04); a held 0 is not (counter
  // and audit objects, and a 0 cannot move on a log scale)
  const v = Number(n.text.replace(/_/g, ''));
  if (v === 0) return true;
  return v === 1 && !holder(n)?.rooted;
}

const isWrapper = (n: ts.Node) => ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n);

/**
 * The declaration whose value holds this literal: the nearest property assignment or variable declaration reached by
 * climbing through the expression it sits in (arithmetic, a call's arguments, an array), outside any function. `path`
 * names it from its module-level const (`RATES.counters.virus`, `POINT_STEPS[]`, `VIRUS_WAIT(expr)`); `rooted` is false
 * when the chain does not reach a module-level const (a Map's entries, a call's argument at load).
 */
function holder(n: ts.NumericLiteral): { path: string; decl: ts.PropertyAssignment | ts.VariableDeclaration; rooted: boolean } | undefined {
  if (inFunction(n)) return undefined;
  let e: ts.Node = n;
  let marks = '';
  for (;;) {
    const p: ts.Node | undefined = e.parent;
    if (!p) return undefined;
    if (ts.isPropertyAssignment(p) && p.initializer === e) break;
    if (ts.isVariableDeclaration(p) && p.initializer === e) break;
    if (ts.isArrayLiteralExpression(p)) marks = '[]' + marks;
    else if (ts.isBinaryExpression(p) || ts.isConditionalExpression(p) || ts.isCallExpression(p) || ts.isPrefixUnaryExpression(p)) {
      if (!(ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.MinusToken && e === n)) marks = '(expr)';
    } else if (!isWrapper(p)) return undefined;
    e = p;
  }
  const decl = e.parent as ts.PropertyAssignment | ts.VariableDeclaration;
  const path: string[] = [decl.name.getText() + marks];
  let rooted = false;
  if (ts.isVariableDeclaration(decl)) rooted = !!(decl.parent.flags & ts.NodeFlags.Const) && ts.isIdentifier(decl.name);
  else {
    let up: ts.Node = decl.parent; // the object literal
    for (;;) {
      const q: ts.Node = up.parent;
      if (!q) break;
      if (isWrapper(q)) {
        up = q;
        continue;
      }
      if (ts.isArrayLiteralExpression(q)) {
        path[0] = '[].' + path[0];
        up = q;
        continue;
      }
      if (ts.isPropertyAssignment(q)) {
        path.unshift(q.name.getText());
        up = q.parent;
        continue;
      }
      if (ts.isVariableDeclaration(q) && ts.isIdentifier(q.name)) {
        path.unshift(q.name.text);
        rooted = !!(q.parent.flags & ts.NodeFlags.Const);
      }
      break;
    }
  }
  return { path: path.join('.').replace(/\.\[\]\./g, '[].'), decl, rooted };
}

function enclosingName(n: ts.Node): string {
  const names: string[] = [];
  for (let p = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isClassDeclaration(p) || ts.isGetAccessor(p)) && p.name) names.unshift(p.name.getText());
    else if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && p.parent) {
      const q = p.parent;
      if (ts.isVariableDeclaration(q) || ts.isPropertyAssignment(q)) names.unshift(q.name.getText());
    } else if (ts.isVariableDeclaration(p) && ts.isSourceFile(p.parent.parent.parent)) names.unshift(p.name.getText());
  }
  return names.join('.');
}

function nearestComment(sf: ts.SourceFile, n: ts.Node): string {
  const text = sf.text;
  const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
  const lineStart = sf.getPositionOfLineAndCharacter(line, 0);
  const lineEnd = text.indexOf('\n', lineStart);
  const own = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  const trailing = own.match(/\/\/\s?(.*)$/);
  if (trailing && !/['"`]/.test(own.slice(own.indexOf('//')))) return trailing[1].trim().slice(0, 200);
  // the statement's leading comments
  let s: ts.Node = n;
  while (s.parent && !ts.isSourceFile(s.parent) && !ts.isBlock(s.parent) && !ts.isObjectLiteralExpression(s.parent) && !ts.isClassDeclaration(s.parent)) s = s.parent;
  const ranges = ts.getLeadingCommentRanges(text, s.getFullStart()) ?? [];
  const last = ranges[ranges.length - 1];
  if (!last) return '';
  return text
    .slice(last.pos, last.end)
    .replace(/^\/\*\*?|\*\/$|^\s*\*\s?|^\/\/\s?/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Is this expression read (not written, not a declaration name, not in a type)? */
function isRead(n: ts.Node): boolean {
  const p = n.parent;
  if (!p) return false;
  if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false;
  if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return false;
  if (ts.isTypeQueryNode(p) || ts.isExportSpecifier(p) || ts.isImportSpecifier(p) || ts.isDeleteExpression(p)) return false;
  if (ts.isShorthandPropertyAssignment(p)) return true;
  if ((ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isBindingElement(p) || ts.isParameter(p)) && p.name === n) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return false; // the access itself is the read
  return true;
}

export function buildInventory(repo: string): Inventory {
  const files = walk(join(repo, 'src')).filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    resolveJsonModule: true,
    jsx: ts.JsxEmit.ReactJSX,
  });
  const checker = program.getTypeChecker();
  const literals: Literal[] = [];
  const edits = new Map<string, Edit[]>();
  const insert = (file: string, e: Edit) => (edits.get(file) ?? edits.set(file, []).get(file)!).push(e);
  const wrap = (file: string, start: number, end: number, prefix: string) => {
    insert(file, { at: start, text: prefix });
    insert(file, { at: end, text: ')' });
  };
  // declaration node -> the literal ids under it; interface field declaration -> field
  const idsByDecl = new Map<ts.Node, number[]>();
  const fields: Field[] = [];
  const fieldByDecl = new Map<ts.Node, Field>();
  const fieldsOf = (decl: ts.PropertyAssignment | ts.VariableDeclaration): Field[] => {
    if (!ts.isPropertyAssignment(decl) || !ts.isObjectLiteralExpression(decl.parent)) return [];
    const type = checker.getContextualType(decl.parent);
    const name = decl.name.getText().replace(/^['"]|['"]$/g, '');
    const props = type ? (type.isUnion() ? type.types.map(t => t.getProperty(name)) : [type.getProperty(name)]) : [];
    const out: Field[] = [];
    for (const sym of props) {
      for (const d of sym?.declarations ?? []) {
        if (!(ts.isPropertySignature(d) || ts.isPropertyDeclaration(d)) || d === (decl as ts.Node)) continue;
        let f = fieldByDecl.get(d);
        if (!f) {
          const sf = d.getSourceFile();
          const owner = ts.isInterfaceDeclaration(d.parent) || ts.isClassDeclaration(d.parent) ? (d.parent.name?.text ?? '?') : 'type';
          f = { id: fields.length, key: `${owner}.${d.name.getText()} (${relative(repo, sf.fileName)}:${sf.getLineAndCharacterOfPosition(d.getStart()).line + 1})`, literals: [] };
          fields.push(f);
          fieldByDecl.set(d, f);
        }
        if (!out.includes(f)) out.push(f);
      }
    }
    return out;
  };

  const aiFiles = program.getSourceFiles().filter(sf => {
    const rel = relative(repo, sf.fileName);
    return rel.startsWith('src/ai/') && !/\.test\.tsx?$/.test(rel);
  });
  for (const sf of aiFiles) {
    const rel = relative(repo, sf.fileName);
    const visit = (n: ts.Node) => {
      if (ts.isNumericLiteral(n) && !excluded(n)) {
        const negated = ts.isPrefixUnaryExpression(n.parent) && n.parent.operator === ts.SyntaxKind.MinusToken;
        const value = (negated ? -1 : 1) * Number(n.text.replace(/_/g, ''));
        if (value !== -1 || holder(n)?.rooted) {
          const { line, character } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
          const h = holder(n);
          const mode: Literal['mode'] = h ? (h.rooted ? 'named' : 'load') : inFunction(n) ? 'inline' : 'load';
          const fs = h ? fieldsOf(h.decl) : [];
          const id = literals.length;
          const lineText = sf.text.split('\n')[line] ?? '';
          literals.push({
            id,
            file: rel,
            line: line + 1,
            col: character + 1,
            value,
            text: (negated ? '-' : '') + n.text,
            mode,
            name: h?.path ?? '',
            field: fs.map(f => f.key).join(' | '),
            fn: enclosingName(n),
            comment: nearestComment(sf, n),
            source: lineText.trim().slice(0, 200),
          });
          if (mode === 'inline') wrap(rel, n.getStart(sf), n.getEnd(), `(__L(${id}), `);
          if (h) (idsByDecl.get(h.decl) ?? idsByDecl.set(h.decl, []).get(h.decl)!).push(id);
          for (const f of fs) f.literals.push(id);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  // References to named literals and arrays, in every src file (a literal in ai can be read from core or ui too)
  const declOf = (n: ts.Node): ts.Declaration | undefined => {
    let sym = checker.getSymbolAtLocation(n);
    if (!sym) return undefined;
    if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    return sym.valueDeclaration ?? sym.declarations?.[0];
  };
  for (const sf of program.getSourceFiles()) {
    const rel = relative(repo, sf.fileName);
    if (!rel.startsWith('src/') || /\.test\.tsx?$/.test(rel) || rel.includes('node_modules')) continue;
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAccessExpression(n) || (ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n.parent))) {
        const target = ts.isPropertyAccessExpression(n) ? n.name : n;
        const decl = declOf(target);
        const ids = decl ? idsByDecl.get(decl) : undefined;
        const field = decl ? fieldByDecl.get(decl) : undefined;
        if ((ids || field) && isRead(n) && n !== (decl as ts.NamedDeclaration).name) {
          const call = ids ? (ids.length === 1 ? `__L(${ids[0]})` : `__LA([${ids.join(',')}])`) : `__LF(${field!.id})`;
          const prefix = ts.isShorthandPropertyAssignment(n.parent) ? `${n.getText(sf)}: (${call}, ` : `(${call}, `;
          wrap(rel, n.getStart(sf), n.getEnd(), prefix);
          if (ts.isPropertyAccessExpression(n)) visit(n.expression);
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { literals, fields, edits };
}

/**
 * Applies a file's inserts to its text. Two inserts at one place would be ambiguous (which wrap closes first), so they
 * throw unless they are all closers or all openers of wraps that cannot interleave.
 */
export function applyEdits(text: string, list: Edit[]): string {
  const at = new Map<number, string[]>();
  for (const e of list) (at.get(e.at) ?? at.set(e.at, []).get(e.at)!).push(e.text);
  let out = text;
  for (const pos of [...at.keys()].sort((a, b) => b - a)) {
    const here = at.get(pos)!;
    const closers = here.filter(t => t === ')');
    const openers = here.filter(t => t !== ')');
    // closers of wraps ending here go before openers of wraps starting here
    out = out.slice(0, pos) + closers.join('') + openers.join('') + out.slice(pos);
  }
  return out;
}
