/** X-09: the order-question audit over fuzz games: node --import tsx scripts/x05/order-audit.ts <from> <to> */
import { fuzzEngineGame, pairing } from '../engine-fuzz-check';
const [from, to] = process.argv.slice(2).map(Number);
let bad = 0;
for (let g = from; g < to; g++) {
  const { corp, runner } = pairing(g);
  const res = fuzzEngineGame(910000 + g, corp, runner);
  const fs = res.failures.filter(f => f.check === 'order-question-did-nothing');
  bad += fs.length;
  for (const f of fs) console.log(910000 + g, f.detail);
  const other = res.failures.filter(f => f.check !== 'order-question-did-nothing');
  if (other.length) console.log(910000 + g, 'OTHER', other[0].check);
}
console.log(`games ${to - from}, order audit failures ${bad}`);
