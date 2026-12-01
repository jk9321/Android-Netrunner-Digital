// Untangle U4 step 0a: u4-moved.ts's lines summed. The deal (a human file: the file) is the unit of every SE: a deal's
// moved picks are summed per deal first. "off - on" is the continuation with the look-ahead's own pick (placementRules
// off) less the one with the debt's pick (on), both played on by the playing agents (placementRules on).
//   node scripts/untangle/u4-moved-sum.mjs <dir of shard .txt files> [--json out.json]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const deals = [];
const errors = [];
const cuts = [];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'done') done++;
  }
}
const seen = new Set();
const D = deals.filter(d => !seen.has(`${d.pool}:${d.seed}`) && seen.add(`${d.pool}:${d.seed}`));
console.log(`shards done ${done}, deals ${D.length} (${deals.length - D.length} repeats), errors ${errors.length}, cut ${cuts.length}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);
{
  const by = {};
  for (const d of D) for (const [k, v] of Object.entries(d.swallowed ?? {})) by[k] = (by[k] ?? 0) + v;
  console.log(`swallowed throws: playing tree ${D.reduce((a, d) => a + (d.swallowedSrc ?? 0), 0)}; asked/continuation trees ${Object.keys(by).length ? Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') : 'none'}; human replays broken ${D.filter(d => d.replayBroke).length}`);
}

/** Ratio estimate over deals (x summed per deal over n picks), linearised SE. */
function ratio(rows) {
  const X = rows.reduce((a, r) => a + r.x, 0), N = rows.reduce((a, r) => a + r.n, 0);
  if (!N) return { m: NaN, se: NaN, N, X };
  const m = X / N, k = rows.length;
  const v = k > 1 ? ((rows.reduce((a, r) => a + (r.x - m * r.n) ** 2, 0) / (k - 1)) * k) / N ** 2 : NaN;
  return { m, se: Math.sqrt(v), N, X };
}
/** A per-game mean (the sum over a deal's picks) with its SE over all deals of the pool (deals with no pick count 0). */
function perGame(rows, nDeals) {
  const xs = [...rows.map(r => r.x), ...Array(Math.max(0, nDeals - rows.length)).fill(0)];
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length;
  return { m, se: Math.sqrt(v) };
}
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const pm = (r, s = 1, d = 2) => `${f(r.m * s, d)} ± ${f(r.se * s, d)}`;
const KINDS = ['iceCentral', 'iceRemote', 'agendaBare', 'agendaIced', 'assetBare', 'assetCovered', 'overRoot', 'other'];
const summary = {};

for (const pool of ['all', 'selfplay', ...new Set(D.map(d => d.pool))]) {
  const ds = pool === 'all' ? D : pool === 'selfplay' ? D.filter(d => d.pool !== 'human') : D.filter(d => d.pool === pool);
  if (!ds.length) continue;
  const boards = ds.flatMap(d => d.boards ?? []);
  const moved = ds.flatMap(d => (d.boards ?? []).filter(b => b.moved).map(b => ({ d, b })));
  console.log(`\n## ${pool}: ${ds.length} deals, ${boards.length} install decisions asked (${boards.filter(b => b.heavy).length} heavy), ${moved.length} moved (${f(moved.length / ds.length)} a game, ${f((100 * moved.length) / Math.max(1, boards.length), 1)}% of install decisions)`);
  if (pool !== 'human') console.log(`  bars: copy faithful same ${boards.filter(b => b.played === 'same').length}, differs ${boards.filter(b => b.played === 'differs' && !b.human).length}; ctl = on ${boards.filter(b => b.ctl === 'same').length}, differs ${boards.filter(b => b.ctl === 'differs').length}`);
  else console.log(`  (fresh agents; the human file's own move = on's pick at ${boards.filter(b => b.played === 'same').length} of ${boards.length}; aiCorp boards ${boards.filter(b => b.human === 'aiCorp').length}, humanCorp ${boards.filter(b => b.human === 'humanCorp').length})`);
  const per = (sel, key) => {
    const rows = [];
    for (const d of ds) {
      const ms = (d.boards ?? []).filter(b => b.moved && sel(b) && b.moved.cont && (key !== 'result' || b.moved.cont.on.result !== undefined));
      if (!ms.length) continue;
      rows.push({ x: ms.reduce((a, b) => a + (b.moved.cont.off[key] - b.moved.cont.on[key]), 0), n: ms.length });
    }
    return rows;
  };
  const totalRes = per(() => true, 'result');
  const totalX = totalRes.reduce((a, r) => a + r.x, 0);
  console.log('  class          | moved | share | same card | leaf off-on a pick | pts off-on a pick | win off-on a pick (pp) | win a game (pp) | share of win sum');
  const rowsOut = {};
  for (const k of ['ALL', ...KINDS]) {
    const sel = k === 'ALL' ? () => true : b => b.moved.kind === k;
    const n = moved.filter(({ b }) => sel(b)).length;
    if (!n) continue;
    const same = moved.filter(({ b }) => sel(b) && b.moved.sameCard).length;
    const leafR = ratio(per(sel, 'leaf').map(r => ({ ...r, x: Math.max(-1e3, Math.min(1e3, r.x)) })));
    const ptsR = ratio(per(sel, 'pts'));
    const resRows = per(sel, 'result');
    const resR = ratio(resRows);
    const game = perGame(resRows, ds.length);
    const share = totalX ? resR.X / totalX : NaN;
    rowsOut[k] = { n, same, leaf: leafR, pts: ptsR, win: resR, game, share };
    console.log(
      `  ${k.padEnd(14)} | ${String(n).padStart(5)} | ${f((100 * n) / moved.length, 1).padStart(5)}% | ${f((100 * same) / n, 0).padStart(3)}% | ${pm(leafR).padStart(18)} | ${pm(ptsR).padStart(17)} | ${pm(resR, 100, 1).padStart(14)} (${f(resR.m / resR.se, 1)} SE) | ${pm(game, 100, 2).padStart(13)} | ${f(100 * share, 0)}%`,
    );
  }
  summary[pool] = rowsOut;
  // Cross table: the debt's kind (on) against the look-ahead's (off)
  const cross = {};
  for (const { b } of moved) cross[`${b.moved.kindOn} -> ${b.moved.kindOff}`] = (cross[`${b.moved.kindOn} -> ${b.moved.kindOff}`] ?? 0) + 1;
  console.log(`  on -> off kinds: ${Object.entries(cross).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  const bio = moved.filter(({ b }) => b.moved.on.at?.bioroid || b.moved.off.at?.bioroid);
  if (bio.length) {
    const r = ratio(per(b => !!(b.moved.on.at?.bioroid || b.moved.off.at?.bioroid), 'result'));
    console.log(`  a rezzed bioroid at either destination: ${bio.length} moved; win off-on a pick ${pm(r, 100, 1)} pp`);
  }
  // Margins: the look-ahead (off tree) value of its own pick less the debt's pick, where both were scored
  const mg = moved.map(({ b }) => b.moved.vals.off).filter(v => v[0] !== null && v[1] !== null).map(v => v[1] - v[0]);
  if (mg.length) {
    mg.sort((a, b) => a - b);
    console.log(`  look-ahead margin (off tree: its pick less the debt's, both scored) n ${mg.length}, median ${f(mg[mg.length >> 1])}, quartiles ${f(mg[mg.length >> 2])} / ${f(mg[(3 * mg.length) >> 2])}; debt pick not a candidate off ${moved.filter(({ b }) => b.moved.vals.off[0] === null).length}`);
  }
  // Examples per class: the worst three by win then leaf
  for (const k of KINDS) {
    const ex = moved.filter(({ b }) => b.moved.kind === k && b.moved.cont).sort((x, y) => (x.b.moved.cont.off.result ?? 0) - (x.b.moved.cont.on.result ?? 0) - ((y.b.moved.cont.off.result ?? 0) - (y.b.moved.cont.on.result ?? 0)) || x.b.moved.cont.off.leaf - x.b.moved.cont.on.leaf - (y.b.moved.cont.off.leaf - y.b.moved.cont.on.leaf));
    if (!ex.length) continue;
    const say = d => (d.type === 'INSTALL_CARD' ? `${d.title}@${d.dest}` : d.type === 'PLAY_OPERATION_OR_EVENT' ? d.title : d.type);
    console.log(`  ${k} worst: ${ex.slice(0, 4).map(({ d, b }) => `${d.pool} ${d.seed} T${b.T} s${b.step} (${say(b.moved.on)} -> ${say(b.moved.off)}; leaf ${f(b.moved.cont.off.leaf - b.moved.cont.on.leaf, 1)}, win ${(b.moved.cont.off.result ?? 0) - (b.moved.cont.on.result ?? 0)})`).join('; ')}`);
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
