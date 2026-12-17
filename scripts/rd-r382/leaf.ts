/* R-382 count (count-only branch ai-rd-r382-count, never merges): why the beta Runner's look-ahead leaves pass early
   hardware/economy installs. Same deals as rd-hqp/tempo.ts (Jeff's fixtures, seed + 7919·k, k = 1..4, beta Corp).
   (1) Beta Runner, turns 1-6, every look-ahead decision (turnPlanner onLines) with a hardware or economy install line:
       the leaf of the install line, of the picked line and of the root, split into evaluate's terms in the line's leaf
       frame (turnPlanner inLeafFrame = lineLeaf), plus the line's bonus; and the install's one-step change (root and the
       root after the install alone). (2) Jeff's saved games (moves replayed): the same one-step split at each of his
       hardware/economy installs on turns 1-6.
   Args: <beta|jeff> <fixture> <k> <out.jsonl>; SHARD=<k>/<n> as count.ts (the jeff rows ride in shard 0). */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../tests/helpers/pricing';
import { inLeafFrame, runnerDecisionView } from '../../src/ai/turnPlanner';
import { evaluate, handAndClicks, runnerRigValue, sideStrength, tagsWorth } from '../../src/ai/evaluate';
import { sideCreditValue } from '../../src/ai/valueModel';
import { clickPrice } from '../../src/ai/handValues';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const ECON = /\b(gain|take|place|load) \d+ ?(\[credit\]|credits?)|recurring[- ]credit|spend hosted credits/i;
const classes = (c: CardInstance): string[] => {
  const out: string[] = [];
  if (def(c)?.type_code === 'hardware') out.push('hardware');
  if (ECON.test(def(c)?.stripped_text ?? '')) out.push('econ');
  return out;
};
type A = GameAction & { cardInstanceId?: string; targetServerId?: string };
const r3 = (x: number) => +x.toFixed(3);
/** evaluate(s, 'runner')'s terms in the current frame: the Runner's sideStrength split, less the Corp's as the Runner sees it. */
function terms(s: GameState): Record<string, number> {
  if (s.winner) return { ev: evaluate(s, 'runner') };
  const credits = sideCreditValue(s, 'runner', 'runner');
  const hc = handAndClicks(s, 'runner', 'runner');
  const clicks = clickPrice(s, 'runner', 'runner') * s.runner.clicks;
  const rig = runnerRigValue(s);
  const tags = -tagsWorth(s, 'runner');
  const ss = sideStrength(s, 'runner', 'runner');
  const corp = -sideStrength(s, 'corp', 'runner');
  return { ev: r3(evaluate(s, 'runner')), credits: r3(credits), hand: r3(hc - clicks), clicks: r3(clicks), rig: r3(rig), tags: r3(tags), restRunner: r3(ss - credits - hc - rig - tags), corp: r3(corp) };
}
const label = (s: GameState, a: A) => {
  if (a.type === 'INITIATE_RUN') return `RUN ${a.targetServerId?.startsWith('remote') ? 'remote' : a.targetServerId}`;
  const c = a.cardInstanceId ? s.runner.grip.find(x => x.instanceId === a.cardInstanceId) : undefined;
  return a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY') + (c ? ` ${def(c)?.title}` : '');
};
const installCls = (s: GameState, a: A) => {
  if (a.type !== 'INSTALL_CARD') return null;
  const c = s.runner.grip.find(x => x.instanceId === a.cardInstanceId);
  return c && classes(c).length ? { title: def(c)?.title, cls: classes(c), cost: def(c)?.cost ?? 0, type: def(c)?.type_code } : null;
};
/** The install's one-step change at `root`, in a leaf frame (the root's own known hand). */
function oneStep(root: GameState, a: A): Record<string, number> | string {
  try {
    const after = executeAction(structuredClone(root), a);
    const t0 = inLeafFrame(root, 'runner', undefined, () => terms(root));
    const t1 = inLeafFrame(after, 'runner', undefined, () => terms(after));
    return Object.fromEntries(Object.keys(t1).map(k => [k, r3((t1[k] ?? 0) - (t0[k] ?? 0))]));
  } catch (e) { return 'err ' + String(e).slice(0, 60); }
}
function game(file: string, k: number, OUT: string) {
  const report = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = createAgent('runner', 'normal') as HeuristicRunnerAI;
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const diag = installDiagnostics();
  const rows: Record<string, unknown>[] = [];
  diag.onLines = (side, root, lines, pick) => {
    if (side !== 'runner' || root.turnNumber > 6) return;
    const inst = lines.filter(l => installCls(root, l.action as A));
    if (!inst.length) return;
    const pk = lines.find(l => pick && l.action === pick) ?? null;
    const t0 = inLeafFrame(root, 'runner', undefined, () => terms(root));
    const lineRow = (l: (typeof lines)[number]) => ({ first: label(root, l.action as A), value: Number.isFinite(l.value) ? r3(l.value) : String(l.value), bonus: r3(l.bonus ?? 0),
      end: l.end ? inLeafFrame(l.end, 'runner', l.seen, () => terms(l.end!)) : null });
    rows.push({ turn: root.turnNumber, clicks: root.runner.clicks, credits: root.runner.credits, grip: root.runner.grip.length, nLines: lines.length,
      root: t0, pick: pk ? lineRow(pk) : null,
      installs: inst.map(l => ({ ...installCls(root, l.action as A), picked: l === pk, line: lineRow(l), one: oneStep(root, l.action as A) })) });
  };
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 6) if (!gr.step()) break;
  appendFileSync(OUT, JSON.stringify({ arm: 'beta', game: file, k, seed, rows }) + '\n');
}
/** Jeff's games: his hardware/economy installs on turns 1-6, the one-step split on the Runner's decision view. */
function jeff(out: string) {
  const dir = 'tests/fixtures/human-games';
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const rows: Record<string, unknown>[] = [];
    try {
      for (const move of report.moves as A[]) {
        if (s.turnNumber > 6) break;
        const c = move.type === 'INSTALL_CARD' && s.activePlayer === 'runner' ? installCls(s, move) : null;
        if (c) {
          const b = s;
          const one = inDecision(structuredClone(b), 'runner', () => { const v = runnerDecisionView(structuredClone(b)); return oneStep(v, move); });
          rows.push({ turn: b.turnNumber, clicks: b.runner.clicks, credits: b.runner.credits, grip: b.runner.grip.length, ...c, one });
        }
        s = executeAction(s, move);
      }
    } catch (e) { rows.push({ err: String(e).slice(0, 120) }); }
    appendFileSync(out, JSON.stringify({ arm: 'jeff', game: file, rows }) + '\n');
  }
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  if (shard === 0) jeff(outFile);
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(file, k, outFile); }
  }
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  if (a[0] === 'jeff') jeff(a[3] ?? a[1]); else game(a[1], Number(a[2]), a[3]);
}
