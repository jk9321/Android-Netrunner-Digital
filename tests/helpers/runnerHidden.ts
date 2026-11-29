import { CardInstance, GameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';

/**
 * R-C1 W1 rule 4 (brief rc1-w1-runner-question.md rev 1, M8 and M9): the two hidden-information harnesses the Runner's
 * reading is tested with, written before the reading (W1 pre-work) and checked here on today's Runner price. Rule
 * 10.2.2a: HQ, R&D and its order, facedown Archives and facedown installed cards are hidden from the Runner.
 *
 *  - `permuteUnseen` (the swap test, M8): a permutation of the unseen pool ON THE TRUE BOARD, before the Runner's view is
 *    dealt: card codes swapped on fixed instances (the ids, the board and what the Runner has seen stay put), an
 *    installed slot only ever given a card it could hold (a facedown ice an ice, a facedown root card a non-ice; rule
 *    4.6.6d, e), so the unseen multiset is the same and nothing the Runner can know moves.
 *  - `poisonHidden` (M9): every installed Corp card hidden from the Runner (`hiddenFromRunner`, M1's one predicate)
 *    recoded to a code whose lookup throws, so a read of its identity on a dealt view fails loudly.
 */
export const POISON = 'w1-poison';

/** The Corp cards whose identity the Runner does not know, by the slot kind a swap must keep. */
export function unseenSlots(s: GameState): { ice: CardInstance[]; root: CardInstance[]; hand: CardInstance[] } {
  const known = new Set([...(s.corp.knownToRunner ?? []), ...(s.corp.archKnownToRunner ?? []), ...(s.corp.rdKnownToRunner ?? [])].map(k => k.id));
  const servers = Object.values(s.corp.servers);
  const hand = [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceDown].filter(c => !known.has(c.instanceId));
  return {
    ice: servers.flatMap(v => v.ice.filter(hiddenFromRunner)),
    root: servers.flatMap(v => v.root.filter(c => hiddenFromRunner(c) && !(s.corp.rootUpgradesKnownToRunner ?? []).includes(c.instanceId))),
    hand,
  };
}

const isIce = (code: string) => getCardDefinition(code).type_code === 'ice';

/** A small seeded generator (mulberry32), so a failing permutation can be replayed by its seed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A copy of `s` with the unseen pool permuted (seeded): the facedown ice and the unseen ice of HQ, R&D and facedown
 * Archives shuffled together; the facedown root cards and the unseen non-ice shuffled together. Returns the copy and the
 * number of instances whose code changed (0 when the board has nothing to permute).
 */
export function permuteUnseen(s: GameState, seed: number): { state: GameState; moved: number } {
  const t = structuredClone(s);
  const slots = unseenSlots(t);
  const rnd = seeded(seed);
  let moved = 0;
  const shuffle = (cards: CardInstance[]) => {
    const codes = cards.map(c => c.cardCode);
    for (let i = codes.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [codes[i], codes[j]] = [codes[j], codes[i]];
    }
    cards.forEach((c, i) => {
      if (c.cardCode !== codes[i]) moved++;
      c.cardCode = codes[i];
    });
  };
  shuffle([...slots.ice, ...slots.hand.filter(c => isIce(c.cardCode))]);
  shuffle([...slots.root, ...slots.hand.filter(c => !isIce(c.cardCode))]);
  return { state: t, moved };
}

/** A copy of `view` with every installed Corp card hidden from the Runner recoded to POISON (its lookup throws). */
export function poisonHidden(view: GameState): { state: GameState; poisoned: string[] } {
  const t = structuredClone(view);
  const poisoned: string[] = [];
  for (const v of Object.values(t.corp.servers))
    for (const c of [...v.ice, ...v.root])
      if (hiddenFromRunner(c)) {
        c.cardCode = POISON;
        poisoned.push(c.instanceId);
      }
  return { state: t, poisoned };
}

/** The multiset of codes in a list of cards, sorted (for "the unseen pool is the same"). */
export const codesOf = (cards: CardInstance[]): string[] => cards.map(c => c.cardCode).sort();
