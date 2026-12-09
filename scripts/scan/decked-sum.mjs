#!/usr/bin/env node
/**
 * Deck-outs upstream (Jeff 2026-12-09): reads replayed decked games (replay.ts game-*.json, whose 'Corp decked' alarm
 * carries the whole-game ledger, scripts/deckLedger.ts) and writes <out>/decked.md: by Corp identity, where R&D went over
 * the whole game, when the Corp went onto a losing clock, and what its clicks did from then on.
 *
 *   node scripts/scan/decked-sum.mjs <out dir> <pieces dir> [<pieces dir> ...]
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out, ...dirs] = process.argv.slice(2);
if (!out || !dirs.length) {
  console.error('usage: decked-sum.mjs <out dir> <pieces dir> ...');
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
const games = files
  .map(f => JSON.parse(readFileSync(f, 'utf8')))
  .map(g => ({ ...g, ledger: (g.alarms ?? []).find(a => a.kind === 'Corp decked')?.data }))
  .filter(g => g.ledger);

/** The F237 cards (turn-start draw answers already being priced) */
const F237 = /Cohort Guidance|AU Co\./;
/** One R&D outflow key ('where: what') into a reading group */
function group(key) {
  const [where, what] = key.split(': ');
  if (where === 'stolen' || where === 'trashed by the Runner') return 'Runner (steal/trash)';
  if (where === 'to Archives') return `milled: ${what}`;
  if (where !== 'drawn') return `${where}: ${what}`;
  if (what === 'Corp turn start') return 'turn-start draw';
  if (/mulligan/.test(what)) return 'opening hand (mulligan)';
  if (what === 'click draw') return 'click draw';
  if (F237.test(what)) return 'F237 (Cohort/AU Co.)';
  return `card: ${what.replace(/ \(answer\)$/, '')}`;
}
const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
const median = xs => {
  const s = xs.filter(x => x !== null && x !== undefined).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const add = (m, k, n) => m.set(k, (m.get(k) ?? 0) + n);

function block(title, list) {
  const lines = [`### ${title} (${list.length} games)`, ''];
  const outflow = new Map();
  for (const g of list) for (const [k, n] of Object.entries(g.ledger.out)) add(outflow, group(k), n);
  const total = [...outflow.values()].reduce((a, b) => a + b, 0);
  lines.push(`R&D outflow over the whole game (${total} cards): ${[...outflow].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${pct(n, total)}`).join(', ')}`);
  const clock = list.map(g => g.ledger.clockTurn);
  const end = list.map(g => g.ledger.rounds.at(-1)?.turn ?? null);
  const clocked = list.filter(g => g.ledger.clockTurn !== null);
  lines.push(
    `Clock (R&D <= 3 turns of its recent drain): median from T${median(clock)} of a median T${median(end)} game; score then (Corp-Runner) median ${median(clocked.map(g => g.ledger.clockScore[0]))}-${median(clocked.map(g => g.ledger.clockScore[1]))}; never on a clock ${list.length - clocked.length}.`,
  );
  const halved = list.filter(g => g.ledger.halfTurn !== null && g.ledger.halfTurn !== undefined);
  lines.push(`R&D at half its first size: median T${median(halved.map(g => g.ledger.halfTurn))}, score then median ${median(halved.map(g => g.ledger.halfScore[0]))}-${median(halved.map(g => g.ledger.halfScore[1]))}.`);
  const clicks = new Map();
  for (const g of clocked) for (const [k, n] of Object.entries(g.ledger.clicksAfterClock)) add(clicks, k, n);
  const ctotal = [...clicks.values()].reduce((a, b) => a + b, 0);
  lines.push(`Clicks from the clock on (${ctotal}): ${[...clicks].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${pct(n, ctotal)}`).join(', ')}; agenda points scored from then: mean ${(sum(clocked, g => g.ledger.scoredAfterClock) / Math.max(1, clocked.length)).toFixed(1)}.`);
  const iceTrashed = sum(list, g => (g.alarms ?? []).filter(a => a.kind === 'Corp trashed own card from HQ' && /^ice/.test(a.detail ?? '')).length);
  const thrown = sum(list, g => (g.alarms ?? []).filter(a => a.kind === 'Corp agenda thrown away').length);
  lines.push(
    `Board: agendas in HQ at the end mean ${(sum(list, g => g.ledger.agendasInHqAtEnd) / list.length).toFixed(1)} (${(sum(list, g => g.ledger.pointsInHqAtEnd) / list.length).toFixed(1)} points); Corp turns with an agenda in HQ and no iced remote mean ${(sum(list, g => g.ledger.turnsAgendaNoIcedRemote) / list.length).toFixed(1)}; never an iced remote ${list.filter(g => g.ledger.maxIcedRemotes === 0).length}; stall turns (deckLedger.ts isStall) mean ${(sum(list, g => g.ledger.stallTurns ?? 0) / list.length).toFixed(1)}, games with 3+ ${list.filter(g => (g.ledger.stallTurns ?? 0) >= 3).length}; ice trashed from HQ ${iceTrashed}; unforced agendas thrown away ${thrown}.`,
    '',
  );
  return lines;
}

const byId = new Map();
for (const g of games) (byId.get(g.ledger.identity) ?? byId.set(g.ledger.identity, []).get(g.ledger.identity)).push(g);
const lines = [`# Deck-outs upstream: ${games.length} replayed decked games`, '', 'Ledger: scripts/deckLedger.ts. Groups: turn-start draw = the mandatory draw; F237 = Cohort Guidance / AU Co. answers; card: X = other draws by card; milled = to Archives by the Corp; Runner = steals and trashes from R&D.', '', ...block('All decked games', games), '## By Corp identity', ''];
for (const [id, list] of [...byId].sort((a, b) => b[1].length - a[1].length)) lines.push(...block(`${id} (${[...new Set(list.map(g => g.corp))].join(', ')})`, list));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'decked.md'), lines.join('\n'));
console.log(`decked-sum: ${games.length} decked games -> ${out}/decked.md`);
