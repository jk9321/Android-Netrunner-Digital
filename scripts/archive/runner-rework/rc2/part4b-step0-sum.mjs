#!/usr/bin/env node
// R-C2 Part 4b step 0: sums the shard outputs of scripts/runner-rework/rc2/part4b-step0.ts (brief
// netrunner-ai/runner-rework/briefs/rc2-part4b-dominated.md rev 0, report items 1-4). A game is the unit of the SEs.
//   node scripts/archive/runner-rework/rc2/part4b-step0-sum.mjs <dir of shard outputs> [more dirs]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(json|txt|out|jsonl|log)$/.test(f)) files.push(p);
  }
};
for (const d of process.argv.slice(2)) walk(d);
const L = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      L.push(JSON.parse(line));
    } catch {
      /* a cut line */
    }
  }
const P = (...a) => console.log(...a);
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : '- (0/0)');
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const se = xs => {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const ms = xs => `${f2(mean(xs))} ± ${f2(se(xs))}`;

const boards = L.filter(x => x.kind === 'b');
const deals = L.filter(x => x.kind === 'deal');
const errs = L.filter(x => x.kind === 'err' || x.kind === 'error');
const starts = L.filter(x => x.kind === 'start');
const done = L.filter(x => x.kind === 'done');
P(`shards started ${starts.length}, done ${done.length}; deals ${deals.length}; boards ${boards.length}; errors ${errs.length}`);
for (const e of errs.slice(0, 5)) P('  err', e.where ?? '', e.src, e.T ?? '', String(e.error).split('\n')[0]);

const GROUPS = [
  ['self-play (batch + NRDB g1)', b => b.who === 'play'],
  ['  batch g1', b => b.who === 'play' && b.pool === 'batch'],
  ['  NRDB g1', b => b.who === 'play' && b.pool === 'nrdb'],
  ["people's boards (all)", b => b.who === 'people'],
  ['  R0 set', b => b.pool === 'people-r0'],
  ['  new players', b => b.pool === 'people-new'],
  ['  hard', b => b.pool === 'peopleHC'],
  ['ours on a person (Corp is a person)', b => b.who === 'aiOnHuman'],
];
const flips = b => (b.seeds ? b.seeds.slice(1).filter(x => x !== b.seeds[0]).length / (b.seeds.length - 1) : null);

P('\n## 1-2. Fires, dominated boards, picks changed a game (per game ± SE)');
P('group | games | boards | fires/game | boards with a dominated row | ... in first five open | domOff changed/game | null changed/game | seed-flip changed/game | changed on fire boards | changed on no-fire boards');
for (const [name, f] of GROUPS) {
  const bs = boards.filter(f);
  if (!bs.length) continue;
  const games = new Map();
  for (const b of bs) {
    if (!games.has(b.src)) games.set(b.src, []);
    games.get(b.src).push(b);
  }
  const per = fn => [...games.values()].map(g => g.reduce((n, b) => n + fn(b), 0));
  const seeded = bs.filter(b => b.seeds);
  const seedPer = per(b => flips(b) ?? 0);
  const fire = bs.filter(b => b.fires > 0);
  const nofire = bs.filter(b => !(b.fires > 0));
  P(
    `${name} | ${games.size} | ${bs.length} | ${ms(per(b => b.fires))} | ${pct(bs.filter(b => b.dom.length).length, bs.length)} | ${pct(bs.filter(b => b.dom5).length, bs.length)} | ${ms(per(b => +(b.off !== b.base)))} | ${ms(per(b => +(b.nul !== b.base)))} | ${seeded.length === bs.filter(b => b.planned).length ? ms(seedPer) : `${ms(seedPer)} (seeded ${seeded.length}/${bs.filter(b => b.planned).length})`} | ${pct(fire.filter(b => b.off !== b.base).length, fire.length)} | ${pct(nofire.filter(b => b.off !== b.base).length, nofire.length)}`,
  );
}
P('\nOn boards where the read fires (base fires > 0): the domOff change rate against the seed-flip rate on the same boards');
for (const [name, f] of GROUPS) {
  const bs = boards.filter(f).filter(b => b.fires > 0);
  if (!bs.length) continue;
  const sd = bs.filter(b => b.seeds);
  P(`${name}: fire boards ${bs.length}; domOff changed ${pct(bs.filter(b => b.off !== b.base).length, bs.length)}; seed flip (mean over 7 salts) ${sd.length ? ((100 * mean(sd.map(flips))).toFixed(1) + '%') : '-'} on ${sd.length}; null changed ${bs.filter(b => b.nul !== b.base).length}`);
}

P('\n## Changed picks by kind (base -> domOff), and the credit click as the domOff pick');
for (const [name, f] of [GROUPS[0], GROUPS[3], GROUPS[7]]) {
  const ch = boards.filter(f).filter(b => b.off !== b.base);
  if (!ch.length) continue;
  const t = {};
  for (const b of ch) {
    const k = `${b.kinds.base} -> ${b.kinds.off}`;
    t[k] = (t[k] ?? 0) + 1;
  }
  P(`${name}: ${ch.length} changed; ${Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  P(`  domOff picks the credit click on ${ch.filter(b => b.off.startsWith('GAIN_CREDIT')).length}; picks the dominating ability on ${ch.filter(b => b.abil.some(a => b.off === `USE_ABILITY:${a.code}:::0`)).length}; base picked the ability on ${ch.filter(b => b.abil.some(a => b.base === `USE_ABILITY:${a.code}:::0`)).length}`);
  const allOff = boards.filter(f).filter(b => b.fires > 0);
  P(`  on all fire boards: domOff picks the credit click ${pct(allOff.filter(b => b.off.startsWith('GAIN_CREDIT')).length, allOff.length)}, base ${pct(allOff.filter(b => b.base.startsWith('GAIN_CREDIT')).length, allOff.length)}`);
}

P('\n## Money cards that dominate (fire boards, self-play + people)');
{
  const t = {};
  for (const b of boards.filter(b => b.fires > 0)) for (const a of b.abil) t[a.card] = (t[a.card] ?? 0) + 1;
  P(Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'none');
}

P("\n## 3. People's boards where the pick changes: the person's move against base and domOff");
for (const [name, f] of [GROUPS[3], GROUPS[4], GROUPS[5], GROUPS[6]]) {
  const ch = boards.filter(f).filter(b => b.off !== b.base && b.person);
  if (!ch.length) {
    P(`${name}: 0 changed`);
    continue;
  }
  P(`${name}: ${ch.length} changed; key agrees base ${ch.filter(b => b.person.key === b.base).length}, domOff ${ch.filter(b => b.person.key === b.off).length}; kind agrees base ${ch.filter(b => b.person.kind === b.kinds.base).length}, domOff ${ch.filter(b => b.person.kind === b.kinds.off).length}`);
  for (const b of ch) P(`  ${b.src} T${b.T} cl${b.clicks} cr${b.credits}: person ${b.person.kind} (${b.person.key}); base ${b.kinds.base} (${b.base}); domOff ${b.kinds.off} (${b.off})`);
}
{
  const fb = boards.filter(b => b.who === 'people' && b.fires > 0 && b.person);
  P(`people's fire boards: ${fb.length}; person took the credit click on ${fb.filter(b => b.person.kind === 'credit').length}, the ability on ${fb.filter(b => b.abil.some(a => b.person.key === `USE_ABILITY:${a.code}:::0`)).length}`);
}

P('\n## 4. Changed boards named (people first, then self-play): money card, the credit click row, the ability row (rank in the open rows, 0 = first)');
{
  const ch = boards.filter(b => b.off !== b.base && b.fires > 0);
  const order = [...ch.filter(b => b.who === 'people'), ...ch.filter(b => b.who === 'aiOnHuman'), ...ch.filter(b => b.who === 'play')];
  for (const b of order.slice(0, 12))
    P(`  ${b.src} T${b.T} (cl${b.clicks} cr${b.credits}, ${b.who}): ${b.abil.map(a => `${a.card} [${a.tokens}c] row ${a.at} (${a.score})`).join('; ')}; credit click row ${b.dom.map(d => `${d.at} (${d.score})`).join(',')}; top ${b.top}; base ${b.base} -> domOff ${b.off}${b.person ? `; person ${b.person.key}` : ''}`);
}

P('\n## Time (ms a pick, mean; boards where the read fires / all)');
for (const [name, f] of [GROUPS[0], GROUPS[3]]) {
  const bs = boards.filter(f);
  const fb = bs.filter(b => b.fires > 0);
  if (!bs.length) continue;
  P(`${name}: all base ${f2(mean(bs.map(b => b.ms.base)))} / domOff ${f2(mean(bs.map(b => b.ms.off)))}; fire boards base ${f2(mean(fb.map(b => b.ms.base)))} / domOff ${f2(mean(fb.map(b => b.ms.off)))}`);
}
const offFires = boards.filter(b => b.offFires > 0).length;
P(`\nchecks: domOff boards with a fire ${offFires} (expect 0); null != base ${boards.filter(b => b.nul !== b.base).length}`);

P('\n## The ranking against the read: fire boards where the ranking itself puts the credit click above the ability');
{
  const above = b => b.dom.length && b.abil.length && b.dom[0].at < Math.min(...b.abil.map(a => a.at));
  for (const [name, f] of [GROUPS[0], GROUPS[3], GROUPS[7]]) {
    const bs = boards.filter(f).filter(b => b.fires > 0);
    if (!bs.length) continue;
    const ch = bs.filter(b => b.off !== b.base);
    const toC = ch.filter(b => b.off.startsWith('GAIN_CREDIT'));
    P(`${name}: games with a fire ${new Set(bs.map(b => b.src)).size} of ${new Set(boards.filter(f).map(b => b.src)).size}; credit above ability ${pct(bs.filter(above).length, bs.length)}; changed boards with credit above ${ch.filter(above).length}/${ch.length}; domOff -> credit with credit above ${toC.filter(above).length}/${toC.length}`);
    const pc = bs.filter(b => b.person?.kind === 'credit');
    if (pc.length) P(`  person took the credit click with the ability open: ${pc.map(b => `${b.src} T${b.T} cl${b.clicks} cr${b.credits} (ability ${b.abil.map(a => `${a.tokens}c row ${a.at}`).join(',')}, credit row ${b.dom[0].at})`).join(' | ')}`);
  }
  P('Self-play changed boards (to the credit click first), with the seed flips (of 7) on each:');
  const ch = boards.filter(b => b.who === 'play' && b.fires > 0 && b.off !== b.base);
  for (const b of [...ch.filter(b => b.off.startsWith('GAIN_CREDIT')).slice(0, 4), ...ch.filter(b => !b.off.startsWith('GAIN_CREDIT')).slice(0, 3)])
    P(`  ${b.src} T${b.T} cl${b.clicks} cr${b.credits}: ${b.abil.map(a => `${a.card} [${a.tokens}c] row ${a.at} (${a.score})`).join('; ')}; credit row ${b.dom.map(d => `${d.at} (${d.score})`).join(',')}; top ${b.top}; base ${b.base} -> domOff ${b.off}; seed flips ${b.seeds ? b.seeds.filter(x => x !== b.seeds[0]).length : '-'}/7`);
}
