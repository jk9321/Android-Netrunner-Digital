/**
 * R-B B1 (brief netrunner-ai/runner-rework/briefs/b1-core.md rev 1, step 1 (e), red team finding 14): the lockstep's
 * hooks. Each is a text patch that only calls a global the measuring script sets; unset, the patched line does what it
 * did. Every hook sits at a CALL SITE in a file B1 does not change (playout.ts, turnPlanner.ts, runnerReply.ts, and
 * search.ts's playout function, not the Runner's decide), so the same text applies to the base tree and to the branch
 * tree, and every record is labelled by where it was made (the GameRunner's construction site and the call it answers),
 * never by a field of the Runner's context. Applied identically to base, branch and control.
 *
 *   playout.ts     GameRunner.step: the scope of the GameRunner is pushed while it steps (a nested GameRunner, a planner
 *                  rollout inside it, is then labelled with the path, e.g. top>oracle); the agent's rez answer, its
 *                  chooseOffTurn answer and its chooseAction answer are recorded as made; every action applied is
 *                  recorded (every step of every reply sample, Hard playout and oracle playout).
 *   turnPlanner.ts the planner playout's rank list (actions and scores) and its prompt answers, the discard step's
 *                  answers, the Runner's planner only (side === 'runner').
 *   runnerReply.ts the reply sample's GameRunner is labelled 'reply'; the oracle playout's GameRunner 'oracle'.
 *   search.ts      the Hard search playout's GameRunner is labelled 'hardR' (a Runner's search) or 'hardC' (a Corp's).
 *   runner/core.ts R-B B2 (brief b2-run.md rev 1, step 1 (e), red team 2026-11-25 finding 14): the rank list the order
 *                  is handed (`const ranked = ctx.rank(state, legal);`) and the off-turn score list
 *                  (`const best = ctx.offTurnRank(state)[0];`), both lines B2 does not edit, so the same text applies to
 *                  base and branch; the lockstep keeps the top-scope records only (the deciding Runner's own lists).
 */
/** A call-site patch. `at` and `to` may be lists of alternatives (the same record on another tree's line, e.g. lever G's
 * builtBoard and GameRunner share flag): exactly one alternative must match, once. */
export type Patch = [file: string, at: string | string[], to: string | string[]];

export const HOOKS: Patch[] = [
  // GameRunner.step: the scope is pushed for the whole step (a throw inside it pops it too: the reply catches engine errors)
  [
    'ai/playout.ts',
    `  step(): boolean {\n    const state = this.state;`,
    `  step(): boolean {\n    const __out = (globalThis as any).__lkIn?.(this);\n    try {\n      return this.__step();\n    } finally {\n      __out?.();\n    }\n  }\n\n  private __step(): boolean {\n    const state = this.state;`,
  ],
  [
    'ai/playout.ts',
    `        choice = this.agents.corp.chooseRez?.(state, rezCandidates(state, window.step)) ?? null;`,
    `        choice = this.agents.corp.chooseRez?.(state, rezCandidates(state, window.step)) ?? null;\n        (globalThis as any).__lk?.(this, 'rez', state, choice);`,
  ],
  [
    'ai/playout.ts',
    `        choice = this.agents.runner.chooseOffTurn?.(state) ?? null;`,
    `        choice = this.agents.runner.chooseOffTurn?.(state) ?? null;\n        (globalThis as any).__lk?.(this, 'off', state, choice);`,
  ],
  [
    'ai/playout.ts',
    `    this.apply(this.agents[side].chooseAction(state));`,
    `    const __act = this.agents[side].chooseAction(state);\n    (globalThis as any).__lk?.(this, 'act', state, __act);\n    this.apply(__act);`,
  ],
  ['ai/playout.ts', `    this.last = action;`, `    this.last = action;\n    (globalThis as any).__lk?.(this, 'step', this.state, action);`],
  // The Runner planner's playouts
  [
    'ai/turnPlanner.ts',
    // R-C2 Part 1e: a board the line backtracks to keeps its ranking (`dropped`), hashed again where it is read again
    [`    const ranked = corpLine ? corpLine.rank(now) : ai.rank(now);`, `    const ranked = dropped ? dropped.ranked : corpLine ? corpLine.rank(now) : ai.rank(now);`],
    [
      `    const ranked = corpLine ? corpLine.rank(now) : ai.rank(now);\n    if (side === 'runner') (globalThis as any).__lkRank?.(now, ranked);`,
      `    const ranked = dropped ? dropped.ranked : corpLine ? corpLine.rank(now) : ai.rank(now);\n    if (side === 'runner') (globalThis as any).__lkRank?.(now, ranked);`,
    ],
  ],
  // anchored after the answer's guard, a line both before and after F117 (which wraps the call in withKnownCards): an
  // undefined answer is no longer counted, the same in every tree
  ['ai/turnPlanner.ts', `      if (!answer) break;`, `      if (!answer) break;\n      if (side === 'runner') (globalThis as any).__lkAns?.('rollout', state, answer);`],
  [
    'ai/turnPlanner.ts',
    // lever G (speed pass) builds the board with builtBoard
    [`      next = executeAction(next, ai.answer(next));`, `      next = builtBoard(next, ai.answer(next));`],
    ['executeAction', 'builtBoard'].map(
      f => `      const __ans = ai.answer(next);\n      if (side === 'runner') (globalThis as any).__lkAns?.('discard', next, __ans);\n      next = ${f}(next, __ans);`,
    ),
  ],
  // GameRunner scopes, at their construction sites
  [
    'ai/runnerReply.ts',
    // lever G: the rollouts' GameRunners pass `true` (share boards)
    // R-C1 W2 commit 0: the reply's Runner names its caller kind (runner/callers.ts)
    [
      `        runner: new HeuristicRunnerAI({ synergy, planner: false }),\n      });`,
      `        { corp: new HeuristicCorpAI({ synergy, planner: false }), runner: new HeuristicRunnerAI({ synergy, planner: false }) },\n        true,\n      );`,
      `        { corp: new HeuristicCorpAI({ synergy, planner: false }), runner: new HeuristicRunnerAI({ synergy, planner: false, caller: 'reply' }) },\n        true,\n      );`,
    ],
    [
      `        runner: new HeuristicRunnerAI({ synergy, planner: false }),\n      });\n      (gr as any).__lkScope = 'reply';`,
      `        { corp: new HeuristicCorpAI({ synergy, planner: false }), runner: new HeuristicRunnerAI({ synergy, planner: false }) },\n        true,\n      );\n      (gr as any).__lkScope = 'reply';`,
      `        { corp: new HeuristicCorpAI({ synergy, planner: false }), runner: new HeuristicRunnerAI({ synergy, planner: false, caller: 'reply' }) },\n        true,\n      );\n      (gr as any).__lkScope = 'reply';`,
    ],
  ],
  [
    'ai/runnerReply.ts',
    // (R-C1 W2 commit 0: the oracle's Runner names its caller kind, `{ caller: 'reply' }`)
    [
      ...['', ', true'].map(t => `setOraclePlayout(start => new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({}) }${t}));`),
      `setOraclePlayout(start => new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({ caller: 'reply' }) }, true));`,
    ],
    [
      ...['', ', true'].map(
        t => `setOraclePlayout(start => Object.assign(new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({}) }${t}), { __lkScope: 'oracle' }));`,
      ),
      `setOraclePlayout(start => Object.assign(new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({ caller: 'reply' }) }, true), { __lkScope: 'oracle' }));`,
    ],
  ],
  [
    'ai/search.ts',
    // (R-C1 W2 commit 0: the playout's Runner takes its caller kind by the searching side, heuristicFor's `side`)
    ['', ', true', ', side) }, true'].map(t => (t.startsWith(', side') ? `  const runner = new GameRunner(state, { corp: heuristicFor('corp', synergy), runner: heuristicFor('runner', synergy, memory${t});` : `  const runner = new GameRunner(state, { corp: heuristicFor('corp', synergy), runner: heuristicFor('runner', synergy, memory) }${t});`)),
    ['', ', true', ', side) }, true'].map(t =>
      t.startsWith(', side')
        ? `  const runner = new GameRunner(state, { corp: heuristicFor('corp', synergy), runner: heuristicFor('runner', synergy, memory${t});\n  (runner as any).__lkScope = side === 'runner' ? 'hardR' : 'hardC';`
        : `  const runner = new GameRunner(state, { corp: heuristicFor('corp', synergy), runner: heuristicFor('runner', synergy, memory) }${t});\n  (runner as any).__lkScope = side === 'runner' ? 'hardR' : 'hardC';`,
    ),
  ],
  // R-B B2: the deciding Runner's own rank list and its off-turn score list (runner/core.ts, lines B2 does not edit)
  ['ai/runner/core.ts', `  const ranked = ctx.rank(state, legal);`, `  const ranked = ctx.rank(state, legal);\n  (globalThis as any).__lkDecRank?.(state, ranked);`],
  [
    'ai/runner/core.ts',
    `  const best = ctx.offTurnRank(state)[0];`,
    `  const __offRanked = ctx.offTurnRank(state);\n  (globalThis as any).__lkOffRank?.(state, __offRanked);\n  const best = __offRanked[0];`,
  ],
];

/**
 * Speed pass (ruling-rev0.md, red team section 5; CORP=1 in core-lockstep.ts): the Corp's own scores, bit for bit, applied
 * after HOOKS. The deciding Corp's rank list at every top-level main-phase decision (corp/core.ts's `ranked`, the list the
 * order and the look-ahead are handed), and every rank list a Corp planner playout makes (turnPlanner.ts, the line HOOKS
 * patches for the Runner). Separate from HOOKS so the lockstep scripts on older trees need no such line.
 */
export const CORP_HOOKS: Patch[] = [
  ['ai/corp/core.ts', `  const ranked = ctx.rank(view, legal);`, `  const ranked = ctx.rank(view, legal);\n  (globalThis as any).__lkCorpRank?.(view, ranked);`],
  [
    'ai/turnPlanner.ts',
    `    if (side === 'runner') (globalThis as any).__lkRank?.(now, ranked);`,
    `    if (side === 'runner') (globalThis as any).__lkRank?.(now, ranked);\n    if (side === 'corp') (globalThis as any).__lkCorpPlanRank?.(now, ranked);`,
  ],
];

/** Applies `patches` to the src tree under `dir` (each must match exactly once: a stop otherwise). */
export function applyPatches(dir: string, patches: Patch[], what: string, read: (p: string) => string, write: (p: string, t: string) => void) {
  for (const [f, ats, tos] of patches) {
    const path = `${dir}/src/${f}`;
    const text = read(path);
    const alts = [ats].flat();
    const hits = alts.flatMap((at, i) => (text.split(at).length === 2 ? [i] : []));
    if (hits.length !== 1) throw new Error(`${what}: a patch does not match once in ${f}: ${alts[0].slice(0, 90)}`);
    const [at, to] = [alts[hits[0]], [tos].flat()[hits[0]]];
    write(
      path,
      text.replace(at, () => to)
    );
  }
}
