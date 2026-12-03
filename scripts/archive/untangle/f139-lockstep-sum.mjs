// F139 step 0 arm (b) lockstep, summed (scripts/archive/untangle/f139-lockstep.ts). Per pool: decisions and moved picks a game by
// side and kind (Runner first differences: expected 0), the moved Corp picks by class (parent > arm), time (arm against
// parent), the Corp main picks by class in each tree (the S5 named reads), and the census: old mainRemote against
// placement's scoringRemote (per game, split by why), how often the tie order decides, the owner's root kind, the stakes
// the arm moves, and what is left of the count's cliff boards (jump over 5 when a root empties, by root kind).
//   node scripts/archive/untangle/f139-lockstep-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const deals = [];
const errors = [];
let cut = 0;
let ends = 0;
let censusErrors = 0;
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? walk(join(d, e.name))
      : e.name.endsWith(".txt")
        ? [join(d, e.name)]
        : [],
  );
for (const f of walk(dir)) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.startsWith("{")) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === "deal" && !x.skipped) deals.push(x);
    else if (x.kind === "error" || x.kind === "fatal") errors.push(x);
    else if (x.kind === "censusError") censusErrors++;
    else if (x.kind === "cut") cut++;
    else if (x.kind === "end") ends++;
  }
}
const seen = new Set();
const D = deals.filter(
  (d) => !seen.has(`${d.pool}:${d.seed}`) && seen.add(`${d.pool}:${d.seed}`),
);
console.log(
  `shards ended ${ends}, deals ${D.length}, errors ${errors.length}, census errors ${censusErrors}, cut ${cut}, late ${D.filter((d) => d.late).length}, human replays broken ${D.filter((d) => d.replayBroke).length}`,
);
for (const e of errors.slice(0, 4))
  console.log(`  error ${e.pool} ${e.seed}: ${(e.error ?? "").split("\n")[0]}`);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = (xs) =>
  xs.length > 1
    ? Math.sqrt(
        xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) /
          (xs.length - 1) /
          xs.length,
      )
    : NaN;
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "-");
const pct = (a, b) => (b ? `${f((100 * a) / b, 2)}%` : "-");
const add = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n);
const top = (o, n = 14) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} ${v}`)
    .join("; ");

for (const pool of ["all", "selfplay", ...new Set(D.map((d) => d.pool))]) {
  const ds =
    pool === "all"
      ? D
      : pool === "selfplay"
        ? D.filter((d) => d.pool !== "human")
        : D.filter((d) => d.pool === pool);
  if (!ds.length) continue;
  console.log(`\n## ${pool}: ${ds.length} games`);
  // Decisions, moved picks and time by side:kind
  const kinds = [
    ...new Set(ds.flatMap((d) => Object.keys(d.dec ?? {}))),
  ].sort();
  const ms = { parent: 0, arm: 0 };
  const movedOf = (d, k) =>
    Object.entries(d.moved ?? {}).reduce(
      (a, [key, v]) => a + (key.split("|")[0] === k ? v : 0),
      0,
    );
  for (const k of kinds) {
    const n = ds.reduce((a, d) => a + (d.dec[k]?.n ?? 0), 0);
    const m = { parent: 0, arm: 0 };
    for (const d of ds)
      for (const t of Object.keys(m)) m[t] += d.dec[k]?.ms[t] ?? 0;
    for (const t of Object.keys(ms)) ms[t] += m[t];
    const per = ds.map((d) => movedOf(d, k));
    const mv = per.reduce((a, b) => a + b, 0);
    console.log(
      `  ${k.padEnd(14)} n ${String(n).padStart(6)} | moved ${String(mv).padStart(4)} (${pct(mv, n)}; ${f(mean(per))} ± ${f(se(per))} a game) | ms parent ${Math.round(m.parent)} arm ${Math.round(m.arm)} (${f((100 * m.arm) / Math.max(1, m.parent) - 100, 1)}%)`,
    );
  }
  const corpPer = ds.map((d) =>
    kinds
      .filter((k) => k.startsWith("corp:"))
      .reduce((a, k) => a + movedOf(d, k), 0),
  );
  const corpN = ds.reduce(
    (a, d) =>
      a +
      kinds
        .filter((k) => k.startsWith("corp:"))
        .reduce((b, k) => b + (d.dec[k]?.n ?? 0), 0),
    0,
  );
  console.log(
    `  Corp moved: ${corpPer.reduce((a, b) => a + b, 0)} of ${corpN} decisions (${pct(
      corpPer.reduce((a, b) => a + b, 0),
      corpN,
    )}), ${f(mean(corpPer))} ± ${f(se(corpPer))} a game`,
  );
  // Time per game, paired (arm - parent over parent, all decisions)
  const tg = ds
    .map((d) =>
      Object.values(d.dec ?? {}).reduce(
        (a, v) => [a[0] + v.ms.parent, a[1] + v.ms.arm],
        [0, 0],
      ),
    )
    .filter(([p]) => p > 0);
  const rel = tg.map(([p, a]) => (100 * (a - p)) / p);
  console.log(
    `  time: arm/parent ${f((100 * ms.arm) / Math.max(1, ms.parent) - 100, 2)}% overall; per game ${f(mean(rel))} ± ${f(se(rel))}% (bar: within +1%)`,
  );
  const rn = ds.filter((d) => d.first?.runner);
  console.log(
    `  games with a Runner difference ${rn.length} (expected 0, M2)${
      rn.length
        ? `: ${rn
            .slice(0, 5)
            .map(
              (d) =>
                `${d.pool} ${d.seed} T${d.first.runner.T} ${d.first.runner.k} (Corp differed first: ${d.first.corp && d.first.corp.step <= d.first.runner.step ? "yes" : "no"})`,
            )
            .join("; ")}`
        : ""
    }`,
  );
  // Moved Corp picks by class
  const byClass = {};
  for (const d of ds)
    for (const [key, v] of Object.entries(d.moved ?? {}))
      if (key.startsWith("corp:")) add(byClass, key, v);
  console.log(
    `  moved Corp picks by kind|parent > arm: ${top(byClass, 20) || "none"}`,
  );
  // S5 named reads: the Corp main picks by class, each tree
  const P = {};
  const A = {};
  for (const d of ds) {
    for (const [k, v] of Object.entries(d.picks?.parent ?? {})) add(P, k, v);
    for (const [k, v] of Object.entries(d.picks?.arm ?? {})) add(A, k, v);
  }
  const named = [...new Set([...Object.keys(P), ...Object.keys(A)])]
    .filter((k) => k.includes(">"))
    .sort();
  console.log(`  Corp main installs by class (parent / arm, a game):`);
  for (const k of named)
    console.log(
      `    ${k.padEnd(36)} ${String(P[k] ?? 0).padStart(5)} / ${String(A[k] ?? 0).padStart(5)}  (${f((P[k] ?? 0) / ds.length)} / ${f((A[k] ?? 0) / ds.length)})`,
    );
  // The census
  const C = {
    boards: 0,
    ownerDiff: 0,
    agendaTie: 0,
    numTie: 0,
    tieDecides: 0,
    stakeBoards: 0,
    cliffRemotes: 0,
    cliffP: 0,
    cliffA: 0,
    cliffBoardsP: 0,
    cliffBoardsA: 0,
    jumpP: 0,
    jumpA: 0,
    maxP: 0,
    maxA: 0,
  };
  const ownKind = {};
  const stakeBy = {};
  const cliffByKind = {};
  const srcP = new Set();
  const srcA = new Set();
  for (const d of ds) {
    const c = d.cen ?? {};
    for (const k of Object.keys(C))
      C[k] = k.startsWith("max")
        ? Math.max(C[k], c[k] ?? 0)
        : C[k] + (c[k] ?? 0);
    for (const [k, v] of Object.entries(c.ownKind ?? {})) add(ownKind, k, v);
    for (const [k, v] of Object.entries(c.stakeBy ?? {})) add(stakeBy, k, v);
    for (const [k, v] of Object.entries(c.cliffByKind ?? {}))
      cliffByKind[k] = (cliffByKind[k] ?? [0, 0, 0]).map((x, i) => x + v[i]);
    if (c.cliffBoardsP) srcP.add(`${d.pool}:${d.seed}`);
    if (c.cliffBoardsA) srcA.add(`${d.pool}:${d.seed}`);
  }
  const perGame = ds.map((d) => d.cen?.ownerDiff ?? 0);
  console.log(`  census: ${C.boards} Corp main boards`);
  console.log(
    `    old mainRemote differs from scoringRemote on ${C.ownerDiff} boards (${pct(C.ownerDiff, C.boards)}; ${f(mean(perGame))} ± ${f(se(perGame))} a game): tie broken by an agenda or advanced root ${C.agendaTie}, by the remote number ${C.numTie}`,
  );
  console.log(
    `    the tie order decides (two or more remotes share the most ice) on ${C.tieDecides} boards (${pct(C.tieDecides, C.boards)})`,
  );
  console.log(`    the owner's root: ${top(ownKind)}`);
  console.log(
    `    a remote's stake moves (parent -> arm) on ${C.stakeBoards} boards (${pct(C.stakeBoards, C.boards)}): ${top(stakeBy) || "none"}`,
  );
  console.log(
    `    cliff (ice worth jumps over 5 when a non-agenda root empties): parent ${C.cliffBoardsP} boards (${pct(C.cliffBoardsP, C.boards)}, ${srcP.size} games, mean jump ${f(C.jumpP / Math.max(1, C.cliffP))}, max ${f(C.maxP)}); arm ${C.cliffBoardsA} boards (${pct(C.cliffBoardsA, C.boards)}, ${srcA.size} games, mean jump ${f(C.jumpA / Math.max(1, C.cliffA))}, max ${f(C.maxA)})`,
  );
  console.log(
    `    cliff remotes by root kind [remotes, parent cliffs, arm cliffs]: ${Object.entries(
      cliffByKind,
    )
      .map(([k, v]) => `${k} [${v.join(", ")}]`)
      .join("; ")}`,
  );
  const sw = {};
  for (const d of ds)
    for (const [k, v] of Object.entries(d.swallowedBy ?? {}))
      sw[k] = (sw[k] ?? 0) + v;
  console.log(
    `  swallowed throws: ${
      Object.keys(sw).length
        ? Object.entries(sw)
            .map(([k, v]) => `${k} ${v}`)
            .join(", ")
        : "none"
    }; copy check (parent against the played move) ${ds.reduce((a, d) => a + (d.copyDiff ?? 0), 0)}`,
  );
}

// Examples: the first moved Corp picks and the census boards where the owner or a stake moves
console.log("\n## examples");
for (const d of D.filter((d) => d.diffs?.length).slice(0, 12))
  for (const r of d.diffs.slice(0, 2))
    console.log(
      `  ${d.pool} ${d.seed} T${r.T} ${r.k}: ${r.parent} > ${r.arm} | ${r.raw[0].slice(0, 110)} || ${r.raw[1].slice(0, 110)}`,
    );
for (const d of D.filter((d) => d.cenEx?.some((e) => e.moves)).slice(0, 8))
  for (const e of d.cenEx.filter((e) => e.moves).slice(0, 1))
    console.log(
      `  census ${d.pool} ${d.seed} T${e.T}: owner ${e.owner.old}->${e.owner.own} (${e.owner.why ?? "same"}, tied ${e.owner.tied}, ${e.owner.ownKind}); stakes ${e.stake.map((s) => `${s.id} ${s.kind} ${s.p}->${s.a}`).join(", ") || "-"}`,
    );
