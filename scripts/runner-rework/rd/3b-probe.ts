/**
 * R-D 3b B1 probe (lockstep read): which B1 piece moves a decision. Plays a deal on a scratch copy of src with passive
 * hooks in runner/walkTranslate.ts (no value changes) and, at the step named, counts each B1 piece that answers
 * differently from the parent's reading: the `paid` record clause, a bypass step refused by identity or mode, a hit the
 * offer filter dropped, a decline with keep. Measurement only.
 *   npx vite-node scripts/runner-rework/rd/3b-probe.ts -- POOL=batch SEED=1091 STEP=106
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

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
  cpSync('src', join(root, 'src'), { recursive: true });
  const f = join(root, 'src/ai/runner/walkTranslate.ts');
  let t = readFileSync(f, 'utf8');
  for (const [a, b] of P) {
    if (t.split(a).length !== 2) throw new Error(`hook does not match once: ${a.slice(0, 60)}`);
    t = t.replace(a, b);
  }
  t = "const G3b = (k: string) => (globalThis as any).__B1?.(k);\n" + t;
  writeFileSync(f, t);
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
  const STEP = Number(args.STEP);
  const counts: Record<string, number> = {};
  for (let n = 0; n <= STEP && !g.state.winner; n++) {
    if (n === STEP) G.__B1 = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
    if (!g.step()) break;
  }
  console.log(JSON.stringify({ step: STEP, T: g.state.turnNumber, last: g.last, counts }));
}
main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
