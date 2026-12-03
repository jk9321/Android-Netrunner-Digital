// R-D Part 5 bar 1 (red team P1): the moved Corp picks of rd-part5/lockstep.ts (kind 'corpMove'), listed, and the read that
// would show the Nov 5 failure: the parent played a money operation where the tip kept it, against a Runner holding Clean
// Getaway, Transfer of Wealth or Red Team.
//   node scripts/runner-rework/rd-part5/corp-moves.mjs out/*.txt
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
const text = files.length ? files.map(f => readFileSync(f, 'utf8')).join('\n') : readFileSync(0, 'utf8');
const moves = [];
for (const line of text.split('\n')) {
  if (!line.startsWith('{') || !line.includes('"corpMove"')) continue;
  try {
    moves.push(JSON.parse(line));
  } catch {
    /* a cut line */
  }
}
const cardOf = pick => {
  try {
    const a = JSON.parse(pick);
    return a.type + (a.cardInstanceId ? `:${a.cardInstanceId}` : '');
  } catch {
    return pick.slice(0, 60);
  }
};
const byClass = {};
for (const m of moves) byClass[m.cls || 'none'] = (byClass[m.cls || 'none'] ?? 0) + 1;
console.log(`moved Corp picks: ${moves.length} ${JSON.stringify(byClass)}`);
let kept = 0;
for (const m of moves) {
  const parentOp = /PLAY_OPERATION_OR_EVENT/.test(m.parent);
  const tipOp = /PLAY_OPERATION_OR_EVENT/.test(m.tip);
  const flag = parentOp && !tipOp && m.hqMoney.length && m.runnerMoneyRuns.length;
  if (flag) kept++;
  console.log(`  ${m.pool}:${m.seed} T${m.T} ${m.k} [${m.cls}] Corp ${m.corpCredits} cr, Runner ${m.runnerCredits} cr; HQ money ${JSON.stringify(m.hqMoney)}; Runner holds ${JSON.stringify(m.runnerMoneyRuns)}${flag ? '  <- money operation kept (Nov 5 read)' : ''}`);
  console.log(`      parent ${cardOf(m.parent)}  tip ${cardOf(m.tip)}`);
}
console.log(`money operation kept against a money run event (the Nov 5 failure's read): ${kept}`);
