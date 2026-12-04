/**
 * Learned round 1, part 0: sums count.ts's shards and writes the inventory (one row per literal) with a draft class.
 *
 *   npx vite-node scripts/learn/inventory/sum.ts -- <dir with counts-*.json, searched recursively> <out dir>
 *
 * Run on the same commit as the count (the literal ids come from the source). Writes <out>/inventory.csv,
 * <out>/fields.csv and <out>/summary.md. The class is a DRAFT for the owners to rule (spec part 0): per-card (src/ai/cards),
 * walk (src/ai/walk: structural by design, a price-like literal there goes to the R-D coordinator), retired (R-187, or
 * part 2's Corp compare), structural? (a cap, sample count, depth, time or id by its name), learnable? (the rest).
 * Reads are split by the side of the pricing frame: a number read with the Runner's frame belongs to the Runner's table
 * (read under the Corp's move it is the Corp modelling the Runner: D3's published table).
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildInventory, Literal } from './literals';

const [inDir, outDir] = process.argv.slice(2).filter(a => a !== '--');
if (!inDir || !outDir) throw new Error('usage: sum.ts <counts dir> <out dir>');

const find = (dir: string): string[] =>
  readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? find(p) : /^counts-\d+\.json$/.test(f) ? [p] : [];
  });

const inv = buildInventory(resolve('.'));
const n = inv.literals.length;
const total = new Float64Array(n * 9);
const fired = new Float64Array(n * 3);
const fieldTotal = new Float64Array(inv.fields.length * 9);
const games: Record<string, unknown>[] = [];
const shards = new Set<string>();
for (const file of find(inDir)) {
  const o = JSON.parse(readFileSync(file, 'utf8'));
  if (o.literals !== n) throw new Error(`${file}: ${o.literals} literals, this tree has ${n}: sum on the count's commit`);
  if (shards.has(o.shard)) continue;
  shards.add(o.shard);
  games.push(...o.games);
  for (const [id, row] of Object.entries(o.counts as Record<string, number[]>)) row.forEach((v, k) => (total[+id * 9 + k] += v));
  for (const [id, row] of Object.entries(o.fired as Record<string, number[]>)) row.forEach((v, k) => (fired[+id * 3 + k] += v));
  for (const [id, row] of Object.entries((o.fieldCounts ?? {}) as Record<string, number[]>)) row.forEach((v, k) => (fieldTotal[+id * 9 + k] += v));
}
const G = games.length;
const crashed = games.filter(g => g.crashed);

// index = outer * 3 + inner; 0 none, 1 corp, 2 runner
const reads = (id: number) => {
  const r = total.subarray(id * 9, id * 9 + 9);
  return {
    corpOwn: r[4], // the Corp's move, priced as the Corp
    corpModelsRunner: r[5], // the Corp's move, priced as the Runner (reply, hold walk): the Runner's published table
    runnerOwn: r[8],
    runnerModelsCorp: r[7],
    noFrame: r[0] + r[1] + r[2] + r[3] + r[6], // outside a decision, or no outer move
  };
};

// Names the spec (D1) puts in the parameter set: drafted learnable whatever the structural words say
const D1 = /^(RATES|CLICK|POINT_STEPS|BROKE_CREDITS|KNOBS|RUNNER_TERMS|SUB_ROWS)\b|^(creditSlide|handFilter|trashedCardCost|rigCardTrashCost|icePrice|unrezzedDamageRisk|outsidePrice|successBonus|labelPrice|defaultRig)\b/;
// Anchors (spec D1): fixed, not entries
const ANCHOR = /^RATES\.rigCardScale$/;
// Structural words, matched on the holding name or function only (whole words or SCREAMING_CASE parts)
const STRUCTURAL = /(^|[._])(MAX|MIN|CAP|LIMIT|DEPTH|SAMPLES?|NODES|BUDGET|WORK|SEED|STEPS|THINK|ANSWERS?|TRIES)(_|\b|$)|samples|depth|seed|budget|nodes|Cap\b|Limit\b|maxClicks|Steps$/;
const PART2 = /(serverImportance|agendaStakes|STOP_IMPORTANCE|SELF_TRASH_IMPORTANCE)/;

function draftClass(l: Literal, r: ReturnType<typeof reads>): string {
  if (l.file.startsWith('src/ai/cards/')) return 'per-card';
  if (l.file.startsWith('src/ai/walk/')) return 'walk (R-D: price-like = bug)';
  if (l.file === 'src/ai/search.ts') return 'structural? (Hard AI, off)';
  if (l.file === 'src/ai/prompts.ts' && /breaching \? 1 : 0\.8/.test(l.source)) return 'retired (R-187)';
  if (PART2.test(`${l.name} ${l.fn}`)) return 'retired? (part 2 Corp compare)';
  if (ANCHOR.test(l.name)) return 'anchor (fixed)';
  const any = r.corpOwn + r.corpModelsRunner + r.runnerOwn + r.runnerModelsCorp + r.noFrame;
  const tail = any ? '' : ' (no reads)';
  if (D1.test(l.name) || D1.test(l.fn)) return 'learnable (spec D1)' + tail;
  if (STRUCTURAL.test(`${l.name} ${l.fn}`)) return 'structural?' + tail;
  return 'learnable?' + tail;
}

const csv = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const head = ['id', 'file', 'line', 'text', 'name', 'field', 'fn', 'mode', 'class', 'tables', 'corpOwn', 'corpModelsRunner', 'runnerOwn', 'runnerModelsCorp', 'noFrame', 'gamesCorp', 'gamesRunner', 'comment', 'source'];
const rows: string[] = [head.join(',')];
const classCount: Record<string, number> = {};
const byFile: Record<string, Record<string, number>> = {};
const tableOf = (r: ReturnType<typeof reads>) => [r.corpOwn + r.runnerModelsCorp > 0 ? 'corp' : '', r.runnerOwn + r.corpModelsRunner > 0 ? 'runner' : ''].filter(Boolean).join('+');
for (const l of inv.literals) {
  const r = reads(l.id);
  const cls = draftClass(l, r);
  classCount[cls] = (classCount[cls] ?? 0) + 1;
  (byFile[l.file] ??= {})[cls] = (byFile[l.file][cls] ?? 0) + 1;
  rows.push(
    [l.id, l.file, l.line, l.text, l.name, l.field, l.fn, l.mode, cls, tableOf(r), r.corpOwn, r.corpModelsRunner, r.runnerOwn, r.runnerModelsCorp, r.noFrame, fired[l.id * 3 + 1], fired[l.id * 3 + 2], l.comment, l.source]
      .map(csv)
      .join(',')
  );
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'inventory.csv'), rows.join('\n') + '\n');
const frows = ['id,field,literals,corpOwn,corpModelsRunner,runnerOwn,runnerModelsCorp,noFrame'];
for (const f of inv.fields) {
  const r = fieldTotal.subarray(f.id * 9, f.id * 9 + 9);
  frows.push([f.id, f.key, f.literals.length, r[4], r[5], r[8], r[7], r[0] + r[1] + r[2] + r[3] + r[6]].map(csv).join(','));
}
writeFileSync(join(outDir, 'fields.csv'), frows.join('\n') + '\n');

const classes = Object.keys(classCount).sort();
const md = [
  `# Part 0 inventory: draft summary`,
  '',
  `Games: ${G} (${shards.size} shards), crashed ${crashed.length}. Literals: ${n} (named ${inv.literals.filter(l => l.mode === 'named').length}, inline ${inv.literals.filter(l => l.mode === 'inline').length}, load-only ${inv.literals.filter(l => l.mode === 'load').length}).`,
  '',
  '| class | literals |',
  '|---|---|',
  ...classes.map(c => `| ${c} | ${classCount[c]} |`),
  '',
  '| file | ' + classes.join(' | ') + ' |',
  '|---|' + classes.map(() => '---').join('|') + '|',
  ...Object.keys(byFile)
    .sort()
    .map(f => `| ${f} | ${classes.map(c => byFile[f][c] ?? '').join(' | ')} |`),
  '',
];
writeFileSync(join(outDir, 'summary.md'), md.join('\n'));
console.log(md.slice(0, 12 + classes.length).join('\n'));
