import { CardInstance, GameState, getCardDefinition, getCardScript } from '../core';
import { certainInArchives, certainInHand, hiddenFromRunner, iceAtPosition } from '../core/engine/helpers';
import { certainRdMarks } from '../core/engine/rdKnowledge';
import { CARDS } from './cards';
import { unseenByName } from './hiddenPool';
import { corpRezzes, iceMayFlatline } from './iceCosts';
import { NOTHING, type RunOptions } from './runs';
import { runWorth, runWorthInBudget } from './runner/read';
import { withCorpCardCopies } from './runnerReply';
import { asRezzed } from './subroutineCosts';
import { planGuess } from './testPlan';

/**
 * The deciding Runner's guess at facedown ice from the cards it saw in HQ before the ice went down (corp.iceFromHq, the
 * engine's record: what the Runner surely knew of HQ then; rules 10.2.3a, 10.2.2b, 1.12.3).
 *
 * The one owner of the guess. It is put on a copy of the board, and the Runner's whole decision is asked there (runnerAI.ts),
 * so no price of ice has a second reading. A guess counts only as good news: where the run it makes cheaper is worth more
 * with it. Nothing here reads which card the ice really is: a wrong guess changes places with a hidden card of its code.
 */

/** The guessed code by the ice's instance id. */
export type IceGuesses = ReadonlyMap<string, string>;
/** The guesses that counted at the last decision outside a run, by server (empty: none there did); what a run goes on with. */
export type GuessMemory = Map<string, IceGuesses>;

const isIce = (code: string) => getCardDefinition(code).type_code === 'ice';
const rezCost = (code: string) => getCardDefinition(code).cost ?? 0;
const tally = (codes: readonly string[]) => {
  const n = new Map<string, number>();
  for (const code of codes) n.set(code, (n.get(code) ?? 0) + 1);
  return n;
};
const facedownIce = (state: GameState): CardInstance[] => Object.values(state.corp.servers).flatMap(sv => sv.ice.filter(hiddenFromRunner));

/**
 * The likeliest card of each recorded ice, where it is likelier than every other ice together. An unseen code weighs the
 * copies the Runner surely saw in HQ (no more than are still unseen), and its share of the HQ cards it could not name; only
 * a code the record names is ever the guess.
 * The surest guess first, never more copies of a code than are unseen; none for the ice being approached, which the Corp
 * is about to rez or not.
 */
export function guessIce(state: GameState): IceGuesses {
  const guesses = new Map<string, string>();
  const records = state.corp.iceFromHq;
  if (!records) return guesses;
  const unseen = unseenByName(state);
  const copies = tally(unseen);
  const met = state.activeRun?.isSuccessful ? undefined : iceAtPosition(state)?.instanceId;
  const best: { id: string; code: string; chance: number }[] = [];
  for (const { instanceId: id } of facedownIce(state)) {
    const record = records[id];
    if (!record || id === met) continue;
    const sure = new Map(record.sure);
    let all = 0;
    let top = { code: '', weight: 0 };
    for (const [code, n] of copies) {
      if (!isIce(code)) continue;
      const weight = Math.min(n, sure.get(code) ?? 0) + (record.unknown * n) / unseen.length;
      all += weight;
      if (weight > top.weight) top = { code, weight };
    }
    // More than half: at exactly half two codes would tie, and the pool's own order, which is hidden, would pick
    if (sure.has(top.code) && 2 * top.weight > all + NOTHING) best.push({ id, code: top.code, chance: top.weight / all });
  }
  for (const { id, code } of best.sort((a, b) => b.chance - a.chance)) {
    const left = copies.get(code)!;
    if (left === 0) continue;
    copies.set(code, left - 1);
    guesses.set(id, code);
  }
  return guesses;
}

/**
 * Writes the guesses on `board`, a copy of `state` (what the Runner knows is read on `state`: a board is never changed after
 * the AI reads it), each card taken from a hidden place that can spare it, where the real one goes:
 * not a card the Runner surely knows is in HQ or facedown Archives, nor one it knows the place of in R&D. False where a
 * guess finds none.
 */
function place(state: GameState, board: GameState, guesses: IceGuesses): boolean {
  const { corp } = board;
  const ice = facedownIce(board);
  const marked = new Set(certainRdMarks(state).map(e => e.id));
  const none = new Map<string, number>();
  const zones = [
    { cards: corp.rd.filter(c => !marked.has(c.instanceId)), sure: none },
    { cards: corp.hq, sure: new Map(certainInHand(state, 'corp')) },
    { cards: corp.archives.faceDown, sure: new Map(certainInArchives(state)) },
    { cards: ice, sure: none },
  ];
  for (const card of ice) {
    const code = guesses.get(card.instanceId);
    if (!code || card.cardCode === code) continue;
    const spare = zones
      .filter(z => z.cards.filter(c => c.cardCode === code).length > (z.sure.get(code) ?? 0))
      .flatMap(z => z.cards)
      .find(c => c.cardCode === code && guesses.get(c.instanceId) !== code);
    if (!spare) return false;
    spare.cardCode = card.cardCode;
    card.cardCode = code;
  }
  return true;
}

/** Whether rezzing `code` in a run does something of its own (Anemone, Ping): shown known and facedown, so the walk charges the rez. */
const actsAtRez = (code: string): boolean => !!CARDS[code]?.holdFacts?.rezDuringRun || !!getCardScript(code)?.ice?.onRezDuringRunOnServer;

/**
 * `state` with the guesses on it: rezzed where the Corp can pay for them, the outermost first, its credits running down a
 * server; else known and facedown. Null where they can't be placed.
 */
function withGuesses(state: GameState, guesses: IceGuesses): GameState | null {
  const board = withCorpCardCopies(state);
  if (!place(state, board, guesses)) return null;
  for (const server of Object.values(board.corp.servers)) {
    let spent = 0;
    for (let i = server.ice.length - 1; i >= 0; i--) {
      const ice = server.ice[i];
      if (!guesses.has(ice.instanceId)) continue;
      const cost = rezCost(ice.cardCode);
      const pays = corpRezzes(state, cost + spent);
      if (pays) spent += cost;
      server.ice[i] = pays && !actsAtRez(ice.cardCode) ? asRezzed(state, ice) : { ...ice, runnerKnows: true };
    }
  }
  return board;
}

/**
 * The board the deciding Runner decides on: `state` itself where no guess counts. A server's guesses are dropped together
 * where the ice ahead there could flatline the Runner at its worst (iceMayFlatline), and count only where a run there is
 * worth more with them. That is settled as the run begins and kept until it ends (`memory`), the same guesses only: a guess
 * that turned on inside a run would change what stopping is worth, not the run. A run found under way, such as after a
 * reload, gets no guess until it ends.
 */
export function guessedIceBoard(state: GameState, options: RunOptions, memory: GuessMemory): GameState {
  const guesses = guessIce(state);
  const counted = new Map<string, string>();
  for (const server of Object.values(state.corp.servers)) {
    const here = new Map(server.ice.flatMap(c => (guesses.has(c.instanceId) ? [[c.instanceId, guesses.get(c.instanceId)!] as const] : [])));
    const safe = here.size > 0 && !iceMayFlatline(state, server.id);
    if (!state.activeRun) memory.set(server.id, safe && worthMore(state, server.id, here, options) ? here : new Map());
    const good = memory.get(server.id);
    if (safe && [...here].every(([id, code]) => good?.get(id) === code)) for (const [id, code] of here) counted.set(id, code);
  }
  return (counted.size > 0 && withGuesses(state, counted)) || state;
}
/**
 * Whether a run on `server` is worth more with its guesses than without. Not where the walk passes its budget on the
 * guessed board: the whole decision would be asked there again and again, for most of a minute on four ice.
 */
function worthMore(state: GameState, server: string, guesses: IceGuesses, options: RunOptions): boolean {
  const board = withGuesses(state, guesses);
  const worth = board && runWorthInBudget(board, server, options);
  return worth !== null && worth > runWorth(state, server, options) + NOTHING;
}

/**
 * For the test plan's `guess`: every guess on `state`, whether or not it makes a run worth more by itself; a server's are
 * dropped where the ice ahead could flatline the Runner, as in guessedIceBoard.
 */
planGuess.board = state => {
  const guesses = guessIce(state);
  if (!guesses.size) return state;
  const safe = new Map(Object.values(state.corp.servers).flatMap(sv => (sv.ice.some(c => guesses.has(c.instanceId)) && !iceMayFlatline(state, sv.id) ? sv.ice.flatMap(c => (guesses.has(c.instanceId) ? [[c.instanceId, guesses.get(c.instanceId)!] as const] : [])) : [])));
  return (safe.size > 0 && withGuesses(state, safe)) || state;
};

/** Decisions asked on a guessed board, and those whose answer the real board refused (asked again there), for the scripts. */
export const iceGuessCounts = { asked: 0, refused: 0 };
