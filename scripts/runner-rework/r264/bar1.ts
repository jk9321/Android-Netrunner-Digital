// R-264 bar 1 (brief runner-rework/briefs/rd-264-walk-size.md rev 1): board-step390 at board clicks 0-4, one ask per
// process so RSS is its own: MODE=worth (runnerPorts.runWorth), row (runner/read.ts runRow, the lined pass) or tao (the
// whole cards/systemGateway.ts taoSwap). SWAP=1 asks the swapped board (HQ's outer ice with R&D's third, the slow one);
// CTRL=1 is the no-stopper control (LEO Construction's stopper entry deleted in this process). Measurement only.
//   BOARD=tests/fixtures/r264/board-step390.json STEP=<step file> PAIR=1772 MODE=row CLICKS=2 SWAP=1 npx vite-node scripts/runner-rework/r264/bar1.ts
import { readFileSync, writeFileSync } from 'node:fs';
import '../../../src/ai';
import { CARDS } from '../../../src/ai/cards';
import { taoSwap } from '../../../src/ai/cards/systemGateway';
import { makeTable } from '../../../src/ai/params';
import { asSide, setTables } from '../../../src/ai/pricing';
import { runRow } from '../../../src/ai/runner/read';
import { runnerPorts } from '../../../src/ai/runnerPorts';
import { accessFires } from '../../../src/ai/accessPrices';
import { walkWork } from '../../../src/ai/walk/traversal';
import { learnJobs } from '../../learn/jobs';
import { readStepFile } from '../../learn/stepfile';

const env = process.env;
if (env.STEP) {
  const pair = Number(env.PAIR ?? 1772);
  const job = learnJobs(readStepFile(env.STEP), pair, pair + 1, 0, 2).find(j => j.arm === (env.ARM ?? 'plus'))!;
  setTables({ active: { corp: makeTable(job.tables.active.corp), runner: makeTable(job.tables.active.runner) }, published: { corp: makeTable(job.tables.published.corp), runner: makeTable(job.tables.published.runner) } });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
if (env.CTRL) delete (CARDS['35035'] as any).stopper;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const state: any = JSON.parse(readFileSync(env.BOARD!, 'utf8'));
const sv = state.corp.servers;
let board = { ...state, activeRun: null, pendingPrompts: [], runner: { ...state.runner, clicks: Number(env.CLICKS ?? 4) } };
if (env.SWAP) {
  const a = sv.hq.ice[0], b = sv.rd.ice[2];
  board = { ...board, corp: { ...board.corp, servers: { ...sv, hq: { ...sv.hq, ice: sv.hq.ice.map((c: unknown) => (c === a ? b : c)) }, rd: { ...sv.rd, ice: sv.rd.ice.map((c: unknown) => (c === b ? a : c)) } } } };
}
const server = env.SERVER ?? 'hq';
const mode = env.MODE ?? 'worth';
accessFires.on = true;
// TRACE=1 (tao): each runWorth the swap asks, with its fires; DUMP=<dir> writes each fired board for an exact re-ask.
if (env.TRACE) {
  const inner = runnerPorts.runWorth;
  let n = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (runnerPorts as any).runWorth = (s: any, id: string, o: any) => {
    const c0 = accessFires.walkCoarse, j0 = accessFires.walkJack, e0 = walkWork.w, t0 = Date.now();
    const w = inner(s, id, o);
    const coarse = accessFires.walkCoarse - c0, jack = accessFires.walkJack - j0;
    const ice = s.corp.servers[id].ice.map((c: { cardCode: string; isRezzed: boolean }) => c.cardCode + (c.isRezzed ? 'R' : '')).join(' ');
    if ((coarse || jack) && env.DUMP) writeFileSync(`${env.DUMP}/tao-${n}-${id}.json`, JSON.stringify(s));
    console.log(JSON.stringify({ ask: n++, server: id, ice, worth: w, ms: Date.now() - t0, endBoards: walkWork.w - e0, coarse, jack }));
    return w;
  };
}
const w0 = walkWork.w, t = Date.now();
const out = asSide('runner', () => (mode === 'tao' ? taoSwap(board) : mode === 'row' ? runRow(board, server, {}).worth : runnerPorts.runWorth(board, server, {})));
console.log(JSON.stringify({ mode, swap: !!env.SWAP, ctrl: !!env.CTRL, clicks: board.runner.clicks, server, out, ms: Date.now() - t, endBoards: walkWork.w - w0, coarse: accessFires.walkCoarse, jack: accessFires.walkJack, peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024) }));
