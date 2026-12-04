// Untangle U3-del bar 1 (brief u3-quiet-overrides-deleted.md rev 1 item 5): sums a core-lockstep.ts run with
// FOLLOW=1 CORP=1 FIRES=1 (branch = one deletion commit, BASE = its parent).
//   node scripts/archive/untangle/u3-lockstep-sum.mjs <dir with the shard .txt files> <kind: money|tag|veto, or a list: tag,veto>
// A changed step "fired" when the base's deciding Corp had the deleted override change its click in that step. Read:
// the FIRST changed step of each deal must be a fired one (any other first difference is a fault to explain); later
// changed steps are listed by cause (fired, or a follow-on: the branch's plan memory or held line after an earlier change).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [dir, KIND] = process.argv.slice(2);
const KINDS = KIND.split(',');
const nFires = f => KINDS.reduce((n, k) => n + (f?.[k] ?? 0), 0);
const firedHere = c => KINDS.some(k => c.fires?.base?.includes(k));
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
const deals = rows.filter(r => r.kind === 'deal');
const humans = rows.filter(r => r.kind === 'human');
const pools = [...new Set(deals.map(d => d.pool))];
console.log(`# U3-del bar 1 lockstep sum (${KIND}): ${deals.length} deals, ${humans.length} human files, ${files.length} shard files`);
const stops = deals.filter(d => d.diff);
console.log(`Control or unfollowed differences (stops): ${stops.length}${stops.length ? ' -> ' + stops.slice(0, 5).map(d => `${d.pool}:${d.seed} step ${d.diff.step} ${JSON.stringify(d.diff.controlCols)}`).join('; ') : ''}`);
for (const pool of pools) {
  const ds = deals.filter(d => d.pool === pool);
  const fired = ds.reduce((n, d) => n + nFires(d.fires), 0);
  const corpMain = ds.reduce((n, d) => n + (d.ms?.base?.corp?.length ?? 0), 0);
  let changed = 0, firstFired = 0, firstOther = 0, chFired = 0, chFollow = 0, dealsChanged = 0, firedUnchanged = 0;
  const others = [];
  const followSides = {};
  const causes = {};
  const instead = {};
  for (const d of ds) {
    const ch = d.changed ?? [];
    changed += ch.length;
    if (ch.length) dealsChanged++;
    const firedSteps = ch.filter(firedHere).length;
    firedUnchanged += Math.max(0, nFires(d.fires) - firedSteps);
    ch.forEach((c, i) => {
      const f = firedHere(c);
      if (f) {
        chFired++;
        // rev 1 item 4: at the base's fire, the branch's look-ahead path and whether the base's pick was in its intake
        const cause = !c.plan?.branch ? 'no planner (decided or turn start)' : c.plan.branch === 'memHit' ? 'plan memory' : c.plan.branch === 'few' ? 'too few candidates' : c.plan.baseInK ? 'weighed (in the intake)' : 'outside the intake';
        causes[cause] = (causes[cause] ?? 0) + 1;
        const t = c.picks ? JSON.parse(c.picks.branch.length < 160 ? c.picks.branch : '{"type":"?"}').type : 'same';
        instead[t] = (instead[t] ?? 0) + 1;
      }
      else {
        chFollow++;
        const k = `${c.side}:${c.kind}${c.picks ? ' (pick)' : ' (' + c.cols.join('+') + ')'}`;
        followSides[k] = (followSides[k] ?? 0) + 1;
      }
      if (i === 0) {
        if (f) firstFired++;
        else {
          firstOther++;
          others.push(`${d.seed} T${c.T} step ${c.step} ${c.side}:${c.kind} cols ${c.cols.join('+')} base fires ${JSON.stringify(c.fires?.base ?? [])} picks ${c.picks ? `${c.picks.base} -> ${c.picks.branch}` : 'same'}`);
        }
      }
    });
  }
  console.log(`\n## ${pool}: ${ds.length} deals`);
  console.log(`- base fires of ${KIND} (changed the click): ${fired} (${(fired / ds.length).toFixed(2)} a game; ${((100 * fired) / Math.max(1, corpMain)).toFixed(2)}% of the base's timed Corp decisions, ${corpMain})`);
  console.log(`- changed steps: ${changed} in ${dealsChanged} deals; at a fired step ${chFired}, follow-on ${chFollow}; fired steps that changed nothing on the branch: ${firedUnchanged}`);
  console.log(`- FIRST difference per deal: at a fired step ${firstFired}, elsewhere ${firstOther} (each below is a fault to explain)`);
  for (const o of others.slice(0, 40)) console.log(`    ${o}`);
  console.log(`- follow-on changed steps by side and kind: ${JSON.stringify(followSides)}`);
  console.log(`- at the fired steps, the branch's look-ahead: ${JSON.stringify(causes)}`);
  console.log(`- at the fired steps, the branch played instead: ${JSON.stringify(instead)}`);
}
if (humans.length) {
  const diffs = humans.reduce((n, h) => n + h.diffs, 0);
  const fired = humans.reduce((n, h) => n + (h.fired ?? 0), 0);
  const f = humans.reduce((n, h) => n + nFires(h.fires), 0);
  console.log(`\n## human files: ${humans.length}; boards that differ ${diffs}, of which at a board where base fired (any kind) ${fired}; base ${KIND} fires ${f}; stopped ${humans.filter(h => h.stopped).length}`);
  for (const h of humans.filter(h => h.diffs && h.diffs > (h.fired ?? 0))) console.log(`    ${h.src}: ${h.diffs} differ, ${h.fired ?? 0} fired; first ${JSON.stringify(h.first?.[0] ?? null).slice(0, 200)}`);
}
