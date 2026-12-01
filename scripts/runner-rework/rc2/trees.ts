/**
 * R-C2 Part 0 (brief netrunner-ai/runner-rework/briefs/rc2-part0-counts.md; plan r-c2/plan-draft.md section 5 as amended by
 * r-c2/rulings-rev1.md): the trees the counts play and ask. A tree is a copy of this checkout's src/ loaded as its own
 * module graph (as R0's model-trees.ts and CP2 O's count.ts build theirs), so the game that is measured is never played by
 * the graph that is asked. R0's rank-cost-trees.ts, get-in-trees.ts and model-agree's patches no longer apply as text, so
 * what C1 to C4 need is ported here as hooks (logs, play identical) and arms (C2's families, C4's dominated-off).
 *
 *  - play: unpatched; plays the self-play games. Never asked, never cleared mid-game.
 *  - eval: the hooks only (play identical: every hook is a call to an absent global or a read): asked for the logs (C1, C3,
 *    C5), and the base of C2 and C4's picks. decisionSeedFor reads a salt (0 unless C4's flip sets it), as get-in-trees.ts.
 *  - arms (C2, S6 "every copy off together"): bigHand, dig, saving, tag, nudge (the nudge's other features), chain; (C4)
 *    domOff: the Runner's read of `dominated` off (R-184). Each arm carries the eval hooks too, so its picks are read alike.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** `optional`: a patch whose text a later tree may no longer hold (R-C2 Part 2a deletes runCard): skipped there, never applied twice. */
export type Patch = { file: string; at: string; to: string; optional?: boolean };
const G = '(globalThis as any)';

/** The eval hooks: play identical. */
export const HOOKS: Patch[] = [
  // The ranking's rows, at their final scores (C1's run and run-event rows, C2's term log, C3's rankings)
  {
    file: 'ai/runnerAI.ts',
    at: '      return rows.sort((a, b) => b.score - a.score);\n    });\n  }\n\n  /** Cards seen so far',
    to: `      ${G}.__rc2?.('rank', this, state, view, before, rows, asks);\n      return rows.sort((a, b) => b.score - a.score);\n    });\n  }\n\n  /** Cards seen so far`,
  },
  // C2: each hand-set term where it is added (fires), by family
  // (R-C2 Part 1c: RUNNER_TERMS.endTurn deleted, END_TURN's row is 0: no hook)
  {
    file: 'ai/runnerAI.ts',
    at: '        return state.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource;',
    to: `        { const __t = state.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource; ${G}.__rc2t?.(action, state.runner.rig.resources.length > 0 ? 'tagRemovalResource' : 'tagRemovalNoResource', __t); return __t; }`,
  },
  {
    file: 'ai/runnerAI.ts',
    at: "(room || state.runner.clicks >= RUNNER_TERMS.bigHandClicks)) score += RUNNER_TERMS.bigHandDraw;",
    to: `(room || state.runner.clicks >= RUNNER_TERMS.bigHandClicks)) { score += RUNNER_TERMS.bigHandDraw; ${G}.__rc2t?.(action, 'bigHandDraw', RUNNER_TERMS.bigHandDraw); }`,
  },
  {
    file: 'ai/runnerAI.ts',
    at: 'state.runner.stack.length > RUNNER_TERMS.digStackFloor && room) score += RUNNER_TERMS.digDraw;',
    to: `state.runner.stack.length > RUNNER_TERMS.digStackFloor && room) { score += RUNNER_TERMS.digDraw; ${G}.__rc2t?.(action, 'digDraw', RUNNER_TERMS.digDraw); }`,
  },
  {
    file: 'ai/runnerAI.ts',
    at: "state.runner.grip.length < state.runner.handSizeLimit) score += digValue(state, 'runner');",
    to: `state.runner.grip.length < state.runner.handSizeLimit) { const __d = digValue(state, 'runner'); score += __d; ${G}.__rc2t?.(action, 'digValue', __d); }`,
  },
  { file: 'ai/runnerAI.ts', at: '      if (gained > 0) score += RUNNER_TERMS.savingGain;', to: `      if (gained > 0) { score += RUNNER_TERMS.savingGain; ${G}.__rc2t?.(action, 'savingGain', RUNNER_TERMS.savingGain); }` },
  {
    file: 'ai/runnerAI.ts',
    at: '      else if (gained < RUNNER_TERMS.savingSpendFloor) score += RUNNER_TERMS.savingSpend;',
    to: `      else if (gained < RUNNER_TERMS.savingSpendFloor) { score += RUNNER_TERMS.savingSpend; ${G}.__rc2t?.(action, 'savingSpend', RUNNER_TERMS.savingSpend); }`,
  },
  {
    file: 'ai/runnerAI.ts',
    at: '        if (this.synergy && Number.isFinite(score) && action.type !== \'END_TURN\') score += nudge(view, \'runner\', action).bonus;',
    to: `        if (this.synergy && Number.isFinite(score) && action.type !== 'END_TURN') { const __n = nudge(view, 'runner', action).bonus; score += __n; if (__n) ${G}.__rc2t?.(action, 'nudge', __n, view); }`,
  },
  // R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, S6) deletes runCard: on its tree this hook has nothing to log
  { file: 'ai/runnerAI.ts', at: '- spendCost(state, paid) + RUNNER_TERMS.runCard;', to: `- spendCost(state, paid) + (${G}.__rc2t?.(action, 'runCard', RUNNER_TERMS.runCard), RUNNER_TERMS.runCard);`, optional: true },
  // C5 (R-77): the off-turn ranking with the fields its last main ranking left
  {
    file: 'ai/runnerAI.ts',
    at: '      .sort((a, b) => b.score - a.score);\n  }\n\n  /** The order of the questions',
    to: `      .sort((a, b) => b.score - a.score);\n  }\n  rc2Fields(): { savingFor: string | null; digForBreakers: boolean } {\n    return { savingFor: this.savingFor, digForBreakers: this.digForBreakers };\n  }\n  rc2SetFields(f: { savingFor: string | null; digForBreakers: boolean }): void {\n    this.savingFor = f.savingFor;\n    this.digForBreakers = f.digForBreakers;\n  }\n  rc2OffTurn(state: GameState): ScoredAction[] {\n    return this.offTurnRank(state);\n  }\n\n  /** The order of the questions`,
  },
  // C4: lines ended by the run-event break after a run (S2; R-179's class), with the clicks left
  {
    file: 'ai/turnPlanner.ts',
    at: '    if (ran || !ai.runOutcome || !after.activeRun) return null;',
    to: `    if (ran && after.activeRun) ${G}.__rc2b?.(side, clicksOf(after, side));\n    if (ran || !ai.runOutcome || !after.activeRun) return null;`,
  },
  // C4: dominated's fires on the Runner's boards (R-184)
  {
    file: 'ai/turnPlanner.ts',
    at: "  if (action.type !== 'GAIN_CREDIT') return false;\n  return ranked.some(r => {",
    to: `  if (action.type !== 'GAIN_CREDIT') return false;\n  const __dom = ranked.some(r => {`,
  },
  {
    file: 'ai/turnPlanner.ts',
    at: "    return !!profile && profile.every === 'click' && profile.pay > 1 && (card.tokens.credit ?? 0) > 1;\n  });\n}",
    to: `    return !!profile && profile.every === 'click' && profile.pay > 1 && (card.tokens.credit ?? 0) > 1;\n  });\n  if (__dom) ${G}.__rc2d?.(state);\n  return __dom;\n}`,
  },
  // C4: the planner's seed salt (get-in-trees.ts's form)
  {
    file: 'ai/turnPlanner.ts',
    at: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0 : pricing().decisionSeed;`,
    to: `  return searchPiece('plannerSeed') ? (turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b) ^ (side === 'runner' ? (${G}.__rc2Salt ?? 0) : 0)) >>> 0 : pricing().decisionSeed;`,
  },
  // C5 (R-157): accessCredits reached (serverValue with no purse), by its caller
  { file: 'ai/runs.ts', at: 'function accessCredits(state: GameState, serverId: string, trash?: CardInstance): { left: number; pool: number } {\n', to: `function accessCredits(state: GameState, serverId: string, trash?: CardInstance): { left: number; pool: number } {\n  ${G}.__rc2a?.(state, serverId);\n` },
  // C1: evaluate by term (sums to evaluate(state, 'runner') off a won board)
  {
    file: 'ai/evaluate.ts',
    at: 'export const evalCalls = { n: 0 };',
    to: `export const evalCalls = { n: 0 };
export function rc2Terms(state: GameState): Record<string, number> {
  const viewer: SideCode = 'runner';
  const r = state.runner;
  const c = state.corp;
  const rClicks = clickPrice(state, 'runner', viewer) * r.clicks;
  const cClicks = clickPrice(state, 'corp', viewer) * c.clicks;
  let ice = 0;
  for (const server of Object.values(c.servers)) for (const x of server.ice) ice += iceWorth(state, x, viewer);
  const board = corpBoardValue(state, viewer);
  return {
    rCredits: sideCreditValue(state, 'runner', viewer),
    rClicks,
    rHand: handAndClicks(state, 'runner', viewer) - rClicks,
    rPoints: pointValue(r.score),
    rTags: -tagsWorth(state, viewer),
    rCore: -coreSlotWorth(state) * r.coreDamage,
    rClock: -(flatlineWorth(state) * flatlineOdds(state, lifeGrip(state), true) + lifeCards(r.grip.length)),
    rRig: runnerRigValue(state),
    cCredits: -sideCreditValue(state, 'corp', viewer),
    cClicks: -cClicks,
    cHand: -(handAndClicks(state, 'corp', viewer) - cClicks),
    cPoints: -pointValue(c.score, 1),
    cIce: -ice,
    cRoot: -(board - ice),
    cCounters: -(c.scoreArea.reduce((n, a) => n + countersWorth(state, a, 'agenda'), 0) + countersWorth(state, c.identity, 'power')),
  };
}`,
  },
];

/** C2's family arms (S6: every copy off together) and C4's domOff. */
export const ARMS: Record<string, Patch[]> = {
  bigHand: [
    { file: 'ai/runnerAI.ts', at: "if (action.type === 'DRAW_CARD' && needsBiggerHand(state, this.memory)", to: "if (false && action.type === 'DRAW_CARD' && needsBiggerHand(state, this.memory)" },
    { file: 'ai/synergy.ts', at: '    damage: { bigHand: 1.5 },', to: '    damage: { bigHand: 0 },' },
  ],
  dig: [
    { file: 'ai/runnerAI.ts', at: "if (action.type === 'DRAW_CARD' && this.digForBreakers", to: "if (false && action.type === 'DRAW_CARD' && this.digForBreakers" },
    { file: 'ai/runnerAI.ts', at: "if (action.type === 'DRAW_CARD' && this.synergy && state.runner.grip.length", to: "if (false && action.type === 'DRAW_CARD' && this.synergy && state.runner.grip.length" },
    { file: 'ai/runnerAI.ts', at: '      if (short) {', to: '      if (false && short) {' },
  ],
  saving: [{ file: 'ai/runnerAI.ts', at: '      this.savingFor = this.synergy ? saveUpTarget(view, this.memory) : null;', to: '      this.savingFor = null;' }],
  tag: [
    { file: 'ai/runnerAI.ts', at: "      case 'REMOVE_TAG':\n", to: "      case ('REMOVE_TAG_OFF' as any):\n" },
    { file: 'ai/synergy.ts', at: '    tags: { cleanTags: 1.5 },', to: '    tags: { cleanTags: 0 },' },
  ],
  nudge: [
    { file: 'ai/synergy.ts', at: '    econ: { trashEcon: 1.5, denial: 1 }, // trash their money assets', to: '    econ: { trashEcon: 0, denial: 0 }, // trash their money assets' },
    { file: 'ai/synergy.ts', at: '    operations: { hq: 0.5 },', to: '    operations: { hq: 0 },' },
  ],
  chain: [{ file: 'ai/runnerAI.ts', at: 'successBonus: chainReactionBonus(view, id) }', to: 'successBonus: 0 }' }],
  domOff: [{ file: 'ai/turnPlanner.ts', at: "  if (action.type !== 'GAIN_CREDIT') return false;\n  const __dom", to: "  if (action.type !== 'GAIN_CREDIT' || state.activePlayer === 'runner') return false;\n  const __dom" }],
};

/** A tree of `from` (this checkout's src unless given: R-C2 Part 2a's step 0 count builds its base from git, armSource). */
export function makeTree(root: string, name: string, patches: Patch[], from = 'src'): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(from, join(dir, 'src'), { recursive: true });
  for (const { file, at, to, optional } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    const n = text.split(at).length - 1;
    if (optional && n === 0) continue;
    if (n !== 1) throw new Error(`${name} tree: the patch does not match once in ${file}: ${at.slice(0, 90)}`);
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}

const FILES = [
  'ai/index.ts',
  'ai/playout.ts',
  'core/index.ts',
  'data/decks.ts',
  'ai/handValues.ts',
  'ai/effectValues.ts',
  'ai/valueModel.ts',
  'ai/iceValues.ts',
  'ai/evaluate.ts',
  'ai/runnerAI.ts',
  'ai/corpAI.ts',
  'ai/runnerReply.ts',
  'ai/runs.ts',
  'ai/turnPlanner.ts',
  'ai/synergy.ts',
  'ai/prompts.ts',
  'ai/runner/read.ts',
  'ai/runner/terms.ts',
  'ai/runner/runLine.ts',
  'ai/runner/inRun.ts',
  'ai/walk/traversal.ts',
  'ai/diagnostics.ts',
  'ai/pricing.ts',
  'core/engine/helpers.ts',
] as const;

export interface Tree {
  name: string;
  m: Record<string, any>;
  core: any;
  createAgent: (side: string, level: string) => any;
  GameRunner: any;
  clear: () => void;
}

export async function loadTree(name: string, dir: string): Promise<Tree> {
  const m: Record<string, any> = {};
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of FILES) m[p] = await import(/* @vite-ignore */ join(dir, 'src', p));
  // U5 V1 (beta 7589311): the one hidden-card pool's owner, on trees that have it (part0.ts C5 reads it)
  try {
    m['ai/hiddenPool.ts'] = await import(/* @vite-ignore */ join(dir, 'src', 'ai/hiddenPool.ts'));
  } catch {
    /* an older tree: no such file */
  }
  const hv = m['ai/handValues.ts'];
  const ev = m['ai/effectValues.ts'];
  const vm = m['ai/valueModel.ts'];
  const iv = m['ai/iceValues.ts'];
  return {
    name,
    m,
    core: m['core/index.ts'],
    createAgent: m['ai/index.ts'].createAgent,
    GameRunner: m['ai/playout.ts'].GameRunner,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear();
    },
  };
}
