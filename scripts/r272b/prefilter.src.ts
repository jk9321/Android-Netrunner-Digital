// R-272b step 0 prototype (measurement only; copied into a patched tree by scripts/r272b/step0.ts, never in src).
// The one-step price per answer of a pick prompt, from owners the AI already has. No new number.
import { CardInstance, GameAction, GameState, Prompt, cardDef, findCardAnywhere } from '../core';
import { heldWorth, playedWorth } from './handValues';
import { P } from './pricing';
import { K } from './params';

const CORP_INSTALL_PICK = new Set(['Ablative Barrier:pick', 'Drafter:pick', 'Scatter Field:pick', 'Mercia B4LL4RD:pick']);
const CORP_TO_HQ = new Set(['Drafter:hq', 'The Basalt Spire:archives']);

export type Family = { fam: string; owner: string | null };

export function family(state: GameState, prompt: Prompt, options: GameAction[]): Family {
  const src = 'source' in prompt ? prompt.source : undefined;
  let title = src?.cardCode ?? prompt.kind;
  try {
    if (src) title = cardDef({ cardCode: src.cardCode } as CardInstance).title;
  } catch {
    // keep the code
  }
  const key = `${title}:${src?.step ?? ''}`;
  if (prompt.side === 'runner' && prompt.kind === 'effect_cards' && src?.data?.install) {
    const trash = options.some(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && (a.choice.trashFirst?.length ?? 0) > 0);
    const muse = title === 'Muse';
    return { fam: muse ? (trash ? 'Muse trash-first' : 'Muse plain') : trash ? `R install trash-first (${title})` : `R install (${title})`, owner: 'playedWorth' };
  }
  if (prompt.side === 'corp' && prompt.kind === 'effect_cards' && CORP_INSTALL_PICK.has(key)) return { fam: `C install pick (${title})`, owner: 'playedWorth' };
  if (prompt.side === 'corp' && prompt.kind === 'effect_cards' && CORP_TO_HQ.has(key)) return { fam: `C to HQ (${title})`, owner: 'heldWorth' };
  return { fam: `${prompt.side === 'runner' ? 'R' : 'C'} ${prompt.kind} ${key}`, owner: null };
}

const ids = (a: GameAction): { cards: string[]; trash: string[] } =>
  a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? { cards: a.choice.cardInstanceIds, trash: a.choice.trashFirst ?? [] } : { cards: [], trash: [] };

/** The board with these installed programs gone (hosted cards with them). */
function without(state: GameState, gone: string[]): GameState {
  if (!gone.length) return state;
  const g = new Set(gone);
  const rig = state.runner.rig;
  return { ...state, runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(c => !g.has(c.instanceId) && !(c.hostedOnId && g.has(c.hostedOnId))) } } } as GameState;
}

/**
 * Per answer: [vA, vB]. vA: what the board gains, by the played-worth owner (its own click given back: an effect install
 * takes none), less each trashed program's worth by the same owner (on the board without it, its cost and click given
 * back: what it adds). vB: vA less the held worth of a card that leaves the hand. A decline is 0.
 */
export function prefilter(state: GameState, prompt: Prompt, options: GameAction[], owner: string): [number, number][] {
  const click = P(K.click);
  const boards = new Map<string, GameState>();
  const board = (t: string[]) => {
    const k = [...t].sort().join(',');
    let b = boards.get(k);
    if (!b) boards.set(k, (b = without(state, t)));
    return b;
  };
  const trashed = new Map<string, number>();
  const trashWorth = (id: string) => {
    let w = trashed.get(id);
    if (w === undefined) {
      const c = state.runner.rig.programs.find(p => p.instanceId === id);
      w = c ? playedWorth(board([id]), c) + (cardDef(c).cost ?? 0) + click : 0;
      trashed.set(id, w);
    }
    return w;
  };
  const side = prompt.side;
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  return options.map(a => {
    const { cards, trash } = ids(a);
    const card = cards[0] ? findCardAnywhere(state, cards[0]) : undefined;
    if (!card) return [0, 0];
    if (owner === 'heldWorth') return [heldWorth(state, card, side), heldWorth(state, card, side)];
    const gain = playedWorth(board(trash), card) + click - trash.reduce((n, t) => n + trashWorth(t), 0);
    const leaves = hand.some(c => c.instanceId === card.instanceId) ? heldWorth(state, card, side) : 0;
    return [gain, gain - leaves];
  });
}

/** Zone tag of a named card, for the play key: copies of one card in one zone are one play. */
function zoneOf(state: GameState, id: string): string {
  const r = state.runner;
  // A grip card by instance: copies can differ in what the hand's pricing knows of them (seen or a look-ahead draw)
  if (r.stack.some(c => c.instanceId === id)) return 's';
  if (r.heap.some(c => c.instanceId === id)) return 'h';
  return id;
}

/**
 * Two-stage plan for a Runner install pick in look-ahead: `unique` the first answer of each distinct play (card codes and
 * zones, trashed programs' codes); `stage1` per distinct card the answer whose trash loses least by the owner (and every
 * decline); `byCard` the distinct answers of each card. Null for any other prompt.
 */
export function stagePlan(state: GameState, prompt: Prompt, options: GameAction[], perCard = 1, byTrash = 0): { unique: number[]; stage1: number[]; byCard: Map<string, number[]>; cardOf: string[] } | null {
  if (prompt.side !== 'runner' || prompt.kind !== 'effect_cards' || !('source' in prompt) || !prompt.source.data?.install) return null;
  const code = (id: string) => findCardAnywhere(state, id)?.cardCode ?? id;
  const cardOf = options.map(a => ids(a).cards.map(id => `${code(id)}@${zoneOf(state, id)}`).sort().join('+'));
  // Trashed programs by instance: installed copies differ (counters, hosted cards)
  const playOf = options.map((a, i) => `${cardOf[i]}|${[...ids(a).trash].sort().join(',')}`);
  const seen = new Set<string>();
  const unique: number[] = [];
  playOf.forEach((p, i) => {
    if (!seen.has(p)) {
      seen.add(p);
      unique.push(i);
    }
  });
  const byCard = new Map<string, number[]>();
  for (const i of unique) {
    const list = byCard.get(cardOf[i]) ?? [];
    list.push(i);
    byCard.set(cardOf[i], list);
  }
  const pre = prefilter(state, prompt, options, 'playedWorth');
  const byPre = (list: number[]) => [...list].sort((a, b) => pre[b][0] - pre[a][0] || a - b);
  const first = new Set<number>();
  for (const [card, list] of byCard) for (const i of card === '' ? list : byPre(list).slice(0, perCard)) first.add(i);
  if (byTrash > 0) {
    const byT = new Map<string, number[]>();
    for (const i of unique) {
      if (cardOf[i] === '') continue;
      const t = [...ids(options[i]).trash].sort().join(',');
      byT.set(t, [...(byT.get(t) ?? []), i]);
    }
    for (const list of byT.values()) for (const i of byPre(list).slice(0, byTrash)) first.add(i);
  }
  const stage1 = [...first];
  return { unique, stage1: stage1.sort((a, b) => a - b), byCard, cardOf };
}
