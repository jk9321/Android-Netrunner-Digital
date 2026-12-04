/**
 * F173 step 0: the brief's three commits (rev 1 ruling) as text patches on scratch copies of src, so step 0 replays the
 * pins on each before anything is built (nothing in the repo's src changes). R-D 2b's `stealWins` and
 * `stealWinWorth(state, viewer)` are not merged yet: the patches carry stand-ins of 2b's rev 0 shape (valueModel.ts,
 * appended); the build reads 2b's own.
 *   C1  commit 1 (F173): pools.ts prices a stolen SET through one helper where some set on the access can win (M1 exact
 *       over k-card access sets, M2 R&D per code only there; B4 Archives faceup + facedown), else today's code verbatim;
 *       centralStake the same; gotIn and leoGain's stolen branch price a winning root set by the helper (S2); rez.ts:326
 *       and placement.ts:344 read stealWins (B3).
 *   C2  commit 2: evaluate's archivedAgendasValue prices a winning Archives set once (stealWinWorth x the breach odds).
 *   C3  commit 3 (F171b): runPrice scores the stopper answer on its paid board at runLoss > 0 (B1: scoredAnswer keeps the guard).
 */
import type { Patch } from '../../untangle/trees';

const VM: Patch[] = [
  [
    'ai/valueModel.ts',
    '/** Worth of a score of `score` points: the sum of its steps. */',
    `/** F173 step-0 stand-in for R-D 2b's fact (10.3.1c, 1.7.2a). */
export const stealWins = (state: { runner: { score: number } }, points: number): boolean => state.runner.score + points >= 7;
/** F173 step-0 stand-in for R-D 2b's price (sampledEndWorth's settle of a Runner win). */
export const stealWinWorth = (state: { runner: { score: number }; corp: { score: number } }, viewer: 'corp' | 'runner'): number =>
  pointValue(7) - pointValue(state.runner.score) + pointValue(state.corp.score, viewer === 'corp' ? KNOBS.corpPoints : 1);
/** Worth of a score of \`score\` points: the sum of its steps. */`,
  ],
];

const POOLS: Patch[] = [
  ['ai/corp/pools.ts', "import { pointGain } from '../../valueModel';", "import { pointGain, stealWins, stealWinWorth } from '../../valueModel';"],
  [
    'ai/corp/pools.ts',
    'function loss(state: GameState, id: string, accesses: number): number {\n  const server = state.corp.servers[id];\n  if (!server) return 0;',
    `function loss(state: GameState, id: string, accesses: number): number {
  const server = state.corp.servers[id];
  if (!server) return 0;
  if (stealWins(state, points(state, id, accesses))) return setLoss(state, id, accesses);`,
  ],
  [
    'ai/corp/pools.ts',
    '/**\n * The points at stake for one access to each central',
    `/** A stolen set of \`points\`: the game where it wins (stealWinWorth, the Corp's view), else the points' gain. */
export const stealPrice = (state: GameState, points: number): number => (points <= 0 ? 0 : stealWins(state, points) ? stealWinWorth(state, 'corp') : pointGain(state.runner.score, points));

/** The mean of f over every k-card set drawn from n cards of which \`each\` are the agendas' points (the rest score 0). */
function setMean(each: number[], n: number, k: number, f: (points: number) => number): number {
  k = Math.min(k, n);
  if (k <= 0) return f(0);
  const choose = (a: number, b: number) => { if (b < 0 || b > a) return 0; let r = 1; for (let i = 0; i < b; i++) r = (r * (a - i)) / (i + 1); return r; };
  const all = choose(n, k);
  const blanks = n - each.length;
  let sum = 0;
  const walk = (from: number, taken: number, pts: number) => {
    const w = choose(blanks, k - taken);
    if (w > 0) sum += w * f(pts);
    for (let i = from; i < each.length && taken < k; i++) walk(i + 1, taken + 1, pts + each[i]);
  };
  walk(0, 0, 0);
  return sum / all;
}

/** What a breach of \`id\` with \`accesses\` takes where some stolen set can win: each access set priced as one set. */
function setLoss(state: GameState, id: string, accesses: number): number {
  const server = state.corp.servers[id];
  let fixed = server.root.filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  if (id === 'archives') fixed += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  const price = (p: number) => stealPrice(state, fixed + p);
  if (id === 'hq') return setMean(state.corp.hq.filter(isAgenda).map(pts), state.corp.hq.length, accesses, price);
  if (id === 'rd') {
    const pool = corpRd(state);
    const n = pool.odds > 0 ? Math.round(pool.agendas.length / pool.odds) : 0;
    return setMean(pool.agendas.map(c => getCardDefinition(c).agenda_points ?? 0), Math.max(n, pool.agendas.length), Math.min(accesses, state.corp.rd.length), price);
  }
  return price(0);
}

/**
 * The points at stake for one access to each central`,
  ],
  [
    'ai/corp/pools.ts',
    '  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);\n  const rd = rdAgendaOdds(state);\n  return {',
    `  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);
  const rd = rdAgendaOdds(state);
  const hqPts = hand.filter(isAgenda).map(pts);
  const rdPts = rdAgendas(state).map(c => getCardDefinition(c).agenda_points ?? 0);
  const hqWins = stealWins(state, Math.max(0, ...hqPts));
  const rdWins = stealWins(state, Math.max(0, ...rdPts));
  if (hqWins || rdWins) {
    const view = { ...state, corp: { ...state.corp, hq: hand } };
    const today = centralStakeToday(state, hand, rd);
    return { hq: hqWins ? setLoss(view, 'hq', 1) : today.hq, rd: rdWins ? setLoss(state, 'rd', 1) : today.rd };
  }
  return centralStakeToday(state, hand, rd);
}
function centralStakeToday(state: GameState, hand: CardInstance[], rd: { odds: number; points: number }): { hq: number; rd: number } {
  const score = state.runner.score;
  return {`,
  ],
  // centralStake's own score line moves into centralStakeToday
  ['ai/corp/pools.ts', 'export function centralStake(state: GameState, leaving: string): { hq: number; rd: number } {\n  const score = state.runner.score;\n', 'export function centralStake(state: GameState, leaving: string): { hq: number; rd: number } {\n'],
];

const S2: Patch[] = [
  ['ai/rezModel.ts', "import { runLoss } from '../../untangle/corp/pools';", "import { runLoss, stealPrice } from '../../untangle/corp/pools';\nimport { stealWins } from '../../untangle/valueModel';"],
  [
    'ai/rezModel.ts',
    '  // runLoss on the board with the root agendas already taken: what HQ, R&D or Archives would still give up\n  return evaluate(ended(after), \'corp\') - runLoss(after);',
    `  // F173 (S2): a winning root set is the game (stealPrice), priced off the board with the agendas gone and the score unchanged
  if (stealWins(state, points)) return evaluate(ended({ ...after, runner: { ...after.runner, score: state.runner.score, scoreArea: state.runner.scoreArea } }), 'corp') - stealPrice(state, points) - runLoss(after);
  // runLoss on the board with the root agendas already taken: what HQ, R&D or Archives would still give up
  return evaluate(ended(after), 'corp') - runLoss(after);`,
  ],
  ['ai/corp/rez.ts', "import { agendasUnseen, reachablePoints, runLoss, stake } from '../../untangle/pools';", "import { agendasUnseen, reachablePoints, runLoss, stake, stealPrice } from '../../untangle/pools';\nimport { stealWins } from '../../valueModel';"],
  [
    'ai/corp/rez.ts',
    '  if (agendas.length > 0) {\n    const stolen = structuredClone(state);',
    `  const rootPoints = agendas.reduce((n, a) => n + (cardDef(a).agenda_points ?? 0), 0);
  if (agendas.length > 0 && stealWins(state, rootPoints)) {
    // F173 (S2): the winning root set is the game (stealPrice), off the board with the agendas gone and the score unchanged
    const gone = structuredClone(state);
    const root = gone.corp.servers[server.id].root;
    for (const a of agendas) root.splice(root.findIndex(c => c.instanceId === a.instanceId), 1);
    gone.activeRun = null;
    letIn = evaluate(next(gone), 'corp') - stealPrice(state, rootPoints);
  } else if (agendas.length > 0) {
    const stolen = structuredClone(state);`,
  ],
  ['ai/corp/rez.ts', '  return points + (state.runner.score + points >= 7 ? 3 : 0) + 0.25', '  return points + (stealWins(state, points) ? 3 : 0) + 0.25'],
  ['ai/corp/placement.ts', "import { pointValue } from '../../valueModel';", "import { stealWins } from '../../valueModel';"],
  ['ai/corp/placement.ts', "  if (['hq', 'rd'].some(id => pointValue(state.runner.score + stake(state, id, { leaving: card.instanceId }).points) >= pointValue(7))) return null;", "  if (['hq', 'rd'].some(id => stealWins(state, stake(state, id, { leaving: card.instanceId }).points))) return null;"],
];

const C2: Patch[] = [
  ["ai/evaluate.ts", "import { CLICK, KNOBS, RATES,", "import { stealWins, stealWinWorth } from '../../untangle/valueModel';\nimport { CLICK, KNOBS, RATES,"],
  [
    'ai/evaluate.ts',
    "  const archives = viewer === 'corp' ? [...state.corp.archives.faceUp, ...state.corp.archives.faceDown] : state.corp.archives.faceUp;\n  return -archives",
    `  const archives = viewer === 'corp' ? [...state.corp.archives.faceUp, ...state.corp.archives.faceDown] : state.corp.archives.faceUp;
  // F173 commit 2: a winning Archives set is the game once, by the same breach odds (step-0 copy of archivedAgendaLoss's rate)
  const setPoints = archives.filter(c => cardDef(c).type_code === 'agenda').reduce((n, c) => n + (cardDef(c).agenda_points ?? 1), 0);
  if (setPoints > 0 && stealWins(state, setPoints)) return -stealWinWorth(state, viewer) * (1 - (1 - PACE.facedownBreach) ** turnsLeft(state));
  return -archives`,
  ],
];

const C3: Patch[] = [
  [
    'ai/prompts.ts',
    '  if (!shredTrash) return scoreAnswer(state, prompt, action, after',
    `  // F171b: the stopper answer is priced on its paid board where the run stakes something (B1: this path only)
  const stopper = at.depth === 0 && 'source' in prompt && !!CARDS[prompt.source.cardCode]?.stopper;
  const paid = stopper ? stopperPaidScore(state, prompt, after, memory, synergy, at, true) : undefined;
  if (paid !== undefined) return paid;
  if (!shredTrash) return scoreAnswer(state, prompt, action, after`,
  ],
  [
    'ai/prompts.ts',
    'function stopperPaidScore(state: GameState, prompt: Prompt, after: GameState, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt): number | undefined {',
    'function stopperPaidScore(state: GameState, prompt: Prompt, after: GameState, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt, staked = false): number | undefined {',
  ],
  ['ai/prompts.ts', '  if (!state.activeRun || state.winner || corpPorts.runLoss(state) > 0) return undefined;', '  if (!state.activeRun || state.winner || (!staked && corpPorts.runLoss(state) > 0)) return undefined;'],
];

/**
 * Rev 2 (22:15Z): a CERTAIN winning steal is a terminal board. runLoss (the run under way) returns evaluate(state) less
 * evaluate of the board with winner 'runner' (the sentinel) where every access set wins (the root set, Archives' set, HQ or
 * R&D when even the k lowest cards win); gotIn's and leoGain's stolen board (a root set that wins) set winner 'runner'.
 * stake() and centralStake stay on the clock (a planning price; question for the coordinator).
 */
const R2_POOLS: Patch[] = [
  ['ai/corp/pools.ts', "import { corpRd } from '../../hiddenPool';", "import { corpRd } from '../../hiddenPool';\nimport { evaluate } from '../../evaluate';"],
  [
    'ai/corp/pools.ts',
    '  return loss(state, run.server, 1 + run.extraAccesses);\n}',
    `  if (certainWin(state, run.server, 1 + run.extraAccesses)) return evaluate(state, 'corp') - evaluate({ ...state, winner: 'runner' }, 'corp');
  return loss(state, run.server, 1 + run.extraAccesses);
}

/** Every access set of this breach wins (the root's set, Archives' set, or HQ/R&D's k lowest cards with it). */
export function certainWin(state: GameState, id: string, accesses: number): boolean {
  const server = state.corp.servers[id];
  if (!server) return false;
  let fixed = server.root.filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  if (id === 'archives') fixed += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  const lowest = (each: number[], n: number, k: number) => [...each, ...Array(Math.max(0, n - each.length)).fill(0)].sort((a, b) => a - b).slice(0, Math.min(k, n)).reduce((a, b) => a + b, 0);
  if (id === 'hq') return state.corp.hq.length > 0 && stealWins(state, fixed + lowest(state.corp.hq.filter(isAgenda).map(pts), state.corp.hq.length, accesses));
  if (id === 'rd') {
    const pool = corpRd(state);
    const n = pool.odds > 0 ? Math.max(pool.agendas.length, Math.round(pool.agendas.length / pool.odds)) : 0;
    return n > 0 && stealWins(state, fixed + lowest(pool.agendas.map(c => getCardDefinition(c).agenda_points ?? 0), n, Math.min(accesses, state.corp.rd.length)));
  }
  return fixed > 0 && stealWins(state, fixed);
}`,
  ],
];
const R2_S2: Patch[] = [
  ['ai/rezModel.ts', "import { runLoss } from '../../untangle/corp/pools';", "import { runLoss } from '../../untangle/corp/pools';\nimport { stealWins } from '../../untangle/valueModel';"],
  [
    'ai/rezModel.ts',
    '  // runLoss on the board with the root agendas already taken: what HQ, R&D or Archives would still give up\n  return evaluate(ended(after), \'corp\') - runLoss(after);',
    `  // F173 rev 2: a winning root set ends the game (10.3.1c): the terminal board
  if (stealWins(state, points)) return evaluate({ ...after, winner: 'runner' }, 'corp');
  // runLoss on the board with the root agendas already taken: what HQ, R&D or Archives would still give up
  return evaluate(ended(after), 'corp') - runLoss(after);`,
  ],
  ['ai/corp/rez.ts', "import { agendasUnseen, reachablePoints, runLoss, stake } from '../../untangle/pools';", "import { agendasUnseen, reachablePoints, runLoss, stake } from '../../untangle/pools';\nimport { stealWins } from '../../valueModel';"],
  ['ai/corp/rez.ts', '    stolen.activeRun = null;\n    letIn = evaluate(next(stolen), \'corp\');', `    stolen.activeRun = null;\n    // F173 rev 2: a winning root set ends the game (10.3.1c)\n    if (stealWins(state, stolen.runner.score - state.runner.score)) stolen.winner = 'runner';\n    letIn = evaluate(next(stolen), 'corp');`],
  ['ai/corp/rez.ts', '  return points + (state.runner.score + points >= 7 ? 3 : 0) + 0.25', '  return points + (stealWins(state, points) ? 3 : 0) + 0.25'],
  ['ai/corp/placement.ts', "import { pointValue } from '../../valueModel';", "import { stealWins } from '../../valueModel';"],
  ['ai/corp/placement.ts', "  if (['hq', 'rd'].some(id => pointValue(state.runner.score + stake(state, id, { leaving: card.instanceId }).points) >= pointValue(7))) return null;", "  if (['hq', 'rd'].some(id => stealWins(state, stake(state, id, { leaving: card.instanceId }).points))) return null;"],
];

/** Diagnostics only (every arm): runAnswer and runPrice exported, so the pins script prints the run term's own prices. */
const DIAG: Patch[] = [
  ['ai/prompts.ts', 'function runAnswer(state: GameState, memory', 'export function runAnswer(state: GameState, memory'],
  ['ai/prompts.ts', 'function runPrice(state: GameState, prompt: Prompt,', 'export function runPrice(state: GameState, prompt: Prompt,'],
];

export const F173_ARMS: Record<string, Patch[]> = {
  base: [...DIAG],
  c1: [...DIAG, ...VM, ...POOLS, ...S2],
  c12: [...DIAG, ...VM, ...POOLS, ...S2, ...C2],
  c123: [...DIAG, ...VM, ...POOLS, ...S2, ...C2, ...C3],
  // commit 3 alone over commit 1 (S1's case: F171b without commit 2)
  c13: [...DIAG, ...VM, ...POOLS, ...S2, ...C3],
  // rev 2: the certain win as a terminal board
  r1: [...DIAG, ...VM, ...POOLS, ...R2_POOLS, ...R2_S2],
  r13: [...DIAG, ...VM, ...POOLS, ...R2_POOLS, ...R2_S2, ...C3],
  r12: [...DIAG, ...VM, ...POOLS, ...R2_POOLS, ...R2_S2, ...C2],
  r123: [...DIAG, ...VM, ...POOLS, ...R2_POOLS, ...R2_S2, ...C2, ...C3],
};
