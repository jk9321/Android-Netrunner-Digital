// Summary of scripts/simple-corp/play.ts lines: node scripts/simple-corp/sum.mjs <arm files...> [--base <files...>]
// Win rate +- SE, Jeff's four behaviour bars (+- SE over games), and the paired difference on shared deals.
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const cut = args.indexOf('--base');
const armFiles = cut < 0 ? args : args.slice(0, cut);
const baseFiles = cut < 0 ? [] : args.slice(cut + 1);
const load = fs => fs.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const se = xs => { const m = mean(xs); return xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length) : NaN; };
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-');
function table(gs, name) {
  const win = gs.map(g => (g.winner === 'corp' ? 1 : 0));
  const per = k => gs.map(g => g[k]);
  const inst = gs.flatMap(g => g.installIce);
  const rez = gs.reduce((a, g) => a + g.iceRezzed, 0) / Math.max(1, gs.reduce((a, g) => a + g.iceSeen, 0));
  const rezPer = gs.filter(g => g.iceSeen).map(g => g.iceRezzed / g.iceSeen);
  const hqPer = gs.filter(g => g.corpTurns).map(g => g.hqAgendaSum / g.corpTurns);
  const used = gs.reduce((a, g) => a + g.windowsUsed, 0) / Math.max(1, gs.reduce((a, g) => a + g.windows, 0));
  console.log(`== ${name}: ${gs.length} games`);
  console.log(`  Corp win        ${f(100 * mean(win), 1)}% +- ${f(100 * se(win), 1)}   (no winner: ${gs.filter(g => !g.winner).length})`);
  console.log(`  windows/game    ${f(mean(per('windows')))} +- ${f(se(per('windows')))}   used ${f(100 * used, 0)}%      Jeff 2.0-2.1`);
  console.log(`  remote ice at agenda install ${f(mean(inst))} +- ${f(se(inst))} (${inst.length} installs, ${f(inst.length / gs.length)}/game)   Jeff 1.6`);
  const gap = gs.flatMap(g => g.installGap ?? []);
  if (gap.length) console.log(`  agenda installs into a remote the Runner can pay through now ${f(100 * gap.filter(x => x <= 0).length / gap.length, 0)}%, over budget+3 ${f(100 * gap.filter(x => x > 3).length / gap.length, 0)}%`);
  console.log(`  ice rezzed      ${f(100 * rez, 0)}% (per game ${f(100 * mean(rezPer), 0)} +- ${f(100 * se(rezPer), 0)})   Jeff 62-71%`);
  console.log(`  HQ agendas/turn ${f(mean(hqPer))} +- ${f(se(hqPer))}   Jeff 1.4;  HQ agenda-turns/game (agendas summed over Corp turn starts) ${f(mean(per('hqAgendaSum')))}, turns with one (T3+) ${f(mean(per('hqAgendaTurns')))}`);
  const fr = gs.filter(g => g.firstRemoteIce !== undefined).map(g => g.firstRemoteIce || g.turns + 1);
  if (fr.length) console.log(`  first iced remote, turn ${f(mean(fr))} +- ${f(se(fr))} (none: next turn after the end)`);
  const st = {};
  for (const g of gs) for (const [k, v] of Object.entries(g.stolen ?? {})) st[k] = (st[k] ?? 0) + v / gs.length;
  console.log(`  Runner points/game by server: ${Object.entries(st).map(([k, v]) => k + ' ' + f(v)).join('  ')}`);
  const sp = {};
  for (const g of gs) for (const [k, v] of Object.entries(g.iceSpend ?? {})) { const b = (sp[k] ??= { n: 0, cr: 0, rez: 0 }); b.n += v.n; b.cr += v.cr; b.rez += v.rez; }
  const totN = Object.values(sp).reduce((a, b) => a + b.n, 0), totC = Object.values(sp).reduce((a, b) => a + b.cr, 0);
  if (totN) console.log(`  ice installs (share, credits share) ${Object.entries(sp).sort().map(([k, v]) => `${k} ${f(v.n / gs.length)}/g (${f(100 * v.n / totN, 0)}%, cr ${f(100 * v.cr / Math.max(1, totC), 0)}%)`).join('  ')}`);
  console.log(`  broke turns/game ${f(mean(per('brokeTurns')))}  pts ${f(mean(per('corpPts')))}-${f(mean(per('runnerPts')))}  turns ${f(mean(per('turns')), 1)}  secs/game ${f(mean(per('secs')), 1)}`);
}
const arm = load(armFiles);
table(arm, 'arm');
if (baseFiles.length) {
  const base = load(baseFiles);
  table(base, 'base');
  const key = g => `${g.seed}|${g.corp}|${g.runner}`;
  const bm = new Map(base.map(g => [key(g), g]));
  const d = arm.filter(g => bm.has(key(g))).map(g => (g.winner === 'corp' ? 1 : 0) - (bm.get(key(g)).winner === 'corp' ? 1 : 0));
  console.log(`== paired on ${d.length} shared deals: Corp win ${f(100 * mean(d), 1)} +- ${f(100 * se(d), 1)} points`);
  const byCorp = {};
  for (const g of arm) if (bm.has(key(g))) { const b = (byCorp[g.corp] ??= [0, 0, 0]); b[0]++; b[1] += g.winner === 'corp'; b[2] += bm.get(key(g)).winner === 'corp'; }
  for (const [c, [n, a, b]] of Object.entries(byCorp).sort()) console.log(`  ${c.padEnd(48)} ${n} games  arm ${a}  base ${b}`);
}
