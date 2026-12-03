// R-D Part 5: sums count.ts's lines (stdin or the files named) per tree and pool: run events a game, each money run
// event's plays against the boards, turns and games it was legal or held, and on the legal-not-played boards the flips
// (the payoff read on the board puts the event above the best other row), split by the term that carries them.
//   node scripts/runner-rework/rd-part5/count-sum.mjs out/*.txt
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

// Bar 2 (brief rd-part5-payoff.md rev 1, P2): the named reads, tip against base on the same deals, the SE by a paired
// bootstrap over the deals (2,000 draws, a fixed seed). The wrong way: a play rate or run events a game down, the Corp's
// went-broke or stuck money operation rate up (the Corp reads on games whose Runner deck holds one of the three cards).
let rng = 12345;
const rand = () => ((rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648);
const READS = [
  ...Object.keys(NAMES).map(code => ({ name: `${NAMES[code]} plays per legal board`, num: `played:${code}`, den: `legal:${code}`, up: true })),
  { name: 'Clean Getaway plays per legal turn', num: ['event:35014'], den: 'legalTurns:35014', up: true },
  { name: 'run events a game', num: 'runEvents', den: null, up: true },
  { name: 'Corp went broke per Corp turn start (decks with the three)', num: 'corpWentBroke', den: 'corpStarts', up: false, held: true },
  { name: 'Corp turn ends with a money operation stuck in HQ (decks with the three)', num: 'moneyStuckEnds', den: 'corpEnds', up: false, held: true },
];
const val = (g, k) => (Array.isArray(k) ? k.reduce((n, x) => n + (g.n[x] ?? 0), 0) : k ? (g.n[k] ?? 0) : 1);
const holds = g => g.decks.length > 0;
const ratio = (gs, r) => {
  const xs = r.held ? gs.filter(holds) : gs;
  const d = xs.reduce((n, g) => n + val(g, r.den), 0);
  return d ? xs.reduce((n, g) => n + val(g, r.num), 0) / d : NaN;
};
const pools = [...new Set(Object.keys(games).map(k => k.split(':')[1]))];
console.log('\n== Bar 2: tip - base on the same deals (SE: paired bootstrap over deals); flag at 2 SE the wrong way');
for (const pool of [...pools, 'all']) {
  const by = tree => {
    const m = new Map();
    for (const key of Object.keys(games)) if (key.startsWith(`${tree}:`) && (pool === 'all' || key.endsWith(`:${pool}`))) for (const g of games[key]) m.set(`${key.split(':')[1]}:${g.seed}`, g);
    return m;
  };
  const tip = by('tip');
  const base = by('base');
  const seeds = [...tip.keys()].filter(k => base.has(k));
  if (!seeds.length) continue;
  console.log(`-- ${pool}: ${seeds.length} paired deals (Runner wins tip ${seeds.filter(k => tip.get(k).winner === 'runner').length}, base ${seeds.filter(k => base.get(k).winner === 'runner').length}; reported, not a gate)`);
  for (const r of READS) {
    const T = seeds.map(k => tip.get(k));
    const B = seeds.map(k => base.get(k));
    const d0 = ratio(T, r) - ratio(B, r);
    const ds = [];
    for (let b = 0; b < 2000; b++) {
      const pick = seeds.map(() => Math.floor(rand() * seeds.length));
      const x = ratio(pick.map(i => T[i]), r) - ratio(pick.map(i => B[i]), r);
      if (Number.isFinite(x)) ds.push(x);
    }
    const m = ds.reduce((a, x) => a + x, 0) / ds.length;
    const se = Math.sqrt(ds.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, ds.length - 1));
    const z = se > 1e-9 ? d0 / se : NaN;
    const wrong = Number.isFinite(z) && (r.up ? z < -2 : z > 2);
    console.log(`  ${r.name}: base ${f2(ratio(B, r) * (r.den ? 100 : 1))}${r.den ? '%' : ''}, tip ${f2(ratio(T, r) * (r.den ? 100 : 1))}${r.den ? '%' : ''}; tip - base ${f2(d0 * (r.den ? 100 : 1))} ± ${f2(se * (r.den ? 100 : 1))} (${f2(z)} SE)${wrong ? '  <- WRONG WAY past 2 SE' : ''}`);
  }
}
