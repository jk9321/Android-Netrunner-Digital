// Moves old rows out of the two logs every thread can stumble into, so they stay small
// (Jeff 2026-12-03, token cost): PROJECT_STATUS.md's changelog table and docs/ai-batch-log.md.
// Rows dated before (today - days) move, in their order, to docs/archive/<log>-YYYY-MM.md
// by the row's month. Nothing is deleted. Run on main when beta is pushed to main
// (docs/reference.md, RULE-MAIN-BETA-MERGES), then merge main into beta.
//   node scripts/archive-logs.mjs [--days 2] [--today YYYY-MM-DD]
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const arg = name => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const days = Number(arg('--days') ?? 2);
const today = arg('--today') ?? new Date().toISOString().slice(0, 10);
const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

const LOGS = [
  {
    file: 'PROJECT_STATUS.md',
    name: 'project-status',
    row: /^\| \*\*(\d{4}-\d{2}-\d{2})\*\* \|/,
    header: () => '| Date | Agent / Dev | Changes Made |\n| :--- | :--- | :--- |\n',
    title: month => `# PROJECT_STATUS.md changelog, ${month}\n\nRows moved out of the changelog table in \`PROJECT_STATUS.md\` by \`scripts/archive-logs.mjs\`, in their original order.\n\n`,
  },
  {
    file: 'docs/ai-batch-log.md',
    name: 'ai-batch-log',
    row: /^\| (\d{4}-\d{2}-\d{2}) \|/,
    // the live log's own table header (first header line + separator)
    header: text => text.split('\n').filter(l => l.startsWith('| Date |') || l.startsWith('| --- |')).slice(0, 2).join('\n') + '\n',
    title: month => `# AI self-play batch log, ${month}\n\nRows moved out of \`docs/ai-batch-log.md\` by \`scripts/archive-logs.mjs\`, in their original order. Full breakdowns are in \`docs/batch-logs/\`.\n\n`,
  },
];

mkdirSync('docs/archive', { recursive: true });
for (const log of LOGS) {
  const text = readFileSync(log.file, 'utf8');
  const keep = [];
  const moved = new Map();
  for (const line of text.split('\n')) {
    const date = line.match(log.row)?.[1];
    if (date && date < cutoff) {
      const month = date.slice(0, 7);
      if (!moved.has(month)) moved.set(month, []);
      moved.get(month).push(line);
    } else keep.push(line);
  }
  for (const [month, rows] of moved) {
    const out = `docs/archive/${log.name}-${month}.md`;
    if (!existsSync(out)) writeFileSync(out, log.title(month) + log.header(text));
    // batch-log links are relative to docs/; from docs/archive/ they need ../
    const fixed = log.name === 'ai-batch-log' ? rows.map(r => r.replace('](batch-logs/', '](../batch-logs/')) : rows;
    appendFileSync(out, fixed.join('\n') + '\n');
  }
  writeFileSync(log.file, keep.join('\n'));
  const n = [...moved.values()].reduce((a, r) => a + r.length, 0);
  console.log(`${log.file}: moved ${n} rows dated before ${cutoff} to docs/archive/${log.name}-<month>.md`);
}
