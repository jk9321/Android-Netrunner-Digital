/**
 * R-D 3b B1 probe (lockstep read): which B1 piece moves a decision. Plays a deal on a scratch copy of src with passive
 * hooks in runner/walkTranslate.ts (no value changes) and, at the step named, counts each B1 piece that answers
 * differently from the parent's reading: the `paid` record clause, a bypass step refused by identity or mode, a hit the
 * offer filter dropped, a decline with keep. Measurement only.
 * TREE=<sha>: that commit's src instead of this checkout's (B3's parent 09486243 still has chainReactionBonus: its fires
 * with a positive worth are counted as `chainFire`, the B3 read of a Corp decision that met it in its search, corpReply;
 * in B2's tree a priced success draw, Jailbreak's row, is `drawRider`; in B2's parent scoreMain's old flat is `oldFlat`).
 * STEP may list several steps (comma-separated); each gets its own counts.
 *   npx vite-node scripts/archive/runner-rework/rd/3b-probe.ts -- POOL=batch SEED=1091 STEP=106
 *   npx vite-node scripts/archive/runner-rework/rd/3b-probe.ts -- TREE=0948624361e5cd84c93c184494e02c1a49d219f8 POOL=nrdb SEED=1111 STEP=282,308
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';

const args = Object.fromEntries(process.argv.slice(2).filter(x => x.includes('=')).map(x => x.split('=')));
const G = globalThis as any;
const P: [string, string][] = [
  ["      (!now && availableCredits(before, 'runner') > before.runner.credits && (paymentQuote(before, a)?.amount ?? 0) > 0),", "      (!now && availableCredits(before, 'runner') > before.runner.credits && (paymentQuote(before, a)?.amount ?? 0) > 0 && (G3b('paidRecord'), true)),"],
  ['  if (!d.passed || !src) return false;', "  if (d.passed) G3b('bypassStepAsked');\n  if (!d.passed || !src) return false;"],
  ["    const hit = list.find(x => fits(state, s, x.d, at.rig) && (!offer || s.kind === 'bypass' || !x.d.passed));", "    if (offer && s.kind !== 'bypass' && list.some(x => fits(state, s, x.d, at.rig) && x.d.passed)) G3b('offerFilter');\n    const hit = list.find(x => fits(state, s, x.d, at.rig) && (!offer || s.kind === 'bypass' || !x.d.passed));"],
  ['    if (way && no) return {', "    if (way && no) G3b(`declineKeep:${sourceOf(state)?.cardCode}:${way.kind}`);\n    if (way && no) return {"],
];
async function main() {
  const root = resolve('node_modules/.cache/rd-3b-probe');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  if (args.TREE) execSync(`git archive ${args.TREE} src | tar -x -C ${root}`);
  else cpSync('src', join(root, 'src'), { recursive: true });
  const hook = "const G3b = (k: string) => (globalThis as any).__B1?.(k);\n";
  const f = join(root, 'src/ai/runner/walkTranslate.ts');
  let t = readFileSync(f, 'utf8');
  // B1's hooks where B1 is in the tree
  if (t.includes('function bypassFits')) {
    for (const [a, b] of P) {
      if (t.split(a).length !== 2) throw new Error(`hook does not match once: ${a.slice(0, 60)}`);
      t = t.replace(a, b);
    }
    writeFileSync(f, hook + t);
  }
  const rf = join(root, 'src/ai/runs.ts');
  const CR = '  return value > 0 ? value / needed.length : 0;\n}';
  const runsText = readFileSync(rf, 'utf8');
  if (runsText.split(CR).length === 2) writeFileSync(rf, hook + runsText.replace(CR, "  if (value > 0) G3b('chainFire');\n" + CR));
  // B2's tree: a success rider's draw priced (Jailbreak's row, wherever the decision met it: grip, look-ahead, a sample)
  const wf = join(root, 'src/ai/runner/walkWorth.ts');
  const DR = "  const drawn = draws > 0 ?";
  const ww = readFileSync(wf, 'utf8');
  if (ww.split(DR).length === 2) writeFileSync(wf, hook + ww.replace(DR, "  if (draws > 0) G3b('drawRider');\n" + DR));
  // B2's parent: scoreMain's flat on a Jailbreak row (runnerAI.ts, deleted by B2), with whether the row's line breaches
  const af = join(root, 'src/ai/runnerAI.ts');
  const FL = '      return this.onBoard(best, paidView, before) + (options.successDraws ? options.successDraws * RATES.drawnCard : 0);';
  const at = readFileSync(af, 'utf8');
  if (at.split(FL).length === 2) writeFileSync(af, hook + at.replace(FL, "      if (options.successDraws) G3b(`oldFlat:${(best as any)?.reaches ?? (best as any)?.a?.reaches ?? '?'}`);\n" + FL));
  const m = (p: string) => import(/* @vite-ignore */ join(root, 'src', p));
  const core = await m('core/index.ts');
  const ai = await m('ai/index.ts');
  const playout = await m('ai/playout.ts');
  const decks = await m('data/decks.ts');
  const FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
  const d = JSON.parse(readFileSync(FILES[args.POOL], 'utf8')).find((x: any) => String(x.seed) === args.SEED);
  const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  const agents = { corp: ai.createAgent('corp', 'normal'), runner: ai.createAgent('runner', 'normal') };
  const g = new playout.GameRunner(core.createInitialGameState(decks.deckGameSetup(d.seed, c, r)), agents);
  const steps = String(args.STEP).split(',').map(Number);
  const last = Math.max(...steps);
  for (let n = 0; n <= last && !g.state.winner; n++) {
    const counts: Record<string, number> = {};
    G.__B1 = steps.includes(n) ? (k: string) => (counts[k] = (counts[k] ?? 0) + 1) : undefined;
    if (!g.step()) break;
    if (steps.includes(n)) console.log(JSON.stringify({ src: `${args.POOL}:${args.SEED}`, step: n, T: g.state.turnNumber, last: g.last, counts }));
  }
}
main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
