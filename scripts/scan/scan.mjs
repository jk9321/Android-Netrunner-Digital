#!/usr/bin/env node
/**
 * Misplay scanner, reader half (Jeff 2026-12-08; design /mnt/project-files/netrunner-ai/misplay-scan/step0-design.md).
 * Reads finished game records only (no game is played): learn step files and ai-batch deals.json. For each game it lists
 * suspect signals, ranks the games (a rare signal weighs more), and tables each signal's rate per Corp and Runner deck
 * against the pool, flagged past 2 SE. Every suspect line carries the command that replays it with full logging.
 *
 *   node scripts/scan/scan.mjs --out <dir> [--learn <block dir or step file> ...] [--deals <run>.deals.json ...]
 *                              [--ref <git ref holding the files, default origin/ai-batch-results>] [--top N]
 *                              [--list <signal> ...]   (every game with that signal -> <dir>/list-<signal>.jsonl)
 * Paths are read from the working tree when they exist, else from --ref with `git show` (learn/round-2/runner-1,
 * results/<run>.deals.json). Output: <dir>/suspects.jsonl (ranked), <dir>/by-deck.md, <dir>/summary.md.
 *
 * A learn game replays exactly at its step's SHA: LEARN_STEP=<step file> LEARN_PAIRS=p-(p+1) SHARD=0/2 (plus arm) or
 * SHARD=1/2 (minus arm) npx vite-node scripts/corp-losses.ts -- 1 normal. Signals are read per deck across arms and steps,
 * never per arm (SPSA perturbs the tuned side's table in each arm).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { READING, KNOWN } from './rules.mjs';
import { markBothArms, readGames } from './games.mjs';

const args = process.argv.slice(2);
const opt = (name, many = false) => {
  const out = [];
  for (let i = 0; i < args.length; i++) if (args[i] === `--${name}`) out.push(args[i + 1]);
  return many ? out : out[0];
};
const outDir = opt('out') ?? 'scan-out';
const ref = opt('ref') ?? 'origin/ai-batch-results';
const top = Number(opt('top') ?? READING.top);

const games = readGames({ learn: opt('learn', true), deals: opt('deals', true), ref });

if (!games.length) {
  console.error('scan: no games read (give --learn and/or --deals)');
  process.exit(1);
}

// slow games: past the pool's p99 seconds
const secs = games.map(g => g.seconds).filter(s => typeof s === 'number').sort((a, b) => a - b);
const p99 = secs[Math.floor(secs.length * 0.99)] ?? Infinity;
for (const g of games) if (g.seconds > p99 && !g.signals.some(s => s.kind === 'time capped')) g.signals.push({ kind: 'slow game', detail: `${g.seconds} s (p99 ${p99} s)` });

// each signal's pool rate (games showing it at least once) and its weight -ln(rate)
const kinds = new Map();
for (const g of games) for (const k of new Set(g.signals.map(s => s.kind))) kinds.set(k, (kinds.get(k) ?? 0) + 1);
const rate = k => kinds.get(k) / games.length;
const weight = k => -Math.log(rate(k));
const known = s => KNOWN.find(r => r.kind === s.kind && (!r.detail || (s.detail ?? '').includes(r.detail)))?.id;

// a learn deal whose other arm shows the same signal is less likely to be the perturbation
markBothArms(games);
for (const g of games) {
  const kindsHere = [...new Set(g.signals.map(s => s.kind))];
  g.score = kindsHere.reduce((sum, k) => sum + weight(k), 0);
  g.known = [...new Set(g.signals.map(known).filter(Boolean))];
}

// ranked suspects: unknown classes first, then score; at most READING.perPairing per (corp, runner, top signal)
const suspects = games.filter(g => g.signals.length).sort((a, b) => (a.known.length > 0) - (b.known.length > 0) || b.score - a.score);
const seen = new Map();
const ranked = [];
for (const g of suspects) {
  const lead = g.signals.reduce((best, s) => (weight(s.kind) > weight(best.kind) ? s : best)).kind;
  const key = `${g.corp}|${g.runner}|${lead}`;
  if ((seen.get(key) ?? 0) >= READING.perPairing) continue;
  seen.set(key, (seen.get(key) ?? 0) + 1);
  ranked.push({ rank: ranked.length + 1, score: +g.score.toFixed(2), lead, ...g });
  if (ranked.length >= top) break;
}

// per deck: each signal's rate against the pool, z past READING.z flagged
function byDeck(side) {
  const rows = [];
  const decks = new Map();
  for (const g of games) (decks.get(g[side]) ?? decks.set(g[side], []).get(g[side])).push(g);
  for (const [deck, list] of decks)
    for (const k of kinds.keys()) {
      const n = list.length;
      const hit = list.filter(g => g.signals.some(s => s.kind === k)).length;
      const p0 = rate(k);
      const z = (hit / n - p0) / Math.sqrt((p0 * (1 - p0)) / n);
      if (hit && z >= READING.z) rows.push({ deck, kind: k, n, pct: (100 * hit) / n, pool: 100 * p0, z });
    }
  return rows.sort((a, b) => b.z - a.z);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'suspects.jsonl'), ranked.map(r => JSON.stringify(r)).join('\n') + '\n');
const table = (title, rows) =>
  [`## ${title}`, '', '| deck | signal | games | % | pool % | z |', '|---|---|---|---|---|---|', ...rows.map(r => `| ${r.deck} | ${r.kind} | ${r.n} | ${r.pct.toFixed(1)} | ${r.pool.toFixed(1)} | ${r.z.toFixed(1)} |`), ''].join('\n');
writeFileSync(
  join(outDir, 'by-deck.md'),
  [`# Signals by deck, ${games.length} games (flagged at z >= ${READING.z} over the pool)`, '', table('Corp decks', byDeck('corp')), table('Runner decks', byDeck('runner'))].join('\n')
);
const kindRows = [...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `| ${k} | ${n} | ${((100 * n) / games.length).toFixed(2)} | ${KNOWN.filter(r => r.kind === k).map(r => r.id).join(', ')} |`);
writeFileSync(
  join(outDir, 'summary.md'),
  [
    `# Misplay scan: ${games.length} games`,
    '',
    `Sources: ${[...new Set(games.map(g => g.file))].length} files. Ranked suspects: suspects.jsonl (${ranked.length}). By deck: by-deck.md.`,
    '',
    '| signal | games | % of games | known as |',
    '|---|---|---|---|',
    ...kindRows,
    '',
  ].join('\n')
);
for (const k of opt('list', true)) {
  const lines = games.filter(g => g.signals.some(s => s.kind === k)).map(g => JSON.stringify({ corp: g.corp, runner: g.runner, seed: g.seed, file: g.file, sha: g.sha, step: g.step, pair: g.pair, arm: g.arm, run: g.run, end: g.end, bothArms: g.bothArms.includes(k), replay: g.replay }));
  writeFileSync(join(outDir, `list-${k.replace(/\W+/g, '-')}.jsonl`), lines.join('\n') + '\n');
}
console.log(`scan: ${games.length} games, ${suspects.length} with a signal, ${ranked.length} ranked -> ${outDir}`);
