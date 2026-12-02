/**
 * R-B B1 bar 2 (brief b1-core.md rev 1, red team 2026-11-24 finding 7) and B2 bar 2 (brief b2-run.md rev 1): the planted
 * faults, each a patch on the BRANCH tree's text after the hooks (core-lockstep.ts FAULT=<name>), each first shown on a
 * unit state to change its input (tests/runnerCore.test.ts and tests/runnerRun.test.ts, "bar 2"). Never applied outside
 * a lockstep's scratch tree.
 */
import type { Patch } from './core-hooks';

export const FAULTS: Record<string, Patch[]> = {
  // R-C1 CP2 V8 bar 2 (not a fault, an ablation): S3's Corp-credit price kept only on ends where the Corp rezzed a known ice
  // (`e.up`), so the lockstep against the base shows the picks V8's known ice moves apart from the Tithe / Logjam moves
  v8RezOnlyMoney: [['ai/runner/walkWorth.ts', `  const corpMoney = moved !== 0 ? -creditsLessCost(state, 'corp', 'runner', moved) : 0;`, `  const corpMoney = moved !== 0 && e.up.length ? -creditsLessCost(state, 'corp', 'runner', moved) : 0;`]],
  // R-B B2 bar 2 (brief b2-run.md rev 1; each input shown on a unit state in tests/runnerRun.test.ts, "bar 2"):
  // a term of the ranking moved by 1e-9 (the facedown trojan host's flat, read once in scoreMain; R-C2 Part 3 deleted the
  // big-hand draw this fault first moved, run 45533552154's `bigHand`)
  facedownTrojan: [['ai/runner/terms.ts', `  facedownTrojanHost: -3,`, `  facedownTrojanHost: -3 - 1e-9,`]],
  // the jack-out test made '>=': with exactly the credits the rezzed ice further in needs, the Runner jacks out
  jackOutEqual: [['ai/runner/run.ts', `    if (creditsAhead(state) > credits && find('JACK_OUT')) return find('JACK_OUT');`, `    if (creditsAhead(state) >= credits && find('JACK_OUT')) return find('JACK_OUT');`]],
  // the tanking margin 0.5 made 0: a full break costing more than the tank is never taken first
  marginZero: [['ai/runner/run.ts', `  if (breakPlan && planCost(breakPlan) <= tank + 0.5) {`, `  if (breakPlan && planCost(breakPlan) <= tank + 0) {`]],
  // the Manegarm click reserve returning 0: a spare bioroid click is taken even when it leaves fewer than Manegarm's 2
  reserveZero: [['ai/runner/run.ts', `  return spare >= 5 * count ? 0 : 2 * count;`, `  return spare >= 5 * count ? 0 : 0;`]],
  // R-B B1 bar 2:
  // The planner's rollout handed the deciding Runner's loop guard (its rankings start, so reset, the decider's count)
  rolloutGuard: [['ai/runnerAI.ts', `    rollout.memory = new Map(this.memory);`, `    rollout.memory = new Map(this.memory);\n    (rollout as any).freeActions = this.freeActions;`]],
  // The reply's Runner given one memory across the samples of a reply
  replyMemory: [
    ['ai/runnerReply.ts', `  const undoReply = inReply();`, `  const undoReply = inReply();\n  const __shared = new Map();`],
    ['ai/runnerReply.ts', `      (gr as any).__lkScope = 'reply';`, `      (gr as any).__lkScope = 'reply';\n      (gr as any).agents.runner.memory = __shared;`],
  ],
  // The Hard search's playout Runner given no memory (search.ts heuristicFor)
  playoutMemory: [['ai/search.ts', `  memory?.forEach((code, id) => runner.knownCards().set(id, code));`, `  void memory;`]],
  // (offTurnHolder, the off-turn ranking given a fresh holder, left with savingFor and digForBreakers: R-C2 Part 3 F4, F6)
  // The oracle playout's Runner with its planner off
  oraclePlanner: [['ai/runnerReply.ts', `runner: new HeuristicRunnerAI({}) })`, `runner: new HeuristicRunnerAI({ planner: false }) })`]],
  // Not a fault: bar 2's count arm (the coordinator's ruling of 23:03Z, (a)), on the branch tree only. It changes no answer
  // (the lockstep must show 0 differences with it) and writes one stderr line per event:
  //   GUARD6 <planner|off>   a Runner's loop guard reaches 6 free actions at one click count (FREE_ACTION_LIMIT): the only
  //                          way rolloutGuard can change a rank list or a pick
  //   REPLY <size> <kept> <read>   each reply sample after the first: the previous sample's Runner map, its entries for
  //                          cards in no server root at this sample's start (remember, runnerAI.ts, sets or deletes every
  //                          root card's entry before any read, so only these could survive into a shared map), and those
  //                          of them in HQ, R&D or facedown Archives (on the planner-off path, the one lookup of a card
  //                          outside the roots is runs.ts unseenTraps, which reads these) (replyMemory)
  count: [
    [
      'ai/runnerAI.ts',
      `      note: a => this.notePlayed(a),`,
      `      note: a => {\n        this.notePlayed(a);\n        if ((this.freeActions as any).count === 6) process.stderr.write(\`GUARD6 \${this.planner ? 'planner' : 'off'}\\n\`);\n      },`,
    ],
    ['ai/runnerReply.ts', `  const undoReply = inReply();`, `  const undoReply = inReply();\n  let __prev: Map<string, string> | null = null;`],
    [
      'ai/runnerReply.ts',
      `      (gr as any).__lkScope = 'reply';`,
      `      (gr as any).__lkScope = 'reply';\n      if (__prev) {\n        const st = gr.state;\n        const root = new Set(Object.values(st.corp.servers).flatMap(v => v.root.map(c => c.instanceId)));\n        const unseen = new Set([...st.corp.hq, ...st.corp.rd, ...st.corp.archives.faceDown].map(c => c.instanceId));\n        const kept = [...__prev.keys()].filter(id => !root.has(id));\n        process.stderr.write(\`REPLY \${__prev.size} \${kept.length} \${kept.filter(id => unseen.has(id)).length}\\n\`);\n      }\n      __prev = (gr as any).agents.runner.memory;`,
    ],
  ],
};
