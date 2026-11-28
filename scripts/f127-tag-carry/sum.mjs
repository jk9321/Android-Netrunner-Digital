#!/usr/bin/env node
/**
 * F127 phase A sums (scripts/f127-tag-carry/trace.ts output; brief f127-tag-carry/brief.md rev 0).
 *   node scripts/f127-tag-carry/sum.mjs a1 <arm dir> [<base dir>] [--deals <arm deals.json>,<base deals.json>]
 *   node scripts/f127-tag-carry/sum.mjs a2 <dir> [--max N]     Runner turns kept tagged with a removal open
 *   node scripts/f127-tag-carry/sum.mjs a3 <dir> [--max N]     Corp turns with an unused tag (the alarm)
 *   node scripts/f127-tag-carry/sum.mjs a2c <dir>              A2 classes with the rig terms (trace.ts f3ee1ff on)
 * A dir holds the trace's stdout files (one JSON line a record), e.g. an ai-script run's out/ folder.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [mode, ...rest] = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : dflt;
};
const dirs = rest.filter((x, i) => !x.startsWith('--') && !rest[i - 1]?.startsWith('--'));

function records(dir) {
  const files = statSync(dir).isDirectory() ? readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => join(dir, f)) : [dir];
  const out = [];
  for (const f of files)
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* a cut line */
      }
    }
  return out;
}
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const se = xs => {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : String(x));
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));

/** Per game: the A1 counts. */
function a1Games(recs) {
  const games = new Map();
  for (const r of recs) if (r.kind === 'game') games.set(r.seed, { game: r, t: 0, a: 0, aNoHq: 0, b: 0, c: 0, cHq: 0, cNoHqCost: 0, cPayable: 0, tagged: 0, aUsed: 0, tTrash: 0 });
  for (const r of recs) {
    if (r.kind !== 'corpTurn') continue;
    const g = games.get(r.seed);
    if (!g) continue;
    if (r.tagsStart > 0) g.t++;
    if (r.tagsStart > 0 && r.tagsEnd > 0) g.tagged++;
    if (r.payableNoHq) g.aNoHq++;
    if (r.payable) {
      g.a++;
      if (r.used) g.b++;
      if (r.trashes > 0) g.tTrash++;
    }
    if (r.alarm) {
      g.c++;
      if (r.hqCostAny) g.cHq++;
      else g.cNoHqCost++;
      if (r.payable) g.cPayable++;
    }
  }
  return games;
}

function a1() {
  const [armDir, baseDir] = dirs;
  const arm = a1Games(records(armDir));
  const base = baseDir ? a1Games(records(baseDir)) : null;
  const deals = (flag('--deals', '') || '').split(',').filter(Boolean).map(f => new Map(JSON.parse(readFileSync(f, 'utf8')).map(d => [d.seed, d])));
  const check = (games, d, name) => {
    if (!d) return;
    let same = 0;
    const off = [];
    for (const [seed, g] of games) {
      const x = d.get(seed);
      if (x && x.winner === g.game.winner && JSON.stringify(x.cr) === JSON.stringify(g.game.cr) && JSON.stringify(x.sc) === JSON.stringify(g.game.sc)) same++;
      else off.push(seed);
    }
    console.log(`${name}: ${same} of ${games.size} games replay the batch's deals.json exactly (winner, cr, sc)${off.length ? `; differ: ${off.slice(0, 20).join(', ')}` : ''}; batch has ${d.size}`);
  };
  check(arm, deals[0], 'arm');
  if (base) check(base, deals[1], 'base');
  const keys = [
    ['t', 'Corp turns starting with the Runner tagged'],
    ['tagged', '... tagged at the start and the end'],
    ['aNoHq', '(a0) tagged, a resource, 2 credits and a click (the alarm\'s test)'],
    ['a', '(a) as (a0) and HQ holds the HQ-card cost of some resource'],
    ['b', '(b) of (a): a tag used (rig, grip or tags down)'],
    ['tTrash', '... of (a): a TRASH_RESOURCE played'],
    ['c', '(c) the alarm "tag not used"'],
    ['cHq', '... (c) with an HQ-card cost on a resource (Seb, Manuel)'],
    ['cNoHqCost', '... (c) with no HQ-card cost'],
    ['cPayable', '... (c) payable in full incl. HQ cards'],
  ];
  const per100 = (games, k) => (100 * mean([...games.values()].map(g => g[k])));
  console.log(`\nA1 per 100 games (arm ${arm.size} games${base ? `, base ${base.size}` : ''}; paired by deal, SE by game)`);
  for (const [k, label] of keys) {
    let line = `  ${label}: ${f1(per100(arm, k))}`;
    if (base) {
      const d = [...arm.keys()].filter(s => base.has(s)).map(s => 100 * (arm.get(s)[k] - base.get(s)[k]));
      line += ` / ${f1(per100(base, k))}, ${mean(d) >= 0 ? '+' : ''}${f1(mean(d))} ± ${f1(se(d))}`;
    }
    console.log(line);
  }
  const rate = (games, num, den) => {
    const n = [...games.values()].reduce((s, g) => s + g[num], 0);
    const m = [...games.values()].reduce((s, g) => s + g[den], 0);
    return { r: m ? n / m : NaN, n, m };
  };
  for (const [name, g] of [['arm', arm], ['base', base]]) {
    if (!g) continue;
    const u = rate(g, 'b', 'a');
    const al = rate(g, 'c', 'aNoHq');
    console.log(`  ${name}: tag used per payable turn ${f2(u.r)} (${u.n}/${u.m}); alarm per alarm-test turn ${f2(al.r)} (${al.n}/${al.m})`);
  }
  if (base) {
    // The alarm's change split: exposure (the alarm-test turns) at the base's rate, and the rate at the arm's exposure
    const ea = rate(arm, 'c', 'aNoHq');
    const eb = rate(base, 'c', 'aNoHq');
    const n = arm.size;
    const expo = (100 * (ea.m - eb.m) * eb.r) / n;
    const rt = (100 * ea.m * (ea.r - eb.r)) / n;
    console.log(`  alarm change split (per 100 games): exposure ${f1(expo)} + rate ${f1(rt)} = ${f1(expo + rt)}`);
  }
}

/** A2: one line per kept Runner turn (the last decision with a removal open), and the classes. */
function a2() {
  const recs = records(dirs[0]).filter(r => r.kind === 'runnerKept');
  const max = Number(flag('--max', 30));
  const cls = {};
  const inc = k => (cls[k] = (cls[k] ?? 0) + 1);
  const rows = [];
  for (const r of recs) {
    const asks = (r.asks ?? []).filter(a => a.removeScore !== null && a.removeScore !== undefined);
    const a = asks[asks.length - 1];
    if (!a) continue;
    const c = a.clock ?? {};
    const sR = r.split?.runner ?? {};
    const moved = Math.abs((sR.corpBoard ?? 0) - (sR.runnerBoard ?? 0));
    const inputs = ['credits', 'hq', 'rig', 'skip'].filter(k => Math.abs((sR[k] ?? 0) - (sR.runnerBoard ?? 0)) > 0.5);
    // Removal by the ranking's flat against what evaluate gives a removal (the score every other move gets)
    const removeEval = c.evalRemove;
    const plannerSaw = !!a.planner?.removeIn;
    let k;
    if (!a.reproduced) k = 'not reproduced';
    else if (a.chosen === 'REMOVE_TAG') k = 'removed later? (chose REMOVE_TAG)';
    else if (plannerSaw && a.planner.removeValue < a.planner.chosenValue) k = moved > 0.5 ? `planner priced removal lower; clock moved by ${inputs.join('+') || 'mix'} (H1?)` : 'planner priced removal lower; clock steady (clock right)';
    else if (!plannerSaw && removeEval > a.chosenScore) k = 'flat removal under its evaluate price (H2)';
    else if (!plannerSaw) k = moved > 0.5 ? `ranking: removal under chosen by evaluate too; clock moved (${inputs.join('+') || 'mix'})` : 'ranking: removal under chosen by evaluate too (clock right)';
    else k = 'planner picked chosen over removal (other)';
    inc(k);
    rows.push({ r, a, c, sR, moved, k });
  }
  console.log(`A2: ${rows.length} Runner turns ended tagged with a removal open (last such decision read)`);
  for (const [k, n] of Object.entries(cls).sort((x, y) => y[1] - x[1])) console.log(`  ${n}  ${k}`);
  const ft = xs => `${f2(mean(xs))} (n ${xs.length})`;
  console.log(`  mean REMOVE_TAG flat ${ft(rows.map(x => x.a.removeScore))}; its evaluate price ${ft(rows.map(x => x.c.evalRemove).filter(Number.isFinite))}; chosen score ${ft(rows.map(x => x.a.chosenScore).filter(Number.isFinite))}`);
  console.log(`  clock: worth now ${ft(rows.map(x => x.c.now).filter(Number.isFinite))}, after the chosen move ${ft(rows.map(x => x.c.afterChosen).filter(Number.isFinite))}; next Corp board worth (runner view) ${ft(rows.map(x => x.r.next?.worth_runner).filter(Number.isFinite))}, (corp view) ${ft(rows.map(x => x.r.next?.worth_corp).filter(Number.isFinite))}`);
  console.log(`  planner ran ${rows.filter(x => x.a.planner).length}, with removal in its candidates ${rows.filter(x => x.a.planner?.removeIn).length}; removal ranked first ${rows.filter(x => x.a.removeRank === 0).length}`);
  // A4: perTurn moves by input, both views
  for (const v of ['runner', 'corp']) {
    const tally = { any: 0, credits: 0, hq: 0, rig: 0, skip: 0 };
    for (const x of rows) {
      const s = x.r.split?.[v];
      if (!s) continue;
      if (Math.abs(s.corpBoard - s.runnerBoard) > 0.5) tally.any++;
      for (const k of ['credits', 'hq', 'rig', 'skip']) if (Math.abs(s[k] - s.runnerBoard) > 0.5) tally[k]++;
    }
    console.log(`  A4 (${v} view): perTurn moved > 0.5 from the Runner-turn board to the next Corp-turn board on ${tally.any} of ${rows.length}; one input alone moves it by > 0.5: Corp credits ${tally.credits}, HQ ${tally.hq}, rig ${tally.rig}, skip ${tally.skip}`);
  }
  console.log('\nSample (deal T: board | chosen (score) vs REMOVE_TAG flat / evaluate | planner | clock now -> after chosen; next board per runner/corp view | class):');
  for (const x of rows.slice(0, max)) {
    const p = x.a.planner ? `planner ${x.a.planner.best} (chosen ${x.a.planner.chosenValue}, remove ${x.a.planner.removeIn ? x.a.planner.removeValue : 'not in'})` : 'no planner';
    console.log(`  ${x.r.seed} T${x.r.T}: ${x.a.board.runner} | corp ${x.a.board.corp} | ${x.a.chosen} (${x.a.chosenScore}) vs REMOVE ${x.a.removeScore} / ${x.c.evalRemove} | ${p} | clock ${x.c.now} -> ${x.c.afterChosen}${x.c.stuckAfterChosen ? ' stuck' : ''}; per ${x.sR.runnerBoard} -> ${x.sR.corpBoard} (corp view ${x.r.split?.corp?.runnerBoard} -> ${x.r.split?.corp?.corpBoard}); next worth ${x.r.next?.worth_runner}/${x.r.next?.worth_corp} | ${x.k}`);
  }
}

/** A3: the alarm's Corp turns, each idle click read top down. */
function a3() {
  const recs = records(dirs[0]).filter(r => r.kind === 'corpAsk' && r.alarm);
  const max = Number(flag('--max', 30));
  const cls = {};
  const inc = k => (cls[k] = (cls[k] ?? 0) + 1);
  const rows = [];
  for (const r of recs) {
    for (const a of r.asks) {
      if (!/^(GAIN_CREDIT|DRAW_CARD)/.test(a.played)) continue;
      const best = [...a.trashes].sort((x, y) => x.orderAt - y.orderAt)[0];
      let k;
      if (!a.reproduced) k = 'not reproduced';
      else if (!best) k = 'no trash legal';
      else if (a.q.scoreNow !== 'none' && a.q.scoreNow === a.chosen) k = 'Q3 score now took the click';
      else if (a.q.money !== 'none' && a.q.money === a.chosen) k = 'Q6 money took the click';
      else if (a.q.lineStep !== 'none' && a.q.lineStep === a.chosen) k = 'Q5 line step took the click';
      else if (best.orderBehind) k = `order: trash behind (${best.behindKeep ? 'keep' : ''}${best.behindKeep && best.behindCredit ? '+' : ''}${best.behindCredit ? 'credit test' : ''})`;
      else if (a.planner && !best.inPlanner) k = 'planner: trash not in its intake';
      else if (a.planner) k = 'planner: trash in, lost on value';
      else k = 'order: trash on line 1 but not first, no planner';
      inc(k);
      rows.push({ r, a, best, k });
    }
  }
  console.log(`A3: ${recs.length} alarm turns; ${rows.length} idle clicks (GAIN_CREDIT/DRAW_CARD) read`);
  for (const [k, n] of Object.entries(cls).sort((x, y) => y[1] - x[1])) console.log(`  ${n}  ${k}`);
  const ok = rows.filter(x => x.best);
  const ft = xs => `${f2(mean(xs))} (n ${xs.length})`;
  console.log(`  best-placed trash: play value (v + HQ part) ${ft(ok.map(x => x.best.play).filter(Number.isFinite))}, v ${ft(ok.map(x => x.best.v).filter(Number.isFinite))}, HQ part ${ft(ok.map(x => x.best.hqPart))}, a credit click ${ft(ok.map(x => x.best.creditValue))}; play above the credit click ${ok.filter(x => x.best.play > x.best.creditValue).length}; behind by keep ${ok.filter(x => x.best.behindKeep).length}, by credit test ${ok.filter(x => x.best.behindCredit).length}; HQ-card cost > 0 ${ok.filter(x => x.best.hqCost > 0).length}; Corp-view clock before ${ft(ok.map(x => x.best.clockBefore).filter(Number.isFinite))}`);
  console.log('\nSample (deal T: board | played | best trash: resource, play = v + HQ part vs credit click, keep/credits after, order at/line/behind, planner | class):');
  for (const x of rows.slice(0, max)) {
    const b = x.best;
    const t = b ? `${b.resource} play ${b.play} = ${b.v} + ${b.hqPart} vs credit ${b.creditValue}; keep ${b.keep} credits after ${b.creditsAfter}; order ${b.orderAt}/${b.orderLine}/${b.orderBehind ? 'behind' : 'open'}; planner ${b.inPlanner === null ? 'off' : b.inPlanner ? b.plannerValue : 'not in'}; clock ${b.clockBefore}->${b.clockAfter}` : 'none';
    console.log(`  ${x.r.seed} T${x.r.T}: ${x.a.board.runner} | corp ${x.a.board.corp} | ${x.a.played} | ${t} | ${x.k}`);
  }
}

/**
 * A2 classes with the rig terms (trace.ts from f3ee1ff on): at the last decision with a removal open, read on the
 * ranking's evaluate, in order: removal not below the chosen move; R, the tag-reading cards' terms carry the keep (with
 * those cards' term changes held, removal beats the chosen move); C, removal wins only at the clock's own clearing price
 * (CLICK + 2 = 3.25) against the board's price of the click and 2 credits; H1, the clock's perTurn moved by > 0.5 from
 * this board to the next Corp-turn board by an as-it-stands input (Corp credits, HQ, rig; skip is the Corp-turn model);
 * else the keep is right by the board.
 */
const READERS = ['Solidarity Badge', 'Eru Ayase-Pessoa', 'Hannah "Wheels" Pilintra', 'Amanuensis', 'Arruaceiras Crew', 'Friend of a Friend', 'Manuel Lattes de Moura', 'Valentina Ferreira Carvalho', 'Borrowed Goods', 'Esca', 'Mindscaping', 'Starlit Knight', 'B-1001'];
function a2c() {
  const recs = records(dirs[0]).filter(r => r.kind === 'runnerKept');
  const cls = {};
  const inc = k => (cls[k] = (cls[k] ?? 0) + 1);
  const per = {};
  const cost = [];
  for (const r of recs) {
    const asks = (r.asks ?? []).filter(a => a.removeScore !== null && a.removeScore !== undefined);
    const a = asks[asks.length - 1];
    if (!a) continue;
    const c = a.clock ?? {};
    const b = a.board.runner;
    if (a.chosen === 'REMOVE_TAG') {
      inc('chose REMOVE_TAG at the last open decision (a tag taken after it kept)');
      continue;
    }
    if (!a.reproduced) {
      inc('ask not reproduced');
      continue;
    }
    const nums = [c.evalChosen, c.evalRemove, c.afterRemove, c.now];
    if (!nums.every(Number.isFinite) || !c.termsChosen) {
      inc('no evaluate read');
      continue;
    }
    const held = (terms, skipUsed) => Object.entries(terms).filter(([k]) => READERS.includes(k) && b.includes(k) && !(skipUsed && a.chosen.includes(k))).reduce((s, [, v]) => s + v, 0);
    for (const [k, v] of Object.entries(c.termsChosen)) if (READERS.includes(k) && b.includes(k)) ((per[k] ??= { n: 0, chosen: 0, removal: 0 }).n++, (per[k].chosen += v));
    for (const [k, v] of Object.entries(c.termsRemove ?? {})) if (READERS.includes(k) && b.includes(k)) (per[k] ??= { n: 0, chosen: 0, removal: 0 }).removal += v;
    const ec0 = c.evalChosen - held(c.termsChosen, true);
    const er0 = c.evalRemove - held(c.termsRemove ?? {}, false);
    const gain = c.now - c.afterRemove;
    cost.push(gain - er0);
    const s = r.split?.runner ?? {};
    const inputs = ['credits', 'hq', 'rig'].filter(k => Math.abs(s[k] - s.runnerBoard) > 0.5);
    if (c.evalRemove >= c.evalChosen) inc('removal not below the chosen move by evaluate (the planner or the order picked otherwise)');
    else if (er0 > ec0) inc('R: the tag-reading cards\' terms carry the keep');
    else if (gain - 3.25 > ec0) inc('C: removal wins only at the clock\'s clearing price 3.25');
    else if (inputs.length) inc(`H1: the clock moved by an as-it-stands input (${inputs.join('+')})`);
    else inc('keep right by the board');
  }
  console.log(`A2 classes: ${Object.values(cls).reduce((x, y) => x + y, 0)} kept turns`);
  for (const [k, n] of Object.entries(cls).sort((x, y) => y[1] - x[1])) console.log(`  ${n}  ${k}`);
  console.log(`  the board's price of a removal's click and 2 credits (clock gain less the removal's evaluate, reader terms held): mean ${f2(mean(cost))} (n ${cost.length})`);
  console.log('  reader cards: boards, their terms moved by the chosen move (sum), by a removal (sum)');
  for (const [k, v] of Object.entries(per).sort((x, y) => y[1].chosen - y[1].removal - (x[1].chosen - x[1].removal))) console.log(`    ${k}: ${v.n}, ${f1(v.chosen)}, ${f1(v.removal)}`);
}

if (mode === 'a1') a1();
else if (mode === 'a2') a2();
else if (mode === 'a3') a3();
else if (mode === 'a2c') a2c();
else console.log('usage: sum.mjs a1|a2|a3 <dir> ...');
