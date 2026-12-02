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
 *  - arms: tag and dig (R-C2 Part 3's two L-48 debts, plan.runnerDebts.tag and .dig, switched off in the tree), chain;
 *    (C4) domOff: the Runner's read of `dominated` off (R-184). Each arm carries the eval hooks too, so its picks are read
 *    alike. R-C2 Part 3 deleted F1-F4 (bigHand, nudge, sourdough, saving), F5's nudge and F6's dig check; their term hooks
 *    and arms left this file at Part 3's last merge (beta 4a2ef30). F5's tag flat and F6's digValue half stay as debts.
 *
 * Term hooks (S5): each hook that logs a debt's term carries `term` (its family). On a BASE tree every patch must match
 * once, so a typo or a moved line throws and never silently drops the base's logging; on a BRANCH tree (role 'branch': a
 * tree with the debt deleted) a term hook whose text is absent is skipped. A debt's hooks leave this file in the commit
 * that deletes it from src.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `optional`: a patch whose text a later tree may no longer hold: skipped there, never applied twice. `term` (R-C2 Part 3,
 * S5): a term hook of that family, required on a base tree, optional on a branch tree (makeTree's role).
 */
export type Patch = { file: string; at: string; to: string; optional?: boolean; term?: Family };
const G = '(globalThis as any)';

/** R-C2 Part 3's families left in src, both as L-48 debts: F5 tag (REMOVE_TAG's flat) and F6 dig (digValue's Runner half). */
export type Family = 'tag' | 'dig';
/** A logged term (the __rc2t hook's name) to its family, or null (not a family's). */
export function familyOf(term: string): Family | null {
  switch (term) {
    case 'tagRemovalResource':
    case 'tagRemovalNoResource':
      return 'tag';
    case 'digValue':
      return 'dig';
  }
  return null;
}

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
    at: '        if (plan().runnerDebts.tag) return state.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource;',
    to: `        if (plan().runnerDebts.tag) { const __t = state.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource; ${G}.__rc2t?.(action, state.runner.rig.resources.length > 0 ? 'tagRemovalResource' : 'tagRemovalNoResource', __t, view, this); return __t; }`,
    term: 'tag',
  },
  {
    file: 'ai/runnerAI.ts',
    at: "state.runner.grip.length < state.runner.handSizeLimit) score += digValue(state, 'runner');",
    to: `state.runner.grip.length < state.runner.handSizeLimit) { const __d = digValue(state, 'runner'); score += __d; ${G}.__rc2t?.(action, 'digValue', __d, view, this); }`,
    term: 'dig',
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

/** The debts' arms, chain and C4's domOff. */
export const ARMS: Record<string, Patch[]> = {
  // R-C2 Part 3's L-48 debts off (as plan_off=runnerDebts.tag / runnerDebts.dig): REMOVE_TAG and a draw scored as the board's difference
  tag: [{ file: 'ai/synergy.ts', at: ' fullShareShuffle: true, tag: true,', to: ' fullShareShuffle: true, tag: false,' }],
  dig: [{ file: 'ai/synergy.ts', at: ' tag: true, dig: true },', to: ' tag: true, dig: false },' }],
  chain: [{ file: 'ai/runnerAI.ts', at: 'successBonus: chainReactionBonus(view, id) }', to: 'successBonus: 0 }' }],
  domOff: [{ file: 'ai/turnPlanner.ts', at: "  if (action.type !== 'GAIN_CREDIT') return false;\n  const __dom", to: "  if (action.type !== 'GAIN_CREDIT' || state.activePlayer === 'runner') return false;\n  const __dom" }],
};

/**
 * A tree of `from` (this checkout's src unless given: R-C2 Part 2a's step 0 count builds its base from git, armSource).
 * `role` (R-C2 Part 3, S5): 'base' (the default) requires every patch to match once; 'branch' skips a term hook whose text
 * is absent (the family deleted there). An arm's own patches must always match.
 */
export function makeTree(root: string, name: string, patches: Patch[], from = 'src', role: 'base' | 'branch' = 'base'): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(from, join(dir, 'src'), { recursive: true });
  for (const { file, at, to, optional, term } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    const n = text.split(at).length - 1;
    if (n === 0 && (optional || (term && role === 'branch'))) continue;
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
  'ai/cards/index.ts',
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
