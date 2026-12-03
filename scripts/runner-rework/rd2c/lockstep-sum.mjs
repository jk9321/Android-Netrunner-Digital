// R-D 2c-1's lockstep (brief runner-rework/briefs/rd-2c-clicks-and-breaks.md rev 1, bar 1): sums scripts/runner-rework/rd2c/lockstep.ts.
//   node scripts/runner-rework/rd2c/lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick tagged by the tip's fires (Runner:
// iceClick, stealClick, paidRun, breachAccess, joined; Corp: corpBoard, corpReply; sameTurn; 'other' either side: bar 0),
// with the moved picks by card or action type, per game; the fire counts per side and tag over every asked decision; the
// boards of each class; the time and memo misses per decision, bare tip against parent, per side (the deal the unit for the
// SE), the slowest single decision per kind; the copy check, the tag patches' purity (bare vs tip, bar 0), errors, cuts and
// late deals; the first moved picks.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dir = args[0];
const jsonOut = args.includes("--json")
  ? args[args.indexOf("--json") + 1]
  : null;
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".txt")) files.push(p);
  }
};
walk(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, "utf8").split("\n"))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const deals = rows.filter((r) => r.kind === "deal");
const errors = rows.filter((r) => r.kind === "error" || r.kind === "fatal");
const cuts = rows.filter((r) => r.kind === "cut");
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : "-");
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : "-");

const sideOf = (k) => (k.startsWith("c") ? "corp" : "runner");
/** Ratio of sums with its SE (the deal the unit): `pairs` [parent, tip] per deal. */
function ratio(pairs) {
  const P = pairs.reduce((a, x) => a + x[0], 0);
  const Tt = pairs.reduce((a, x) => a + x[1], 0);
  const r = Tt / P;
  const n = pairs.length;
  const resid = pairs.map((x) => x[1] - r * x[0]);
  const se =
    n > 1
      ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P
      : NaN;
  return { ratio: r, se, deals: n };
}

function sum(ds) {
  const by = {};
  const moved = {};
  const classBoards = {};
  const fires = {};
  const about = {};
  const games = [];
  const time = { corp: [], runner: [] };
  const miss = { corp: [], runner: [] };
  const movedPer = [];
  let copy = 0;
  let impure = 0;
  for (const d of ds) {
    const t = { corp: [0, 0], runner: [0, 0] };
    const m = { corp: [0, 0], runner: [0, 0] };
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= {
        n: 0,
        parentMs: 0,
        bareMs: 0,
        parentMax: 0,
        bareMax: 0,
        parentMiss: 0,
        bareMiss: 0,
      });
      for (const f of ["n", "parentMs", "bareMs", "parentMiss", "bareMiss"])
        b[f] += v[f] ?? 0;
      b.parentMax = Math.max(b.parentMax, v.parentMax ?? 0);
      b.bareMax = Math.max(b.bareMax, v.bareMax ?? 0);
      const sd = sideOf(k);
      t[sd][0] += v.parentMs;
      t[sd][1] += v.bareMs;
      m[sd][0] += v.parentMiss;
      m[sd][1] += v.bareMiss;
    }
    for (const sd of ["corp", "runner"]) {
      if (t[sd][0] > 0) time[sd].push(t[sd]);
      if (m[sd][0] > 0) miss[sd].push(m[sd]);
    }
    for (const [k, n] of Object.entries(d.diffBy))
      moved[k] = (moved[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.classBoards ?? {}))
      classBoards[k] = (classBoards[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.fires ?? {}))
      fires[k] = (fires[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.otherBy ?? {}))
      about[k] = (about[k] ?? 0) + n;
    if (d.nDiff)
      games.push(`${d.pool}:${d.seed ?? d.file} ${JSON.stringify(d.diffBy)}`);
    copy += d.copyDiff ?? 0;
    impure += d.impure ?? 0;
    movedPer.push(d.nDiff);
  }
  const n = movedPer.length;
  const mean = movedPer.reduce((a, x) => a + x, 0) / Math.max(1, n);
  const mse =
    n > 1
      ? Math.sqrt(
          movedPer.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n,
        )
      : NaN;
  return {
    by,
    moved,
    about,
    games,
    classBoards,
    fires,
    copy,
    impure,
    perGame: { mean, se: mse },
    time: { corp: ratio(time.corp), runner: ratio(time.runner) },
    miss: { corp: ratio(miss.corp), runner: ratio(miss.runner) },
  };
}

const pools = [...new Set(deals.map((d) => d.pool))].sort();
const report = {
  deals: deals.length,
  errors: errors.length,
  cuts: cuts.length,
  late: deals.filter((d) => d.late).length,
  pools: {},
  all: null,
};
const pct = (t) => `${f2(100 * (t.ratio - 1))}% ± ${f2(100 * t.se)}`;
const lines = [];
for (const p of [...pools, "all"]) {
  const ds = p === "all" ? deals : deals.filter((d) => d.pool === p);
  const s = sum(ds);
  if (p === "all") report.all = s;
  else report.pools[p] = s;
  lines.push(
    `\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; boards by class ${JSON.stringify(s.classBoards)}; copy check ${s.copy}; impure ${s.impure}`,
  );
  lines.push(
    `fires (decisions where the tip fired, by side and tag): ${JSON.stringify(s.fires)}`,
  );
  lines.push(`moved by tag and card or action: ${JSON.stringify(s.about)}`);
  lines.push(
    `games with moved picks (${s.games.length}): ${s.games.slice(0, 40).join("; ")}`,
  );
  lines.push(
    `time bare tip/parent: Corp ${pct(s.time.corp)}, Runner ${pct(s.time.runner)}; memo misses: Corp ${pct(s.miss.corp)}, Runner ${pct(s.miss.runner)} (SE, the deal the unit)`,
  );
  lines.push(
    "| kind | decisions | parent ms/dec | tip ms/dec | time | parent misses/dec | tip misses/dec | misses | parent worst ms | tip worst ms |",
  );
  lines.push("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
  for (const [k, b] of Object.entries(s.by).sort())
    lines.push(
      `| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.bareMs / b.n)} | ${f2(100 * (b.bareMs / b.parentMs - 1))}% | ${f2(b.parentMiss / b.n)} | ${f2(b.bareMiss / b.n)} | ${f2(100 * (b.bareMiss / b.parentMiss - 1))}% | ${b.parentMax} | ${b.bareMax} |`,
    );
  lines.push(`moved by kind and board: ${JSON.stringify(s.moved)}`);
}
const moved = deals.flatMap((d) =>
  d.diffs.map((x) => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })),
);
console.log(
  `R-D 2c-1 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`,
);
console.log(lines.join("\n"));
console.log(
  `\n## Moved picks (bar: 'other' 0, either side): ${moved.length} kept`,
);
for (const x of moved.slice(0, 20)) console.log(JSON.stringify(x));
const imp = deals.flatMap((d) =>
  (d.impureAt ?? []).map((x) => ({
    pool: d.pool,
    seed: d.seed,
    file: d.file,
    ...x,
  })),
);
if (imp.length) {
  console.log(`\n## Impure (bare vs tip; bar 0): ${imp.length} kept`);
  for (const x of imp.slice(0, 10)) console.log(JSON.stringify(x));
}
if (errors.length) {
  console.log("\n## Errors");
  for (const e of errors.slice(0, 10))
    console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
