// Pairings with fewer games than asked, for the AI batch workflow's summary (tree search stage 0 red team SB4).
// A shard job killed at GitHub's job limit, a shard process that died, or a head-to-head game that threw (it leaves no
// record) all leave pairings short, and the totals alone read as a complete run. Lives here, not in scripts/, because the
// summary job checks out the tested ref, whose scripts may predate this check; the workflow takes this file from beta.
//   node short-pairings.cjs <asked> out/*.json
// Reads shard files (the last line of each is a JSON array of game records with corpDeck and runnerDeck). The pairings
// are every Corp deck read against every Runner deck read (head-to-head and corp-losses both play the cross product), each
// owed <asked> games (games - game_from) or, when a top-up added an earlier run's files, as many as the fullest pairing.
// Prints `SHORT PAIRINGS (...): n` and the first ten; the workflow's last step fails the run when n > 0.
const { readFileSync } = require('node:fs');

const [asked, ...files] = process.argv.slice(2);
const count = new Map();
const corps = new Set();
const runners = new Set();
for (const f of files) {
  const lines = readFileSync(f, 'utf8').trim().split('\n');
  let games = [];
  try {
    games = JSON.parse(lines[lines.length - 1]);
  } catch {
    // an empty or cut file: the summary's UNREAD SHARD FILES names it; its pairings show here as short or missing
  }
  if (!Array.isArray(games)) continue;
  for (const g of games) {
    if (!g || !g.corpDeck || !g.runnerDeck) continue;
    corps.add(g.corpDeck);
    runners.add(g.runnerDeck);
    const key = `${g.corpDeck}\u0000${g.runnerDeck}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
}
if (!count.size) process.exit(0); // no game read: the workflow's "no game was read" step fails the run
const want = Math.max(Number(asked) || 0, ...count.values());
const short = [];
for (const c of corps) for (const r of runners) {
  const n = count.get(`${c}\u0000${r}`) ?? 0;
  if (n < want) short.push(`${c} vs ${r}: ${n}`);
}
console.log(`SHORT PAIRINGS (fewer than ${want} games: a killed shard job or process, or games that threw): ${short.length}`);
for (const line of short.slice(0, 10)) console.log(`  ${line}`);
