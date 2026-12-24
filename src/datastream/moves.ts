/**
 * Our AI's move as the one option Datastream offers for it. A move that fits no offered option, or more than one, is
 * never sent: optionFor says why, and the bridge falls back (fallback.ts).
 */
import { findCardAnywhere, getCardScript, iceSubroutines, encounteredIce, cardDef, type GameAction, type GameState, type Prompt } from '../core';
import { optionPayable } from '../core/engine/cardEffects';
import { offeredCandidates } from '../core/engine/helpers';
import { CannotTranslate } from './board';
import { ourCard } from './cards';
import { declines, does, WORDS, type DsOption, type DsPrompt } from './page';

const stop = (why: string): never => {
  throw new CannotTranslate(why);
};
const { labels, kinds } = WORDS;

/** The page's ids of our cards (Board.ids turned around). */
const pageIds = (ids: Record<string, string>, instanceId: string): string[] => Object.keys(ids).filter(oid => ids[oid] === instanceId);

/** Where an option goes, as our server id ('new' for a new remote). */
function targetOf(option: DsOption): string | null {
  const t = option.target;
  if (!t) return null;
  if (t.kind === 'new_remote') return 'new';
  return t.kind === 'remote' ? `remote-${t.server}` : t.kind;
}

const words = (text: string): string[] => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? [];

/** How alike two texts are, 0 to 1, by the words they share (a word said twice counts twice). */
function alike(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  const total = x.length + y.length;
  const shared = x.filter(w => y.includes(w) && y.splice(y.indexOf(w), 1)).length;
  return total === 0 ? 0 : (2 * shared) / total;
}

/** The one option whose label is most like `text`; undefined when none is, or two different ones are alike. */
function closest(options: DsOption[], text: string): DsOption | undefined {
  const scored = options.map(o => ({ o, n: alike(o.label, text) })).sort((a, b) => b.n - a.n);
  if (!scored.length || scored[0].n === 0 || (scored[0].n === scored[1]?.n && scored[0].o.label !== scored[1].o.label)) return undefined;
  return scored[0].o;
}

/** The options that could be this move. */
function candidates(state: GameState, action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption[] {
  const about = (instanceId: string) => {
    const oids = pageIds(ids, instanceId);
    return (o: DsOption) => !!o.card_oid && oids.includes(o.card_oid);
  };
  const of = (category: DsOption['category'], ...tests: ((o: DsOption) => boolean)[]) => prompt.options.filter(o => o.category === category && tests.every(t => t(o)));
  const is = (what: Parameters<typeof does>[1]) => (o: DsOption) => does(o, what);
  const isNot = (what: Parameters<typeof does>[1]) => (o: DsOption) => !does(o, what);
  const noCard = (o: DsOption) => !o.card_oid;
  switch (action.type) {
    case 'GAIN_CREDIT':
      return of('basic', noCard, is('credit'), isNot('draw'), isNot('tag'));
    case 'DRAW_CARD':
      return of('basic', noCard, is('draw'));
    case 'REMOVE_TAG':
      return of('basic', noCard, is('tag'));
    case 'TRASH_RESOURCE':
      return of('basic', about(action.cardInstanceId));
    case 'PURGE_VIRUS':
      return of('board', noCard, is('purge'));
    case 'ADVANCE_CARD':
      return of('board', about(action.cardInstanceId), is('advance'));
    case 'SCORE_AGENDA':
      return of('board', about(action.cardInstanceId), is('score'));
    case 'REZ_CARD':
      return of('board', about(action.cardInstanceId), is('rez'));
    case 'INITIATE_RUN':
      return of('run', o => targetOf(o) === action.targetServerId);
    case 'PLAY_OPERATION_OR_EVENT':
      return of('card', about(action.cardInstanceId));
    case 'INSTALL_CARD': {
      const to = action.asNewRemote ? 'new' : (action.targetServerId ?? null);
      return of('card', about(action.cardInstanceId), o => to === null || targetOf(o) === to, o => labels.faceup.test(o.label) === !!action.faceUp);
    }
    case 'BOOST_BREAKER':
      return of('ability', about(action.breakerInstanceId), is('boost'), isNot('breaks'));
    case 'BREAK_SUBROUTINE':
    case 'BIOROID_BREAK': {
      const ice = encounteredIce(state);
      const card = action.type === 'BREAK_SUBROUTINE' ? action.breakerInstanceId : ice?.instanceId;
      const breaks = card ? of('ability', about(card), is('breaks')) : [];
      if (breaks.length < 2 || !ice) return breaks;
      // One option for each subroutine: the first of the ones we break (the AI is asked again for the rest)
      const first = action.type === 'BREAK_SUBROUTINE' ? action.subroutineIndices[0] : action.subroutineIndex;
      const best = closest(breaks, `subroutine ${first + 1} ${iceSubroutines(state, ice)[first]?.label ?? ''}`);
      return best ? [best] : breaks;
    }
    case 'USE_ABILITY': {
      const uses = of('ability', about(action.cardInstanceId), o => !o.verb || o.verb === WORDS.verbs.paid);
      const card = findCardAnywhere(state, action.cardInstanceId);
      const best = uses.length > 1 && card ? closest(uses, getCardScript(card.cardCode)?.abilities?.[action.abilityIndex]?.label ?? '') : undefined;
      return best ? [best] : uses;
    }
    case 'JACK_OUT':
    case 'CONTINUE_RUN':
      if (prompt.kind === kinds.jackOut) return prompt.options.filter(o => does(o, 'jackOut') === (action.type === 'JACK_OUT') && !(action.type === 'CONTINUE_RUN' && o.category === 'pass' && prompt.options.length > 2));
      // Jacking out is asked once this window has closed (rules 6.9.4b, c)
      return passes(prompt);
    case 'PASS':
    case 'END_TURN':
    case 'START_TURN':
      return passes(prompt);
    case 'RESOLVE_PROMPT':
      return answers(state, action.choice, prompt, ids);
    default:
      return [];
  }
}

/** The plain pass, not one of the passes that go on past this window. */
function passes(prompt: DsPrompt): DsOption[] {
  const all = prompt.options.filter(o => o.category === 'pass');
  const plain = all.filter(o => o.id === 'pass');
  return plain.length === 1 ? plain : all;
}

function answers(state: GameState, choice: Extract<GameAction, { type: 'RESOLVE_PROMPT' }>['choice'], prompt: DsPrompt, ids: Record<string, string>): DsOption[] {
  const { options } = prompt;
  const asked = state.pendingPrompts[0];
  switch (choice.kind) {
    case 'mulligan':
      return options.filter(o => does(o, 'mulligan') === choice.mulligan);
    case 'access_trash': {
      if (choice.alternativeId) {
        const source = choice.alternativeId;
        const direct = options.filter(o => o.card_oid && ids[o.card_oid] === source);
        const card = findCardAnywhere(state, source);
        return direct.length ? direct : card ? options.filter(o => o.label.includes(cardDef(card).title)) : [];
      }
      const no = options.filter(declines);
      if (!choice.trash) return no;
      // The basic trash: not one of our cards' own ways to trash it
      const others = asked?.kind === 'access_trash' ? (asked.alternatives ?? []).flatMap(a => findCardAnywhere(state, a.id) ?? []).map(c => cardDef(c).title) : [];
      return options.filter(o => !no.includes(o) && does(o, 'trash') && !others.some(t => o.label.includes(t)));
    }
    case 'access_order': {
      // Built from the page's own options, in their order (board.ts)
      const at = asked?.kind === 'access_order' ? asked.options.findIndex(o => o.id === choice.optionId) : -1;
      return options[at] ? [options[at]] : [];
    }
    case 'effect_choice': {
      const pair = asked && paired(state, asked, prompt, ids);
      const option = pair?.get(choice.optionId);
      return option ? [option] : [];
    }
    case 'discard':
    case 'effect_cards': {
      if (choice.cardInstanceIds.length === 0) return options.filter(o => !o.card_oid && !o.cards?.length && declines(o));
      // All of them at once where that is offered, else the first (the bridge sends the rest one at a time)
      const want = new Set(choice.cardInstanceIds);
      const whole = options.filter(o => o.cards?.length === want.size && o.cards.every(oid => want.has(ids[oid])));
      if (whole.length) return whole.slice(0, 1);
      const pair = asked && paired(state, asked, prompt, ids);
      const option = pair?.get(choice.cardInstanceIds[0]);
      return option ? [option] : [];
    }
  }
}

/** The option of the page's for each option or card of our question; null unless every one of ours has its own. */
export function paired(state: GameState, asked: Prompt, prompt: DsPrompt, ids: Record<string, string>): Map<string, DsOption> | null {
  const pairs = new Map<string, DsOption>();
  const free = new Set(prompt.options);
  const take = (id: string, option: DsOption | undefined): boolean => {
    if (!option || !free.delete(option)) return false;
    pairs.set(id, option);
    return true;
  };
  if (asked.kind === 'effect_choice') {
    const open = asked.options.filter(o => optionPayable(state, asked.side, o));
    if (open.length !== prompt.options.length) return null;
    // Exact labels first, then the closest words, each option once
    const left = open.filter(o => !take(o.id, prompt.options.find(p => free.has(p) && p.label === o.label)));
    return left.every(o => take(o.id, closest([...free], o.label))) ? pairs : null;
  }
  const cards = asked.kind === 'effect_cards' ? offeredCandidates(state, asked.candidateIds, asked.source.data) : asked.kind === 'discard' ? (asked.side === 'corp' ? state.corp.hq : state.runner.grip).map(c => c.instanceId) : null;
  if (!cards) return null;
  const byName: string[] = [];
  for (const id of cards) if (!take(id, prompt.options.find(o => free.has(o) && o.card_oid && ids[o.card_oid] === id))) byName.push(id);
  // Cards found in a deck have no place of their own on the page: any copy of the same card will do
  for (const id of byName) {
    const code = findCardAnywhere(state, id)?.cardCode;
    if (!take(id, prompt.options.find(o => free.has(o) && !(o.card_oid && ids[o.card_oid]) && (o.card_id || o.card_title) && ourCard({ card_id: o.card_id, title: o.card_title })?.code === code))) return null;
  }
  // Where the page names the asker, it is the same question even if it also offers cards our engine leaves out as
  // pointless (a counter on ice nothing can use it on)
  const asker = asked.kind === 'effect_cards' && prompt.asked_by?.title ? ourCard({ title: prompt.asked_by.title })?.code : undefined;
  const named = asker !== undefined && asked.kind === 'effect_cards' && asked.source.cardCode === asker;
  return !(named && pairs.size > 0) && [...free].some(o => o.card_oid || o.card_id) ? null : pairs;
}

/** The offered option that is this move. Throws CannotTranslate when there is not exactly one. */
export function optionFor(state: GameState, action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption {
  const found = candidates(state, action, prompt, ids);
  if (found.length !== 1) stop(`${found.length ? `${found.length} options fit` : 'no option fits'} our move ${action.type}`);
  return found[0];
}

/** The answer to "where does it go?" (choose_host, choose_ice, choose_server) for a move already chosen. */
export function placeFor(action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption {
  const host = action.type === 'INSTALL_CARD' ? action.hostInstanceId : undefined;
  const server = action.type === 'INSTALL_CARD' ? (action.asNewRemote ? 'new' : action.targetServerId) : action.type === 'INITIATE_RUN' ? action.targetServerId : undefined;
  const found = prompt.options.filter(o => (host ? !!o.card_oid && ids[o.card_oid] === host : !!server && targetOf(o) === server));
  return found.length === 1 ? found[0] : stop(`where ${action.type} goes is not clear`);
}

/** What an install already chosen trashes to make room, one answer at a time: the next card it names, else "no more". */
export function roomFor(action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption {
  const answer = action.type === 'RESOLVE_PROMPT' && 'trashFirst' in action.choice ? action.choice.trashFirst : undefined;
  const trashes = (action.type === 'INSTALL_CARD' ? action.trashFirst : answer) ?? [];
  const next = prompt.options.find(o => o.card_oid && trashes.includes(ids[o.card_oid]));
  return next ?? prompt.options.find(declines) ?? stop(`what ${action.type} trashes to make room is not clear`);
}
