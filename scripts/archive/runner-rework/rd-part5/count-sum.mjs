// R-D Part 5: sums count.ts's lines (stdin or the files named) per tree and pool: run events a game, each money run
// event's plays against the boards, turns and games it was legal or held, and on the legal-not-played boards the flips
// (the payoff read on the board puts the event above the best other row), split by the term that carries them.
//   node scripts/archive/runner-rework/rd-part5/count-sum.mjs out/*.txt
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
const text = files.length ? files.map(f => readFileSync(f, 'utf8')).join('\n') : readFileSync(0, 'utf8');
const games = {};
const misses = [];
const errors = [];
for (const line of text.split('\n')) {
  if (!line.startsWith('{')) continue;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    continue;
  }
  if (o.kind === 'game') (games[`${o.tree}:${o.pool}`] ??= []).push(o);
  else if (o.kind === 'miss') misses.push(o);
  else if (o.kind === 'error' || o.kind === 'err') errors.push(o);
}
const NAMES = { 35014: 'Clean Getaway', 35017: 'Transfer of Wealth', 30018: 'Red Team' };
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const sum = (gs, k) => gs.reduce((n, g) => n + (g.n[k] ?? 0), 0);
for (const key of Object.keys(games).sort()) {
  const gs = games[key];
  const copy = gs.filter(g => g.recorded && g.winner !== g.recorded).length;
  console.log(`== ${key}: ${gs.length} games, winner differs from the batch's in ${copy}; run events ${sum(gs, 'runEvents')} (${f2(sum(gs, 'runEvents') / gs.length)} a game), Runner turns ${sum(gs, 'turns')}`);
  for (const code of Object.keys(NAMES)) {
    const decks = gs.filter(g => g.decks.includes(NAMES[code])).length;
    if (!decks) continue;
    const played = sum(gs, `played:${code}`);
    const plays = sum(gs, `event:${code}`) + sum(gs, `ability:${code}`);
    const legal = sum(gs, `legal:${code}`);
    const turns = sum(gs, `legalTurns:${code}`);
    const held = sum(gs, `held:${code}`);
    const np = sum(gs, `notPlayed:${code}`);
    console.log(`  ${NAMES[code]} (${code}): decks ${decks}, held ${held}; plays ${plays} (${f2(plays / decks)} a game in a deck with it, ${f2(held ? plays / held : NaN)} where held); legal on ${legal} boards in ${turns} turns: played on ${played} boards (${pct(played, legal)}), ${pct(plays, turns)} of turns`);
    console.log(`    ranked first ${sum(gs, `first:${code}`)} (first not played ${sum(gs, `firstNotPlayed:${code}`)}, played not first ${sum(gs, `playedNotFirst:${code}`)}); row rebuilt off ${sum(gs, `checkOff:${code}`)}`);
    console.log(`    legal not played ${np}: payoff on the board flips ${sum(gs, `flip:${code}`)} (${pct(sum(gs, `flip:${code}`), np)}); by the credits term alone ${sum(gs, `flipCredits:${code}`)}, with the tags term ${sum(gs, `flipPoorTagged:${code}`)}`);
  }
  // The legal-not-played boards of this tree and pool: the gap and the shift, and the flips by what the Runner played instead
  const [tree, pool] = key.split(':');
  const mine = misses.filter(m => m.tree === tree && m.pool === pool);
  for (const code of Object.keys(NAMES)) {
    const ms = mine.filter(m => m.code === code);
    if (!ms.length) continue;
    const p0 = ms.filter(m => m.p === 0).length;
    const flips = ms.filter(m => m.flip);
    const med = xs => (xs.length ? xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
    const poor = ms.filter(m => m.credits <= 3).length;
    const tagged = ms.filter(m => m.tags > 0).length;
    const instead = {};
    for (const m of flips) instead[(m.pick ?? '').split(':')[0]] = (instead[(m.pick ?? '').split(':')[0]] ?? 0) + 1;
    console.log(`    ${NAMES[code]} misses: ${ms.length}; p = 0 on ${p0}; pool <= 3 on ${poor}, tagged on ${tagged}; median gap ${f2(med(ms.map(m => m.gap)))}, median shift ${f2(med(ms.map(m => m.shift)))} (flips: ${f2(med(flips.map(m => m.shift)))}); d_credits median ${f2(med(ms.map(m => m.d.credits)))}, d_tags ${f2(med(ms.map(m => m.d.tags)))}; flips' picks instead ${JSON.stringify(instead)}`);
  }
}
if (errors.length) console.log(`errors ${errors.length}: ${JSON.stringify(errors.slice(0, 3))}`);
