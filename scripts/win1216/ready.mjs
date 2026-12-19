import { readFileSync, readdirSync, existsSync } from 'node:fs';
const cards = JSON.parse(readFileSync('/home/user/an/cards.json', 'utf8'));
const typ = c => cards[c]?.t ?? '?';
const games = JSON.parse(readFileSync('/tmp/win1216/fixtures.json', 'utf8')).filter(g => g.winner);
for (const d of ['sp', 'std']) if (existsSync('/tmp/win1216/' + d)) for (const f of readdirSync('/tmp/win1216/' + d)) games.push(JSON.parse(readFileSync(`/tmp/win1216/${d}/${f}`, 'utf8')));
const stdSeeds = new Set(readdirSync('/tmp/win1216/std').map(f => Number(f.split('.')[0])));
for (const f of readdirSync('/tmp/win1216').filter(f => f.startsWith('teacher-'))) for (const g of JSON.parse(readFileSync('/tmp/win1216/' + f, 'utf8'))) if (stdSeeds.has(g.seed)) games.push({ ...g, source: 'teacherDP16_sameDeals' });
const by = {};
for (const g of games) {
  const S = (by[g.source] ??= { turns: 0, iced: 0, locked: 0, remIce: 0, centralIce: 0, rezzed: 0, ice: 0, cc: 0 });
  for (const r of g.recs) {
    const a = r.snap; if (a.turn < 4 || a.turn > 14) continue;
    S.turns++;
    const rem = Object.entries(a.corp.servers).filter(([id]) => id.startsWith('remote'));
    const ready = rem.filter(([, sv]) => sv.ice.length > 0 && sv.root.every(c => typ(c[0]) === 'upgrade'));
    if (ready.length) S.iced++;
    if (ready.some(([id]) => r.cost[id] === 999 || r.cost[id] > a.runner.credits + 3)) S.locked++;
    S.remIce += rem.reduce((n, [, sv]) => n + sv.ice.length, 0);
    S.centralIce += ['hq', 'rd', 'archives'].reduce((n, id) => n + (a.corp.servers[id]?.ice.length ?? 0), 0);
    const all = Object.values(a.corp.servers).flatMap(sv => sv.ice);
    S.ice += all.length; S.rezzed += all.filter(c => c[1]).length; S.cc += a.corp.credits;
  }
}
for (const [k, S] of Object.entries(by)) console.log(`${k.padEnd(26)} T4-14 Corp turns ${S.turns}: iced empty remote ready ${Math.round(100 * S.iced / S.turns)}%, locked one ${Math.round(100 * S.locked / S.turns)}%; ice on remotes ${(S.remIce / S.turns).toFixed(1)}, on centrals ${(S.centralIce / S.turns).toFixed(1)}, rezzed ${Math.round(100 * S.rezzed / S.ice)}%; Corp credits ${(S.cc / S.turns).toFixed(1)}`);
