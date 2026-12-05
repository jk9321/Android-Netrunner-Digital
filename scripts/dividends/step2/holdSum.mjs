// Sums scripts/dividends/step2/holdCount.ts output (JSON lines, any number of shard files):
//   node scripts/dividends/step2/holdSum.mjs out/s*.jsonl
// Windows by bucket (certain / likely / open), the hold's net (counter worth bought next turn less its clicks and
// credits) and break-even steal chance, the rate per game by Corp deck and card, useful targets, time per hold read,
// and the coordinator's working bar: windows on Dividends decks with a likely-or-certain hold and a positive net, per
// 10 games.
import { readFileSync } from 'node:fs';

const deals = [];
const errors = [];
let cuts = 0;
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts++;
  }
// Buckets re-cut from the walk's answer: certain = holds on money (a finite need, margin >= EXTRA, so +4 to the Runner
// still holds); likely = holds because the Runner's rig has no way in at all (need Infinity: a breaker or event from
// its unseen grip is the risk), or holds on money by less than 4; open = does not hold
const recut = w => (!w.hold0.holds ? 'open' : w.hold0.need === 'Infinity' || w.hold0.margin === 'Infinity' ? 'likely' : w.holdX.holds ? 'certain' : 'likely');
const W = deals.flatMap(d => d.windows.map(w => ({ ...w, scriptBucket: w.bucket, bucket: recut(w), seed: d.seed, pool: d.pool, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck, winner: d.winner })));
// A window whose score wins the game (every Dividends agenda in the pool is 2 points; 7 to win, rule 1.2.1): a hold gives up
// the win, so it is never a hold window
for (const w of W) w.wins = w.picture.corp.points + 2 >= 7;
// answerInDeck.ts's lines (ANSWERS=<file>): the Runner's deck list holds an uninstalled breaker for an ice type its rig lacks
const ANS = new Map();
if (process.env.ANSWERS) for (const l of readFileSync(process.env.ANSWERS, 'utf8').split('\n')) if (l.startsWith('{')) { const a = JSON.parse(l); ANS.set(`${a.seed}:${a.card}:${a.ice.join(',')}`, a); }
for (const w of W) w.answer = ANS.get(`${w.seed}:${w.card}:${w.picture.ice.map(t => t.replace(/\(u\)$/, '')).join(',')}`);
const U = deals.flatMap(d => d.unscored.map(u => ({ ...u, seed: d.seed, corpDeck: d.corpDeck })));
const f2 = x => (typeof x === 'number' ? x.toFixed(2) : String(x));
const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const NAMES = { 35038: 'Ingatan', 35049: 'Sericulture', 35059: 'Embedded', 35071: 'Off the Books' };
const lines = [];
const games = deals.length;
lines.push(`Dividends hold count: ${games} games with a Dividends Corp deck (${errors.length} errors, ${cuts} cuts); ${W.length} score windows (${f2(W.length / games)} a game); ${U.length} turns ended with a scorable Dividends agenda unscored`);
const bucket = b => W.filter(w => w.bucket === b);
lines.push('');
lines.push('| bucket | windows | per 10 games | useful target | net > 0 | net > 0 and useful | mean a (advances bought) | mean gain | mean click+credit cost | mean net | mean steal price | mean break-even steal chance |');
lines.push('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
for (const b of ['certain', 'likely', 'open']) {
  const ws = bucket(b);
  const pos = ws.filter(w => w.net > 0);
  lines.push(`| ${b} | ${ws.length} | ${f2((10 * ws.length) / games)} | ${ws.filter(w => w.useful).length} | ${pos.length} | ${pos.filter(w => w.useful).length} | ${f2(mean(ws.map(w => w.a)))} | ${f2(mean(ws.map(w => w.gain)))} | ${f2(mean(ws.map(w => w.advCost)))} | ${f2(mean(ws.map(w => w.net)))} | ${f2(mean(ws.map(w => w.steal)))} | ${f2(mean(ws.filter(w => typeof w.breakEven === 'number').map(w => w.breakEven)))} |`);
}
const bar = W.filter(w => w.bucket !== 'open' && w.net > 0 && !w.wins);
const winsOut = W.filter(w => w.bucket !== 'open' && w.net > 0 && w.wins).length;
lines.push('');
lines.push(`Working bar (likely or certain hold, net > 0, the score does not win): ${bar.length} windows in ${games} games = ${f2((10 * bar.length) / games)} per 10 games (bar: about 1); ${winsOut} more left out because the score wins the game. Of them with a useful target: ${bar.filter(w => w.useful).length}. Holding by the rig's lack of a way in: ${bar.filter(w => w.bucket === 'likely').length}; of those, the Runner's deck list holds an uninstalled breaker for the missing type: ${bar.filter(w => w.answer?.answers?.length).length} (read: ${bar.filter(w => w.answer).length}). By card: ${JSON.stringify(bar.reduce((m, w) => ((m[NAMES[w.card]] = (m[NAMES[w.card]] ?? 0) + 1), m), {}))}. Net > 0 at a 25% steal chance (net > 0.25 x steal price): ${bar.filter(w => w.net > 0.25 * w.steal).length}; at 10%: ${bar.filter(w => w.net > 0.1 * w.steal).length}.`);
lines.push(`Hold walk says it holds (the stop share, runnerTurn, Corp credits now + 1 a click left): ${W.filter(w => w.hold0.holds).length}/${W.length} = ${f2(W.filter(w => w.hold0.holds).length / Math.max(1, W.length))}; holds with the Runner +4: ${W.filter(w => w.holdX.holds).length}.`);
lines.push('');
lines.push('By card: windows / games with that card\'s deck, buckets c/l/o, net > 0 (by bucket c/l), mean gain, mean net');
const deckCard = {};
for (const d of deals) for (const w of d.windows) (deckCard[d.corpDeck] ??= new Set()).add(w.card);
for (const code of Object.keys(NAMES)) {
  const ws = W.filter(w => String(w.card) === code);
  if (!ws.length) continue;
  const g = deals.filter(d => d.windows.some(w => String(w.card) === code) || [...(deckCard[d.corpDeck] ?? [])].includes(code)).length;
  const c = ws.filter(w => w.bucket === 'certain'), l = ws.filter(w => w.bucket === 'likely'), o = ws.filter(w => w.bucket === 'open');
  lines.push(`- ${NAMES[code]}: ${ws.length} windows; buckets ${c.length}/${l.length}/${o.length}; net > 0 ${c.filter(w => w.net > 0).length}/${l.filter(w => w.net > 0).length}; mean gain ${f2(mean(ws.map(w => w.gain)))}, mean net ${f2(mean(ws.map(w => w.net)))}; useful ${ws.filter(w => w.useful).length}`);
}
lines.push('');
lines.push('By Corp deck: games, windows, per game');
const byDeck = {};
for (const d of deals) {
  const b = (byDeck[d.corpDeck] ??= { games: 0, windows: 0, bar: 0 });
  b.games++;
  b.windows += d.windows.length;
  b.bar += d.windows.filter(w => w.bucket !== 'open' && w.net > 0).length;
}
for (const [k, b] of Object.entries(byDeck).sort((a, b) => b[1].windows / b[1].games - a[1].windows / a[1].games)) lines.push(`- ${k}: ${b.games} games, ${b.windows} windows (${f2(b.windows / b.games)} a game), bar windows ${b.bar}`);
lines.push('');
const a0 = W.filter(w => w.a === 0);
lines.push(`Windows where the Corp could buy no advance next turn (no credits after the holding rez): ${a0.length}. Clicks left at the window: ${JSON.stringify(W.reduce((m, w) => ((m[w.clicksLeft] = (m[w.clicksLeft] ?? 0) + 1), m), {}))}.`);
const ms = W.map(w => w.ms).sort((a, b) => a - b);
lines.push(`Time: hold read (two walks, 0 and +4) ${f2(mean(ms))} ms a window, worst ${f2(ms[ms.length - 1])} ms; at ${f2(W.length / games)} windows a game that is ${f2((mean(ms) * W.length) / games)} ms a game.`);
lines.push('');
lines.push('Unscored at turn end (already held): ' + JSON.stringify(U.slice(0, 12)));
lines.push('');
lines.push('Best nets (likely or certain):');
for (const w of [...bar].sort((a, b) => b.net - a.net).slice(0, 8)) lines.push(`- ${w.pool}:${w.seed} ${w.corpDeck} v ${w.runnerDeck}: ${w.bucket}, a ${w.a}, gain ${w.gain}, cost ${w.advCost}, net ${w.net}, steal ${w.steal}, margin ${w.hold0.margin}, deck answers ${JSON.stringify(w.answer?.answers ?? null)} | ${JSON.stringify(w.picture)}`);
lines.push('Worst holds that hold (most negative net, certain):');
for (const w of [...bucket('certain')].sort((a, b) => a.net - b.net).slice(0, 3)) lines.push(`- ${w.pool}:${w.seed} ${w.corpDeck} v ${w.runnerDeck}: a ${w.a}, gain ${w.gain}, cost ${w.advCost}, net ${w.net}, steal ${w.steal} | ${JSON.stringify(w.picture)}`);
lines.push('Open windows with the best net (hold looks wrong: the Runner gets in):');
for (const w of [...bucket('open')].sort((a, b) => b.net - a.net).slice(0, 3)) lines.push(`- ${w.pool}:${w.seed} ${w.corpDeck} v ${w.runnerDeck}: a ${w.a}, net ${w.net}, steal ${w.steal}, margin ${w.hold0.margin}, entries ${w.hold0.entries} | ${JSON.stringify(w.picture)}`);
if (errors.length) lines.push('Errors: ' + errors.map(e => `${e.pool}:${e.seed} ${e.error.slice(0, 160)}`).join(' / '));
console.log(lines.join('\n'));
