#!/usr/bin/env node
/**
 * Untangle U8, F170 sweep sum: reads u8-f170-sweep.ts output (*.txt under the given directories) and prints, per side, by
 * card and step: prompts answered by the scored fallback, exact ties for the best score, who won the tie (the first
 * listed, or deckTie), ties between answers naming the same card codes (the same play) and between different ones, and
 * the followChain stops of the tied answers (with the prompt waiting on each scored board).
 *
 *   node scripts/untangle/u8-f170-sweep-sum.mjs <out dir>...
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : p.endsWith('.txt') && files.push(p));
process.argv.slice(2).forEach(walk);
const P = [], SRC = [], ERR = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.k === 'p') P.push(o);
    else if (o.k === 'src') SRC.push(o);
    else if (o.k === 'err') ERR.push(o);
  }
const sum = k => SRC.reduce((n, s) => n + (s.stats?.[k] ?? 0), 0);
console.log(`files ${files.length}; sources ${SRC.length}; errors ${ERR.length}${ERR.length ? ` (first: ${String(ERR[0].e).slice(0, 160)})` : ''}`);
for (const side of ['corp', 'runner']) {
  const ps = P.filter(p => p.side === side);
  const ties = ps.filter(p => p.tie > 1);
  console.log(`\n## ${side}: prompts asked ${sum(`prompts:${side}`)}, answered through the scored fallback ${ps.length}; exact ties ${ties.length} (first listed won ${ties.filter(p => p.firstTiedWon).length}, deckTie ${ties.filter(p => !p.firstTiedWon).length}); same codes ${ties.filter(p => p.sameCodes).length}, different plays ${ties.filter(p => !p.sameCodes).length}; the fallback's pick was the agent's final answer on ${ps.filter(p => p.copyFinal === 'fallback').length}`);
  console.log('| card / step | fallback answers | exact ties | first listed won | deckTie | same codes | different plays | stops of the tied answers (different plays; count) |');
  console.log('|---|---|---|---|---|---|---|---|');
  const by = new Map();
  for (const p of ps) {
    const k = `${p.card} / ${p.pstep || p.kind}`;
    const x = by.get(k) ?? { n: 0, tie: 0, first: 0, deck: 0, same: 0, diff: 0, stops: new Map() };
    x.n++;
    if (p.tie > 1) {
      x.tie++;
      p.firstTiedWon ? x.first++ : x.deck++;
      if (p.sameCodes) x.same++;
      else {
        x.diff++;
        const st = [...new Set(p.tiedOpts.map(o => `${o.stop}${o.stop === 'none' ? '' : ` [${o.wait}]`}`))].sort().join(' vs ');
        x.stops.set(st, (x.stops.get(st) ?? 0) + 1);
      }
    }
    by.set(k, x);
  }
  for (const [k, x] of [...by].filter(([, x]) => x.tie > 0).sort((a, b) => b[1].diff - a[1].diff || b[1].tie - a[1].tie))
    console.log(`| ${k} | ${x.n} | ${x.tie} | ${x.first} | ${x.deck} | ${x.same} | ${x.diff} | ${[...x.stops].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}: ${n}`).join('; ')} |`);
  const none = [...by].filter(([, x]) => x.tie === 0);
  console.log(`(${none.length} card/steps with no tie: ${none.map(([k, x]) => `${k} ${x.n}`).join(', ')})`);
  const stopAll = new Map();
  for (const p of ties.filter(p => !p.sameCodes)) for (const o of p.tiedOpts) stopAll.set(o.stop, (stopAll.get(o.stop) ?? 0) + 1);
  console.log(`stops over the tied answers of different plays: ${[...stopAll].map(([s, n]) => `${s} ${n}`).join(', ')}`);
}
