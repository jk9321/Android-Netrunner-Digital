// Sums scripts/support-gate/count.ts output, base vs arm on the same deals: the per-card table of the support-card builds.
//   node scripts/support-gate/count-sum.mjs base=<dir|file>[,<dir|file>] arm=<dir|file>[,...] [MIN=<legal decisions>]
// Lines that are not JSON records are skipped, so raw ai-script stdout (out/*.txt) works as well as OUT_DIR files.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const min = Number(args.MIN ?? 3);
const files = spec => (spec ?? '').split(',').filter(Boolean).flatMap(p => (statSync(p).isDirectory() ? readdirSync(p, { recursive: true }).map(f => join(p, String(f))).filter(f => /\.(json|txt)$/.test(f)) : [p]));
const load = spec => {
  const recs = new Map();
  for (const f of files(spec)) for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{"corp"')) continue;
    const r = JSON.parse(line);
    recs.set(`${r.corp}|${r.runner}|${r.seed}`, r);
  }
  return recs;
};
const base = load(args.base), arm = load(args.arm);
const keys = [...base.keys()].filter(k => arm.has(k));
// The roadmap's "which decks depend on it" table (https://claude.ai/artifact/X6YZjsW3VnmyQX9wCsyNxK)
const DEPENDS = ['std-high-speed-rail-3', 'std-butts-in-seats', 'std-a-kingly-gift', 'std-a-perfect-flag', 'core-gimbatul'];
const PARTLY = ['std-myoshued-leogards', 'core-pork-chops', 'core-agency'];
const dep = deck => (DEPENDS.includes(deck) ? 0 : PARTLY.includes(deck) ? 1 : 2);
const DEP = ['depends', 'partly', 'extras'];
// The pipeline step that took a decision where the card was legal (count.ts; corp/core.ts tookClick): memory = a click
// that followed an earlier click's plan with no search
const WHO = ['lookahead', 'memory', 'memory:rule', 'memory:rule+slot', 'memory:line', 'memory:line+slot', 'lineStep', 'linePick', 'heldLater', 'money', 'scoreNow', 'winNow', 'order'];
// 'memory' sums every plan-memory step (count.ts tags them memory:<from in the remembered line>[+slot: the order marked a support play there])
const byOf = (by, w) => (w === 'memory' ? Object.entries(by ?? {}).reduce((n, [k, v]) => n + (k.startsWith('memory') ? v : 0), 0) : (by?.[w] ?? 0));

const sumRows = (recs, cls) => {
  const out = {};
  for (const k of keys) {
    const r = recs.get(k);
    for (const [card, v] of Object.entries(r.rows ?? {})) {
      const o = (out[card] ??= { turns: 0, legal: 0, behind: 0, offered: 0, noSearch: 0, played: 0, playedBehind: 0, chanceTurns: 0, playedChance: 0, by: {}, dep: 2 });
      for (const f of Object.keys(v)) if (f !== 'by') o[f] = (o[f] ?? 0) + v[f];
      for (const [w, n] of Object.entries(v.by ?? {})) o.by[w] = (o.by[w] ?? 0) + n;
      o.dep = Math.min(o.dep, dep(r.corp));
    }
    if (cls) for (const [card, v] of Object.entries(r.boards ?? {})) {
      const o = (cls[card] ??= { installs: 0, iced: 0, newRemote: 0, agendaRoot: 0, rezzes: 0, uses: 0, fired: 0, trashed: 0, withAgenda: 0, upgrades: 0, ownTrash: 0, tollAgenda: 0, dep: 2 });
      for (const f of Object.keys(v)) o[f] += v[f];
      o.dep = Math.min(o.dep, dep(r.corp));
    }
  }
  return out;
};
const bb = {}, ab = {};
const B = sumRows(base, bb), A = sumRows(arm, ab);
const game = recs => {
  let ms = 0, steps = 0, wins = 0, look = 0, crashed = 0;
  const planner = {}, money = {};
  for (const k of keys) {
    const r = recs.get(k);
    for (const [f, n] of Object.entries(r.lines ?? {})) planner[`line.${f}`] = (planner[`line.${f}`] ?? 0) + n;
    for (const [f, n] of Object.entries(r.money ?? {})) money[f] = (money[f] ?? 0) + n;
    for (const [f, n] of Object.entries(r.planner ?? {})) planner[f] = (planner[f] ?? 0) + n;
    ms += r.corpMs; steps += r.corpSteps; look += r.lookaheads; wins += r.winner === 'corp' ? 1 : 0; crashed += r.crashed ? 1 : 0;
  }
  return { ms, steps, wins, look, crashed, planner, money };
};
const gb = game(base), ga = game(arm);
let flips = 0;
for (const k of keys) if (base.get(k).winner !== arm.get(k).winner) flips++;
console.log(`${keys.length} deals in both (base ${base.size}, arm ${arm.size}). Corp wins ${gb.wins} -> ${ga.wins}; winners changed ${flips}; crashed ${gb.crashed} / ${ga.crashed}.`);
console.log(`Corp time ${(gb.ms / 1000).toFixed(0)} s -> ${(ga.ms / 1000).toFixed(0)} s (x${(ga.ms / gb.ms).toFixed(2)}); ms per Corp step ${(gb.ms / gb.steps).toFixed(0)} -> ${(ga.ms / ga.steps).toFixed(0)}; look-ahead decisions ${gb.look} -> ${ga.look}.`);
if (gb.money.corpTurns || ga.money.corpTurns) {
  const m = (g, f) => g.money[f] ?? 0;
  const per = (g, f, d) => (m(g, d) ? (m(g, f) / m(g, d)).toFixed(3) : '-');
  console.log(`Money (count.ts money): main decisions holding an econ op it cannot cast ${m(gb, 'heldUncastable')}/${m(gb, 'mainDecisions')} -> ${m(ga, 'heldUncastable')}/${m(ga, 'mainDecisions')} (${(m(gb, 'heldUncastable') / keys.length).toFixed(2)} -> ${(m(ga, 'heldUncastable') / keys.length).toFixed(2)} a game); Corp turns started below 5 credits ${m(gb, 'brokeTurns')}/${m(gb, 'corpTurns')} -> ${m(ga, 'brokeTurns')}/${m(ga, 'corpTurns')}, of them after a broke turn ${m(gb, 'stayedBroke')} -> ${m(ga, 'stayedBroke')}; spend-then-stuck turns ${m(gb, 'spendThenStuck')} -> ${m(ga, 'spendThenStuck')} (${per(gb, 'spendThenStuck', 'corpTurns')} -> ${per(ga, 'spendThenStuck', 'corpTurns')} a turn).`);
}
const pl = (g, f) => g.planner[f] ?? 0;
console.log(`Planner decisions ${pl(gb, 'decisions')} -> ${pl(ga, 'decisions')}; support slot filled ${pl(gb, 'supportSlot')} -> ${pl(ga, 'supportSlot')}, won ${pl(gb, 'supportSlotWins')} -> ${pl(ga, 'supportSlotWins')}, valued above the pick but not pickable ${pl(gb, 'supportOutOfPick')} -> ${pl(ga, 'supportOutOfPick')}; re-decided on a newly legal support play (RD1) ${pl(gb, 'supportEnabled')} -> ${pl(ga, 'supportEnabled')} (support taken ${pl(gb, 'supportEnabledTaken')} -> ${pl(ga, 'supportEnabledTaken')}); capped ${pl(gb, 'capped')} -> ${pl(ga, 'capped')}.`);
console.log(`Two-turn lines (Q5): begun ${pl(gb, 'line.begun')} -> ${pl(ga, 'line.begun')}, with a placer ${pl(gb, 'line.placerBegun')} -> ${pl(ga, 'line.placerBegun')}, placer played ${pl(gb, 'line.placerPlayed')} -> ${pl(ga, 'line.placerPlayed')}; finished ${pl(gb, 'line.finished')} -> ${pl(ga, 'line.finished')}, dropped ${pl(gb, 'line.dropped')} -> ${pl(ga, 'line.dropped')}.`);
console.log('');
console.log('Operations (play); abilities (use: assets and upgrades; use-ice; use-agenda: scored agendas); advances (advance: assets; advance-ice). Per cell: base -> arm.');
console.log('legal = Corp main decisions it was legal at; behind = of those, the order filed it behind the credit click; offered = a first move of the search; played = taken.');
const pct = (x, n) => (n ? `${Math.round((100 * x) / n)}%` : '-');
const cell = (b, a) => `${b ?? 0} -> ${a ?? 0}`.padEnd(13);
for (let d = 0; d < 3; d++) {
  const cards = [...new Set([...Object.keys(B), ...Object.keys(A)])].filter(c => Math.min(B[c]?.dep ?? 2, A[c]?.dep ?? 2) === d && Math.max(B[c]?.legal ?? 0, A[c]?.legal ?? 0) >= min);
  if (!cards.length) continue;
  cards.sort((x, y) => (B[y]?.legal ?? 0) - (B[x]?.legal ?? 0));
  console.log(`\n== ${DEP[d]} (card appears in a deck whose plan ${d === 0 ? 'runs through these cards' : d === 1 ? 'partly runs through them' : 'carries them as extras'})`);
  console.log(`${'card'.padEnd(38)}${'turns'.padEnd(13)}${'legal'.padEnd(13)}${'behind %'.padEnd(13)}${'offered %'.padEnd(13)}${'played'.padEnd(13)}played/turn`);
  for (const c of cards) {
    const b = B[c] ?? {}, a = A[c] ?? {};
    console.log(`${c.replace('|', ' ').slice(0, 37).padEnd(38)}${cell(b.turns, a.turns)}${cell(b.legal, a.legal)}${`${pct(b.behind, b.legal)} -> ${pct(a.behind, a.legal)}`.padEnd(13)}${`${pct(b.offered, b.legal)} -> ${pct(a.offered, a.legal)}`.padEnd(13)}${cell(b.played, a.played)}${pct(b.played, b.turns)} -> ${pct(a.played, a.turns)}`);
    // The conditional cards' chances (count.ts CHANCE): turns with the chance, and plays taken at one
    if (b.chanceTurns || a.chanceTurns) console.log(`${''.padEnd(6)}chance turns ${b.chanceTurns ?? 0} -> ${a.chanceTurns ?? 0}, played on a chance ${b.playedChance ?? 0} -> ${a.playedChance ?? 0}`);
    if (args.BY) console.log(`${''.padEnd(6)}who took the click: ${WHO.map(w => `${w} ${byOf(b.by, w)}->${byOf(a.by, w)}`).join(', ')}`);
  }
}
// Who took the click, over every support-legal decision in the table (BY=1 prints it per card)
const whoAll = rows => WHO.map(w => Object.values(rows).reduce((n, r) => n + byOf(r.by, w), 0));
const wb = whoAll(B), wa = whoAll(A);
console.log(`\nWho took the click where a support play was legal (all cards): ${WHO.map((w, i) => `${w} ${wb[i]}->${wa[i]}`).join(', ')}`);
console.log('\nAssets and upgrades on the board. Per cell: base -> arm. iced = installed into a server with ice; new = into a new remote; agenda = into a root holding an agenda;');
console.log('uses = abilities and answers to its prompts; fired = log lines naming it while rezzed (triggers); trashed = gone during a Runner turn or run; withAgenda = upgrades whose server held an agenda while installed;\nownTrash = trashed by the Corp own install over it (8.5.6a); tollAgenda = agendas installed into its iceless remote (upgrades).');
const cardsB = [...new Set([...Object.keys(bb), ...Object.keys(ab)])].filter(c => Math.max(bb[c]?.installs ?? 0, ab[c]?.installs ?? 0, bb[c]?.ownTrash ?? 0, ab[c]?.ownTrash ?? 0) >= 2);
cardsB.sort((x, y) => (bb[x]?.dep ?? 2) - (bb[y]?.dep ?? 2) || (bb[y]?.installs ?? 0) - (bb[x]?.installs ?? 0));
const F = ['installs', 'iced', 'newRemote', 'agendaRoot', 'rezzes', 'uses', 'fired', 'trashed', 'withAgenda', 'ownTrash', 'tollAgenda'];
console.log(`${'card'.padEnd(30)}${'deck'.padEnd(9)}${F.map(f => f.padEnd(12)).join('')}`);
for (const c of cardsB) {
  const b = bb[c] ?? {}, a = ab[c] ?? {};
  console.log(`${c.slice(0, 29).padEnd(30)}${DEP[Math.min(b.dep ?? 2, a.dep ?? 2)].padEnd(9)}${F.map(f => `${b[f] ?? 0}->${a[f] ?? 0}`.padEnd(12)).join('')}`);
}
// Placers in the real game (count.ts placers): plays, by whom, on an agenda, that agenda scored by the Corp's next turn
const placerSum = recs => {
  const out = {};
  for (const k of keys) for (const [t, p] of Object.entries(recs.get(k).placers ?? {})) {
    const o = (out[t] ??= { played: 0, line: 0, onAgenda: 0, scoredNext: 0 });
    o.played += p.played; o.line += p.by?.lineStep ?? 0; o.onAgenda += p.onAgenda; o.scoredNext += p.scoredNext;
  }
  return out;
};
const pb = placerSum(base), pa = placerSum(arm);
const titlesP = [...new Set([...Object.keys(pb), ...Object.keys(pa)])].sort();
if (titlesP.length) {
  console.log('Placers in play (base -> arm): played, by a two-turn line (lineStep), counters on an agenda, that agenda scored by the next Corp turn');
  for (const t of titlesP) {
    const b = pb[t] ?? {}, a = pa[t] ?? {};
    const f = k => `${b[k] ?? 0} -> ${a[k] ?? 0}`;
    console.log(`  ${t.padEnd(34)} played ${f('played')}, line ${f('line')}, on agenda ${f('onAgenda')}, scored ${f('scoredNext')}`);
  }
}
