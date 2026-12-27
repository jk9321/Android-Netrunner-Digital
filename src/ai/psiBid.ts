import { GameAction, GameState, Prompt, SideCode, activePrompt } from '../core';
import { psiBidOptions } from '../core/scripts/effects';
import { corpPorts } from './corpPorts';
import { evaluate } from './evaluate';
import { modelling } from './pricing';
import { scoreOutcome, settled } from './promptOutcome';
import type { RunnerMemory } from './runs';

/**
 * A Psi Game bid (rules 10.14): both sides bid 0, 1 or 2 credits in secret, then reveal and spend. The bidding side prices
 * the board each pair of affordable bids leads to (psiBoards, bidWorth) and draws its bid from the mix that keeps the most
 * against the worst reply (bestMix): with more at stake it spreads its bids, with little at stake it keeps its credits,
 * and against a side with one bid left it makes the one best answer. The other side's bid is never read: the Runner's
 * table is built over every bid the Corp could have made.
 */

type PsiPrompt = Extract<Prompt, { kind: 'effect_choice' }>;

/** The bid `side` makes at its Psi Game prompt: one of the prompt's options. */
export function psiBid(state: GameState, side: SideCode, prompt: PsiPrompt, memory?: RunnerMemory): string {
  const bids = prompt.options.map(o => o.id);
  if (bids.length <= 1) return bids[0];
  const mix = psiMix(state, side, prompt, memory);
  if (!mix) return bids[0];
  let roll = secretRoll(state, side, prompt);
  for (let i = 0; i < bids.length; i++) if ((roll -= mix[i]) < 0) return bids[i];
  return bids[mix.lastIndexOf(Math.max(...mix))];
}

/** The odds `side` gives each of its bids, in the prompt's order; undefined when the engine refuses a pair (noted by settled). */
export function psiMix(state: GameState, side: SideCode, prompt: PsiPrompt, memory?: RunnerMemory): number[] | undefined {
  const table = psiTable(state, side, prompt, memory);
  return table && bestMix(table);
}

/** What each of `side`'s bids (rows) is worth to it against each bid the other side can afford (columns). */
export const psiTable = (state: GameState, side: SideCode, prompt: PsiPrompt, memory?: RunnerMemory): number[][] | undefined =>
  psiBoards(state, side, prompt)?.map(row => row.map(end => bidWorth(state, end, side, memory)));

/**
 * The number in [0, 1) that picks from the mix: a hash of the game's hidden random state (never shown to a player:
 * core/view.ts drops it), the side and the prompt, whose id is new for every question, so two games in one turn roll apart.
 */
function secretRoll(state: GameState, side: SideCode, prompt: PsiPrompt): number {
  let h = 2166136261;
  for (const ch of `${state.id}:${state.rng.state}:${state.turnNumber}:${side}:${prompt.id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  // The last characters move only the low bits: mixed through before the division
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The board after each of `side`'s bids (rows) against each bid the other side can afford (columns). */
function psiBoards(state: GameState, side: SideCode, prompt: PsiPrompt): GameState[][] | undefined {
  // The Runner's question is asked after the Corp's bid: any one opens it, and withCorpBid writes the bid each column is about
  const asked = side === 'runner' ? state : step(state, bidAction(prompt, '0'));
  const open = asked && activePrompt(asked);
  if (!asked || open?.kind !== 'effect_choice') return undefined;
  const own = prompt.options.map(o => o.id);
  const other = (side === 'runner' ? psiBidOptions(state, 'corp') : open.options).map(o => o.id);
  const rows: GameState[][] = [];
  for (const mine of own) {
    const row: GameState[] = [];
    for (const theirs of other) {
      const [corp, runner] = side === 'corp' ? [mine, theirs] : [theirs, mine];
      const end = psiEnd(withCorpBid(asked, open, Number(corp)), bidAction(open, runner), open.source.instanceId);
      if (!end) return undefined;
      row.push(end);
    }
    rows.push(row);
  }
  return rows;
}

const bidAction = (prompt: PsiPrompt, bid: string): GameAction => ({ type: 'RESOLVE_PROMPT', player: prompt.side, promptId: prompt.id, choice: { kind: 'effect_choice', optionId: bid } });

/** `state` with `bid` as the Corp's sealed bid under the Runner's question `open` (a copy, only priced). */
const withCorpBid = (state: GameState, open: PsiPrompt, bid: number): GameState => ({
  ...state,
  pendingPrompts: state.pendingPrompts.map(p => (p.id === open.id ? { ...open, source: { ...open.source, data: { ...open.source.data, corpBid: bid } } } : p)),
});

/**
 * One engine step with the breach held back: a question no one answers waits behind the others, so a run already
 * successful stops at its breach (run.ts continueAccess) and the accesses are priced by the breach's owners, by the odds
 * of what the bidder knows, never read off the cards the engine would turn up.
 */
const HELD = 'psi-held';
function step(state: GameState, action: GameAction): GameState | null {
  const held: Prompt = { id: HELD, side: 'runner', kind: 'access_order', options: [], message: '' };
  const after = settled({ ...state, pendingPrompts: [...state.pendingPrompts, held] }, action, 'psi', () => false);
  return after && { ...after, pendingPrompts: after.pendingPrompts.filter(p => p.id !== HELD) };
}

/**
 * The board once both bids are paid and the card (`source`) has done what they decide. A card that then asks a question of
 * its own sends a run back to ice (Konjin: another rezzed ice encountered; Letheia Nisei: the server's ice again), which
 * neither side's run owner reads from there: priced as the run stopped, the most it can do.
 */
function psiEnd(state: GameState, action: GameAction, source: string): GameState | null {
  const end = step(state, action);
  const asks = end && activePrompt(end);
  return asks && 'source' in asks && asks.source.instanceId === source ? { ...end, pendingPrompts: [], activeRun: null } : end;
}

/**
 * A run past all its ice (approaching the server, 6.9.4, or successful) at position 0. The engine leaves its position empty
 * there, as before the first ice, and the Runner's run owner (runs.ts runRestWorth) reads empty as all the ice still
 * ahead: with that read right in the owner this has nothing to do.
 */
function icePassed(state: GameState): GameState {
  const run = state.activeRun;
  return run && (run.isSuccessful || run.phase === 'approach_server') ? { ...state, activeRun: { ...run, icePosition: 0 } } : state;
}

/**
 * What an end is worth to `side`, by the owner that sees what the bids decide: the Runner's by scoreOutcome (with the
 * rest of its run); the Corp's, on a run already successful, by the let-in owner (corpPorts.runWorth: the agendas it knows
 * are there), earlier in a run by the Runner's own price of it, turned round (the let-in reads no ice still to pass), and
 * off a run by its board.
 */
function bidWorth(before: GameState, end: GameState, side: SideCode, memory?: RunnerMemory): number {
  if (side === 'runner') return scoreOutcome(before, icePassed(end), 'runner', memory);
  if (!before.activeRun) return evaluate(end, 'corp');
  if (before.activeRun.isSuccessful) return corpPorts.runWorth(end);
  return -modelling('runner', () => scoreOutcome(before, icePassed(end), 'runner'));
}

/**
 * The row mix of a table of payoffs (`table[i][j]`: this side's bid i against the other's bid j) with the highest worst
 * column: this side's half of the minimax solution. Exact: the best mix is the one that makes some k columns pay the same
 * over some k rows, so every such pair of sets is solved and the best kept, a single row first on a tie (rows run from
 * the cheapest bid).
 */
export function bestMix(table: number[][]): number[] {
  const m = table.length;
  const n = table[0].length;
  let best: number[] = table.map((_, i) => (i === 0 ? 1 : 0));
  let bestWorst = -Infinity;
  for (let k = 1; k <= Math.min(m, n); k++) {
    for (const rows of subsets(m, k)) {
      for (const cols of subsets(n, k)) {
        const p = level(table, rows, cols);
        if (!p) continue;
        const mix = table.map((_, i) => (rows.includes(i) ? p[rows.indexOf(i)] : 0));
        const worst = Math.min(...table[0].map((_, j) => mix.reduce((sum, w, i) => sum + w * table[i][j], 0)));
        if (worst > bestWorst + 1e-9) {
          bestWorst = worst;
          best = mix;
        }
      }
    }
  }
  return best;
}

/** Every set of k of the numbers 0 to n - 1, in order. */
const subsets = (n: number, k: number, from = 0): number[][] =>
  k === 0 ? [[]] : Array.from({ length: Math.max(0, n - from) }, (_, i) => from + i).flatMap(i => subsets(n, k - 1, i + 1).map(rest => [i, ...rest]));

/** The odds over `rows` that make every column of `cols` pay the same (Gauss-Jordan); undefined with none, or one below 0. */
function level(table: number[][], rows: number[], cols: number[]): number[] | undefined {
  // The odds add up to 1; each later column pays what the first does
  const a = cols.map((c, j) => (j === 0 ? [...rows.map(() => 1), 1] : [...rows.map(r => table[r][c] - table[r][cols[0]]), 0]));
  for (let i = 0; i < rows.length; i++) {
    const pivot = a.reduce((b, row, r) => (r >= i && Math.abs(row[i]) > Math.abs(a[b][i]) ? r : b), i);
    [a[i], a[pivot]] = [a[pivot], a[i]];
    if (Math.abs(a[i][i]) < 1e-12) return undefined;
    a[i] = a[i].map(x => x / a[i][i]);
    for (let r = 0; r < a.length; r++) if (r !== i) a[r] = a[r].map((x, c) => x - a[r][i] * a[i][c]);
  }
  const p = a.map(row => row[row.length - 1]);
  return p.every(x => x >= -1e-9) ? p.map(x => Math.max(0, x)) : undefined;
}
