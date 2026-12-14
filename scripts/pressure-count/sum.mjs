// Runner pressure count summary: node scripts/pressure-count/sum.mjs jeff.json ai1.json [ai2.json ...]
// Rates are ratios over turns, SEs clustered by game (ratio estimator), so one long game counts once.
import { readFileSync } from 'node:fs';
const games = process.argv.slice(2).flatMap(f => { const d = JSON.parse(readFileSync(f, 'utf8')); return (d.games ?? d).map(g => ({ who: g.who ?? d.who, ...g })); });
const whos = [...new Set(games.map(g => g.who))];
const ratio = (gs, num, den) => {
  const ys = gs.map(g => g.turns.filter(den).reduce((n, t) => n + num(t), 0));
  const xs = gs.map(g => g.turns.filter(den).length);
  const X = xs.reduce((a, b) => a + b, 0), Y = ys.reduce((a, b) => a + b, 0);
  if (!X) return { r: NaN, se: NaN, n: 0, g: 0 };
  const r = Y / X, n = gs.filter((_, i) => xs[i] > 0).length;
  const v = n > 1 ? (n / (n - 1)) * ys.reduce((a, y, i) => a + (y - r * xs[i]) ** 2, 0) / X ** 2 : NaN;
  return { r, se: Math.sqrt(v), n: X, g: n };
};
const perGame = (gs, f) => {
  const v = gs.map(f), m = v.reduce((a, b) => a + b, 0) / v.length;
  return { r: m, se: Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1) / v.length), n: v.length, g: v.length };
};
const all = () => true;
const rows = [
  ['runs/turn HQ', t => t.runs.hq, all], ['runs/turn R&D', t => t.runs.rd, all], ['runs/turn Archives', t => t.runs.archives, all], ['runs/turn remote', t => t.runs.remote, all],
  ['runs/turn all', t => t.runs.hq + t.runs.rd + t.runs.archives + t.runs.remote, all],
  ['HQ runs/turn, HQ <=3 cards', t => t.runs.hq, t => t.hqSize <= 3], ['HQ runs/turn, HQ 4-5', t => t.runs.hq, t => t.hqSize >= 4 && t.hqSize <= 5], ['HQ runs/turn, HQ 6+', t => t.runs.hq, t => t.hqSize >= 6],
  ['HQ runs/turn, HQ ice 0', t => t.runs.hq, t => t.hqIce === 0], ['HQ runs/turn, HQ ice 1', t => t.runs.hq, t => t.hqIce === 1], ['HQ runs/turn, HQ ice 2+', t => t.runs.hq, t => t.hqIce >= 2],
  ['remote runs on unadvanced facedown / such turn', t => t.unadvRuns, t => t.unadvTargets > 0], ['remote runs on advanced facedown / such turn', t => t.advRuns, t => t.advTargets > 0],
  ['  of which on iced remotes', t => t.unadvRunsIced ?? NaN, t => t.unadvTargets > 0],
  ['pressure turns (a run on an unseen card)', t => (t.pressure ? 1 : 0), all],
];
const fmt = x => (Number.isFinite(x.r) ? `${x.r.toFixed(3)} ± ${x.se.toFixed(3)}` : 'n/a');
const base = whos.includes('jeff') ? 'jeff' : whos[0];
console.log(`| measure | ${whos.map(w => `${w} (turns; games)`).join(' | ')} | ${whos.filter(w => w !== base).map(w => `${w}/${base}`).join(' | ')} |`);
console.log(`|---|${whos.map(() => '---|').join('')}${whos.filter(w => w !== base).map(() => '---|').join('')}`);
const out = (name, calc) => {
  const by = Object.fromEntries(whos.map(w => [w, calc(games.filter(g => g.who === w))]));
  const ratios = whos.filter(w => w !== base).map(w => {
    const a = by[w], b = by[base], q = a.r / b.r;
    const inside = Math.abs(b.r - a.r) <= 1.96 * a.se;
    return `${q.toFixed(2)}${inside || (q >= 0.8 && q <= 1.25) ? ' close' : ''}`;
  });
  console.log(`| ${name} | ${whos.map(w => `${fmt(by[w])} (${by[w].n}; ${by[w].g})`).join(' | ')} | ${ratios.join(' | ')} |`);
};
for (const [name, num, den] of rows) out(name, gs => ratio(gs, num, den));
for (const z of ['hq', 'rd', 'remote', 'archives']) out(`points/game from ${z}`, gs => perGame(gs, g => g.game.points[z]));
out('Corp agenda installs/game into iced remotes', gs => perGame(gs, g => g.game.agendaInstalls?.iced ?? NaN));
out('Corp agenda installs/game into bare remotes', gs => perGame(gs, g => g.game.agendaInstalls?.bare ?? NaN));
out('iced share of remote agenda installs', gs => { const i = gs.reduce((a, g) => a + (g.game.agendaInstalls?.iced ?? NaN), 0), b = gs.reduce((a, g) => a + (g.game.agendaInstalls?.bare ?? NaN), 0); return { r: i / (i + b), se: 0, n: i + b, g: gs.length }; });
out('Runner turns/game', gs => perGame(gs, g => g.turns.length));
out('Runner win share (finished games)', gs => perGame(gs.filter(g => g.finished), g => (g.game.winner === 'runner' ? 1 : 0)));
