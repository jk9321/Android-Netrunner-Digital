#!/usr/bin/env node
/**
 * Sums the misplay scanner's replay pass (replay.ts): every game-<i>.json under the given directories (an ai-script
 * run's out/files/<k>/ pieces, or one local OUT_DIR) into <out>/replay.md and <out>/games.jsonl, and copies each dumped
 * board to <out>/boards/<i>.json for triage threads to load (tests: structuredClone of the JSON board).
 *
 *   node scripts/scan/replay-sum.mjs <out dir> <pieces dir> [<pieces dir> ...]
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { KNOWN } from './rules.mjs';

const [out, ...dirs] = process.argv.slice(2);
if (!out || !dirs.length) {
  console.error('usage: replay-sum.mjs <out dir> <pieces dir> ...');
  process.exit(1);
}
const files = [];
const walk = d => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/^game-\d+\.json$/.test(n)) files.push(p);
  }
};
dirs.forEach(walk);
const games = files.map(f => ({ ...JSON.parse(readFileSync(f, 'utf8')), dir: dirname(f) })).sort((a, b) => a.index - b.index);
mkdirSync(join(out, 'boards'), { recursive: true });

const known = a => KNOWN.find(r => r.kind === a.kind && (!r.detail || (a.detail ?? '').includes(r.detail)))?.id;
const count = (rows, key) => rows.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map());
const sorted = m => [...m].sort((a, b) => b[1] - a[1]);

const played = games.filter(g => !g.error);
const lines = [`# Misplay replay: ${games.length} suspect games`, ''];
lines.push(`Replayed ${played.length}; ended as recorded ${played.filter(g => g.same).length}; errors ${games.length - played.length}.`, '');
lines.push('## Games by why they were picked', '', '| picked for | games | same end |', '|---|---|---|');
for (const [why, n] of sorted(count(games, g => g.why))) lines.push(`| ${why} | ${n} | ${games.filter(g => g.why === why && g.same).length} |`);

// alarms per replayed game, by kind and detail
const alarms = played.flatMap(g => (g.alarms ?? []).map(a => ({ ...a, game: g })));
const gamesWith = kind => new Set(alarms.filter(a => a.kind === kind).map(a => a.game.index)).size;
lines.push('', '## Alarms in the replayed games', '', '| alarm | games | fires | top details | known as |', '|---|---|---|---|---|');
for (const [kind, n] of sorted(count(alarms, a => a.kind))) {
  const details = sorted(count(alarms.filter(a => a.kind === kind && a.detail), a => a.detail)).slice(0, 4).map(([d, k]) => `${d} ${k}`).join('; ');
  const ids = [...new Set(alarms.filter(a => a.kind === kind).map(known).filter(Boolean))].join(', ');
  lines.push(`| ${kind} | ${gamesWith(kind)} | ${n} | ${details} | ${ids} |`);
}
lines.push('', '## Per Corp deck (replayed games; alarm kinds in 2+ games)', '');
for (const [deck] of sorted(count(played, g => g.corp))) {
  const mine = alarms.filter(a => a.game.corp === deck);
  const n = played.filter(g => g.corp === deck).length;
  const kinds = sorted(count(mine, a => a.kind)).filter(([k]) => new Set(mine.filter(a => a.kind === k).map(a => a.game.index)).size >= 2);
  lines.push(`- ${deck} (${n}): ${kinds.map(([k]) => `${k} ${new Set(mine.filter(a => a.kind === k).map(a => a.game.index)).size}`).join(', ') || 'none'}`);
}
lines.push('', '## Per Runner deck (replayed games; Runner-side alarm kinds in 2+ games)', '');
for (const [deck] of sorted(count(played, g => g.runner))) {
  const mine = alarms.filter(a => a.game.runner === deck && a.side === 'runner');
  const n = played.filter(g => g.runner === deck).length;
  const kinds = sorted(count(mine, a => a.kind)).filter(([k]) => new Set(mine.filter(a => a.kind === k).map(a => a.game.index)).size >= 2);
  lines.push(`- ${deck} (${n}): ${kinds.map(([k]) => `${k} ${new Set(mine.filter(a => a.kind === k).map(a => a.game.index)).size}`).join(', ') || 'none'}`);
}
const errors = games.filter(g => g.error);
if (errors.length) lines.push('', '## Errors', '', ...errors.slice(0, 20).map(g => `- ${g.index} ${g.sha.slice(0, 8)} ${g.file} pair ${g.pair} ${g.arm}: ${g.error}`));
const different = played.filter(g => !g.same);
if (different.length) lines.push('', '## Replays that ended differently (not deterministic: look before trusting their boards)', '', ...different.slice(0, 20).map(g => `- ${g.index} ${g.file} pair ${g.pair} ${g.arm}: recorded ${JSON.stringify(g.recorded)}, replay ${g.record?.corpScore}-${g.record?.runnerScore} ${g.record?.reason} T${g.record?.turns}`));

// one line per game for triage threads, boards copied beside
const rows = games.map(g => {
  let board;
  if (g.board && existsSync(join(g.dir, g.board))) {
    board = `boards/${g.index}.json`;
    copyFileSync(join(g.dir, g.board), join(out, board));
  }
  const { dir: _d, record: _r, ...rest } = g;
  return JSON.stringify({ ...rest, board, replay: `git checkout ${g.sha} && LEARN_FULL=1 LEARN_STEP=<${g.file}> LEARN_PAIRS=${g.pair}-${g.pair + 1} SHARD=${g.arm === 'plus' ? 0 : 1}/2 npx vite-node scripts/corp-losses.ts -- 1 normal` });
});
writeFileSync(join(out, 'games.jsonl'), rows.join('\n') + '\n');
lines.push('', `Per game: games.jsonl (alarms, lead alarm, board path, replay command). Boards: boards/<index>.json, the position at the start of the lead alarm's turn for its side.`, '');
writeFileSync(join(out, 'replay.md'), lines.join('\n'));
console.log(`replay-sum: ${games.length} games -> ${out}`);
