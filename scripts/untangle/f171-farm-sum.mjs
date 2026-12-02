// F171a's farm read (brief untangle/briefs/f171-stopper-cost-priced.md rev 1, "Bars"): sums scripts/untangle/f171-farm.ts.
//   node scripts/untangle/f171-farm-sum.mjs <dir with the shard .txt files>
// Per tree (parent, tip), each tree's own games: stopper approach prompts by root class ('alone', 'trashable', 'agenda')
// and runLoss (0 or > 0), the fires (cost paid), agendas trashed by the cost; after a "no": points stolen on that run,
// Corp cards the Runner trashed there (M1), games lost on that run (S1's class); fires on a server in a turn that still
// ended in a steal on that server (M2); games, Corp wins. Bar: fires at runLoss 0 on 'alone' + 'trashable' go to near 0;
// fires at runLoss > 0 are read as counts (each tree plays its own games, so they are not paired).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const games = rows.filter(r => r.kind === 'game');
const errors = rows.filter(r => r.kind === 'error' || r.kind === 'fatal');
const cuts = rows.filter(r => r.kind === 'cut');
console.log(`F171a farm read: ${games.length} games, ${errors.length} errors, ${cuts.length} cuts`);
for (const tree of ['parent', 'tip']) {
  const gs = games.filter(g => g.tree === tree);
  const cell = {};
  const trashedAfterNo = {};
  let lostOnNo = 0;
  let m2 = 0;
  let fires = 0;
  for (const g of gs) {
    for (const a of g.asks) {
      const k = `${a.cls}/${a.loss > 0 ? 'loss>0' : 'loss0'}`;
      const c = (cell[k] ??= { asks: 0, fires: 0, agendasTrashed: 0, noStole: 0, noRunnerTrashed: 0 });
      c.asks++;
      if (a.paid) {
        c.fires++;
        fires++;
        c.agendasTrashed += a.trashedAgendas;
        if (g.steals.some(x => x.T === a.T && x.server === a.server)) m2++;
      } else {
        c.noStole += a.stole;
        c.noRunnerTrashed += a.runnerTrashed.length;
        for (const t of a.runnerTrashed) trashedAfterNo[t] = (trashedAfterNo[t] ?? 0) + 1;
        if (a.gameEndedOnRun === 'runner') lostOnNo++;
      }
    }
  }
  const corpWins = gs.filter(g => g.winner === 'corp').length;
  console.log(`\n## ${tree}: ${gs.length} games, Corp wins ${corpWins}; fires ${fires}; fires on a server in a turn that still ended in a steal there (M2) ${m2}; games lost on the run after a "no" ${lostOnNo}`);
  console.log('| root / runLoss | asks | fires | agendas trashed by the cost | after "no": points stolen | after "no": Corp cards trashed by the Runner |');
  console.log('|---|--:|--:|--:|--:|--:|');
  for (const [k, c] of Object.entries(cell).sort()) console.log(`| ${k} | ${c.asks} | ${c.fires} | ${c.agendasTrashed} | ${c.noStole} | ${c.noRunnerTrashed} |`);
  console.log(`Corp cards the Runner trashed after a "no": ${JSON.stringify(trashedAfterNo)}`);
}
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
