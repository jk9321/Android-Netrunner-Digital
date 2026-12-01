// R-C1 CP2 F1 bar 2 (brief runner-rework/briefs/rc1-cp2-f1-central-traps.md rev 1): the lockstep's first differences
// counted per reader, from a scripts/runner-rework/cp2-f1/lockstep.ts run with FOLLOW=1 (base and control = beta, branch =
// F1). A step's reader: a Runner prompt by its source card (Mary, Rotary, the generic breach prompts Mercury, Devadatta
// Drone and Cupellation, Tāo), else the R-181 classes that fired in the branch's step (hq, rd, remote, rezzed; `none` where
// none did); a Corp step by the column that carried it (reply: the Runner reply sample; hard: the Hard search; own: the
// Corp's own streams). Counted: moved steps (the top-level pick differs; the branch then takes base's) and each deal's
// first moved step. Errors and control differences listed first (both must be 0). Time: w2-time-sum.mjs on the same dir.
//   node scripts/runner-rework/cp2-f1/lockstep-sum.mjs <dir with out/>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.argv[2], 'out');
const SRC = { 34093: 'mary', 36014: 'rotary', 34010: 'generic', 35031: 'generic', 34080: 'generic', 30019: 'tao' };
const classOf = x => {
  const cols = x.cols ?? x.branchCols ?? [];
  if (x.side === 'corp') return `corp:${cols.includes('reply') ? 'reply' : cols.includes('hard') ? 'hard' : 'own'}`;
  if (x.kind === 'prompt' && SRC[x.src]) return `runner:${SRC[x.src]}`;
  return `runner:${(x.f1 ?? []).slice().sort().join('+') || 'none'}`;
};
const add = (m, k, n = 1) => (m[k] = (m[k] ?? 0) + n);
const moved = {};
const first = {};
const changedAll = {};
const human = {};
const errors = [];
const controls = [];
const stopped = [];
const examples = {};
let deals = 0;
let humans = 0;
let changedSteps = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'error') errors.push(`${o.pool} ${o.src}: ${String(o.error).slice(0, 200)}`);
    if (o.kind === 'deal') {
      deals++;
      if (o.diff) controls.push(`${o.pool} ${o.seed}: ${JSON.stringify(o.diff).slice(0, 200)}`);
      let firstSeen = false;
      for (const x of o.changed ?? []) {
        changedSteps++;
        const c = classOf(x);
        add(changedAll, c);
        if (!x.picks) continue;
        add(moved, c);
        (examples[c] ??= []).length < 4 && examples[c].push(`${o.pool} ${o.seed} step ${x.step} T${x.T} ${x.kind} ${x.picks.base.slice(0, 90)} -> ${x.picks.branch.slice(0, 90)}`);
        if (!firstSeen) {
          add(first, c);
          firstSeen = true;
        }
      }
    }
    if (o.kind === 'human') {
      humans++;
      // the recorded game's own replay stopping (the base core replays the moves for all three trees): not a tree difference
      if (o.stopped) stopped.push(`human ${o.src} replay stopped: ${o.stopped}`);
      for (const x of o.all ?? []) {
        if ((x.controlCols ?? []).length) controls.push(`human ${o.src} at ${x.at}: control ${x.controlCols.join(',')}`);
        if ((x.branchCols ?? []).includes('pick')) add(human, classOf(x));
      }
      for (const e of o.errors ?? []) errors.push(`human ${o.src}: ${e}`);
    }
  }
}
const table = m => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k.padEnd(28)} ${n}`).join('\n') || '  (none)';
console.log(`deals ${deals}, human games ${humans}, errors ${errors.length}, control differences ${controls.length}, human replays stopped ${stopped.length}`);
for (const e of [...errors, ...controls, ...stopped].slice(0, 20)) console.log(`  ${e}`);
console.log(`\nchanged steps ${changedSteps} (any column, value included), by reader:\n${table(changedAll)}`);
console.log(`\nmoved steps (the pick differs), by reader:\n${table(moved)}`);
console.log(`\nfirst moved step of each deal, by reader:\n${table(first)}`);
console.log(`\nhuman games, decisions whose pick differs, by reader:\n${table(human)}`);
console.log('\nexamples (moved):');
for (const [k, xs] of Object.entries(examples)) for (const x of xs) console.log(`  ${k}: ${x}`);
