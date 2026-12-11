#!/usr/bin/env node
// The plan-vs-engine read of a replay pass run with --judge (scripts/scan/judgeHook.ts): every judged Runner run by
// class ('equal', 'noise: ...', a FACT_GAPS class, 'unfiled', 'error'), by arm; the unfiled ones by differing field and by
// the server's ice, with examples and their replay commands.
//   node scripts/scan/judge-sum.mjs <out dir> <dir with the pieces' game-*.json> [...]
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out, ...dirs] = process.argv.slice(2);
if (!out || !dirs.length) throw new Error('usage: judge-sum.mjs <out dir> <dir> [...]');
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/^game-\d+\.json$/.test(f)) files.push(p);
  }
};
dirs.forEach(walk);
const games = files.map(f => JSON.parse(readFileSync(f, 'utf8')));
const add = (m, k, n = 1) => (m[k] = (m[k] ?? 0) + n);
const top = (m, n = 12) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
const byArm = {};
const fields = {};
const ice = {};
const examples = [];
let runs = 0;
for (const g of games) {
  for (const a of g.alarms ?? []) {
    if (a.kind !== 'plan vs engine') continue;
    runs++;
    add((byArm[g.arm ?? 'game'] ??= {}), a.detail);
    if (a.detail !== 'unfiled' && a.detail !== 'error') continue;
    const h = a.data ?? {};
    for (const d of [...(h.diffs ?? []), ...(h.gaps ?? [])]) add(fields, d.startsWith('no action') ? 'translator: no action' : d.split(':')[0]);
    for (const t of new Set((h.ice ?? []).map(t => t.replace(/\?$/, '')))) add(ice, t);
    if (examples.length < 40)
      examples.push(`- pair ${g.pair} ${g.arm} T${a.turn} ${g.corp} vs ${g.runner}: ${a.note.slice(0, 240)}\n  LEARN_STEP=${String(g.file).split('/').pop()} LEARN_PAIRS=${g.pair}-${g.pair + 1} SHARD=${g.arm === 'plus' ? 0 : 1}/2 npx vite-node scripts/corp-losses.ts -- 1 normal (at ${String(g.sha).slice(0, 8)})`);
  }
}
const same = games.filter(g => g.same).length;
const lines = [
  `# Plan vs engine: ${runs} Runner runs judged in ${games.length} replayed games (${same} ended as recorded)`,
  '',
  'Each Runner main-phase run: the walk\'s line played in the engine on a copy of the board, end boards compared (scripts/scan/judgeHook.ts). Noise classes are R-D\'s (rd-answer-step0.md 3E).',
  '',
  ...Object.entries(byArm).map(([arm, m]) => `- ${arm}: ${top(m, 20)}`),
  '',
  `Unfiled and errors, by differing field: ${top(fields)}`,
  `By the server's ice: ${top(ice, 20)}`,
  '',
  '## Examples',
  ...examples,
];
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'judge.md'), lines.join('\n') + '\n');
console.log(`judge-sum: ${runs} runs in ${games.length} games -> ${join(out, 'judge.md')}`);
