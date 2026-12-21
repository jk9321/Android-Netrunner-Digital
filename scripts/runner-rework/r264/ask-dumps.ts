// R-264 step 0 for R-263: the Runner's walk question on each dumped board (replay-slow.ts DUMP_STEPS: part 2's stop
// windows), as runLine asks it mid-run (the run under way), and runWorth on the run's server from a fresh turn's start;
// the time, the end boards, the memo entries of its Traversal and the fired grain. Measurement only.
//   FILES=a.json,b.json npx vite-node scripts/runner-rework/r264/ask-dumps.ts
import { readFileSync } from 'node:fs';
import '../../../src/ai';
import { asSide } from '../../../src/ai/pricing';
import { runLine } from '../../../src/ai/runner/runLine';
import { accessFires } from '../../../src/ai/accessPrices';
import { Traversal, walkWork } from '../../../src/ai/walk/traversal';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = Traversal.prototype as any;
let entries: number[] = [];
for (const entry of ['fromIce', 'fromRunStart', 'fromServer', 'fromRedirect', 'fromMovement']) {
  const f = P[entry];
  P[entry] = function (...args: unknown[]) {
    try {
      return f.apply(this, args);
    } finally {
      if (this.r.jackOut) entries.push(this.memo.size);
    }
  };
}
accessFires.on = true;
for (const file of (process.env.FILES ?? '').split(',').filter(Boolean)) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s: any = JSON.parse(readFileSync(file, 'utf8'));
  const run = s.activeRun;
  const server: string = run?.server ?? process.env.SERVER ?? 'hq';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const asks: [string, any][] = [['under way', s]];
  if (process.env.FRESH) asks.push(['fresh 4 clicks', { ...s, activeRun: null, pendingPrompts: [], priority: null, runner: { ...s.runner, clicks: 4 }, activePlayer: 'runner' }]);
  for (const [what, b] of asks) {
    entries = [];
    const f0 = { coarse: accessFires.walkCoarse, jack: accessFires.walkJack };
    const w0 = walkWork.w, t = Date.now();
    let worth: number | string;
    try {
      worth = asSide('runner', () => runLine(b, server, {}, { line: process.env.LINED === '1' }).worth);
    } catch (e) {
      worth = String(e).slice(0, 120);
    }
    console.log(JSON.stringify({ file: file.split('/').pop(), what, server, phase: run?.phase, ice: s.corp.servers[server]?.ice.map((c: { cardCode: string; isRezzed: boolean }) => c.cardCode + (c.isRezzed ? 'R' : '')).join(' '), clicks: b.runner.clicks, worth, ms: Date.now() - t, endBoards: walkWork.w - w0, entries, coarse: accessFires.walkCoarse - f0.coarse, jack: accessFires.walkJack - f0.jack, heapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20) }));
  }
}
