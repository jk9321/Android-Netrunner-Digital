/**
 * Our AI's move as the one option Datastream offers for it. A move that fits no offered option, or more than one, is
 * never sent: optionFor says why, and the bridge falls back (fallback.ts).
 */
import { activePrompt, findCardAnywhere, getCardScript, iceSubroutines, encounteredIce, cardDef, getCardDefinition, type GameAction, type GameState, type Prompt } from '../core';
import { optionPayable } from '../core/engine/cardEffects';
import { offeredCandidates } from '../core/engine/helpers';
import { ABILITY_ORDER_STEP } from '../core/engine/triggers';
import { NOTHING_QUALIFIES_STEP } from '../core/scripts/types';
import { CannotTranslate } from './board';
import { ourCard } from './cards';
import { asksAmount, declines, does, isReaction, WORDS, type DsOption, type DsPrompt } from './page';

const stop = (why: string): never => {
  throw new CannotTranslate(why);
};
const { labels, kinds } = WORDS;

/** The page's ids of our cards (Board.ids turned around). */
const pageIds = (ids: Record<string, string>, instanceId: string): string[] => Object.keys(ids).filter(oid => ids[oid] === instanceId);

/** Where an option goes, as our server id ('new' for a new remote). */
export function targetOf(option: DsOption): string | null {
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
      return of('card', about(action.cardInstanceId), o => to === null || targetOf(o) === to, o => labels.faceup.test(o.label) === !!action.faceUp || onlyFaceup(state, action.cardInstanceId));
    }
    case 'BOOST_BREAKER':
      return of('ability', about(action.breakerInstanceId), is('boost'), isNot('breaks'));
    case 'BREAK_SUBROUTINE':
    case 'BIOROID_BREAK': {
      const ice = encounteredIce(state);
      const card = action.type === 'BREAK_SUBROUTINE' ? action.breakerInstanceId : ice?.instanceId;
      // Trashing the breaker to break is another ability, a USE_ABILITY of ours (Revolver)
      const [cost, broken] = [(o: DsOption) => o.label.split(labels.toBreak)[0], (o: DsOption) => o.label.split(labels.toBreak).at(-1)];
      const all = card ? of('ability', about(card), o => does(o, 'breaks') || o.verb === WORDS.verbs.selfBreak, o => !does(o, 'breaks') || !labels.trash.test(cost(o))) : [];
      // Two abilities that break the same: the cheaper one, as our engine takes
      const price = (o: DsOption) => Number(cost(o).match(labels.costs)?.[0] ?? 0);
      const breaks = [...all].sort((a, b) => price(a) - price(b)).filter((o, _, list) => !list.some(p => broken(p) === broken(o) && price(p) < price(o)));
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

/** Whether this card can't be installed any other way than faceup: the page then has nothing to say about it. */
const onlyFaceup = (state: GameState, instanceId: string): boolean => !!getCardScript(findCardAnywhere(state, instanceId)?.cardCode ?? '')?.installFaceUpOnly;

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

/** Our option that says no. */
const saysNo = (o: { id: string; label: string }): boolean => o.id === 'no' || labels.ourDecline.test(o.label);

/** The option of a reaction window that is this card's: its label starts with the card's title, an identity's without its subtitle. */
export const triggerOf = (options: DsOption[], card: string, about = card): DsOption | undefined => {
  const names = [card, card.split(': ')[0]].map(t => words(t).join());
  const its = options.filter(o => (o.verb === WORDS.verbs.trigger || o.verb === WORDS.verbs.paid) && names.includes(words(o.label.split(': ')[0]).join()));
  // A card with two abilities in the window: the one its question is about
  return its.length > 1 ? (closest(its, about) ?? its[0]) : its[0];
};

const amount = (label: string): number => Number(/\d+/.exec(label)?.[0] ?? 0);

/**
 * The page asks first whether to use the card at all, where our question already holds the answer: every way we could
 * use it is the page's one yes (the rest of our answer goes to its next questions, Bridge.goesOn).
 */
function gate(asked: Prompt, prompt: DsPrompt): { yes: DsOption; no: DsOption } | null {
  if (asked.kind !== 'effect_choice' && asked.kind !== 'effect_cards') return null;
  const no = prompt.options.filter(declines);
  if (no.length !== 1) return null;
  // Asked although nothing qualifies
  if (asked.source.step === NOTHING_QUALIFIES_STEP) return { yes: no[0], no: no[0] };
  const { title } = getCardDefinition(asked.source.cardCode);
  const uses = isReaction(prompt) ? [triggerOf(prompt.options, title, asked.message)] : prompt.options.filter(o => !declines(o));
  const itself = isReaction(prompt) || prompt.kind === WORDS.stealing || ((asked.kind === 'effect_cards' || asked.options.some(saysNo)) && (asked.kind === 'effect_choice' || !uses[0]?.card_oid) && !!prompt.asked_by?.title && ourCard({ title: prompt.asked_by.title })?.code === asked.source.cardCode);
  // An agenda stolen by giving up one of several cards: which one is our next answer (Bridge.placedFirst)
  const several = prompt.kind === WORDS.stealing && uses.every(o => o?.card_oid);
  return (uses.length === 1 || several) && uses[0] && itself ? { yes: uses[0], no: no[0] } : null;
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
  // The card on top of a deck is chance: the same question about another card is not this one
  const top = 'source' in asked && !isReaction(prompt) ? labels.onTop.exec(asked.message)?.[1] : undefined;
  if (top && !prompt.options.some(o => o.label.includes(top))) return null;
  const one = gate(asked, prompt);
  // Which of our cards goes first: the window lists the same cards
  if (asked.kind === 'effect_choice' && asked.source.step === ABILITY_ORDER_STEP) {
    if (!isReaction(prompt)) return null;
    return asked.options.every(o => take(o.id, triggerOf([...free], getCardDefinition(findCardAnywhere(state, o.id)!.cardCode).title))) ? pairs : null;
  }
  if (asked.kind === 'effect_choice') {
    const payable = asked.options.filter(o => optionPayable(state, asked.side, o));
    // A page that asked first whether to use the card has no "no" left here
    const settled = !isReaction(prompt) && !!prompt.asked_by && !prompt.options.some(declines) && payable.filter(o => !saysNo(o)).length === prompt.options.length;
    const open = settled ? payable.filter(o => !saysNo(o)) : payable;
    if (one) return new Map(open.map(o => [o.id, saysNo(o) ? one.no : one.yes]));
    if (isReaction(prompt)) return null;
    if (asksAmount(prompt)) return open.every(o => take(o.id, prompt.options.find(p => !p.card_oid && amount(p.label) === amount(o.label)))) ? pairs : null;
    if (prompt.options.some(p => p.target)) {
      for (const o of open) take(o.id, prompt.options.find(p => (saysNo(o) ? declines(p) : targetOf(p) === o.id)));
      return pairs.size > 0 ? pairs : null;
    }
    // Doing all of them is one answer of ours, and one of the page's for each order
    const all = prompt.options.filter(o => labels.all.test(o.label));
    for (const o of all.slice(1)) free.delete(o);
    // Our answer names the amount too, which the page asks next
    if (open.length > free.size && free.size > 1) {
      const near = open.map(o => [o.id, closest([...free], o.label)] as const);
      return near.every(([, p]) => p) && new Set(near.map(([, p]) => p)).size === free.size ? new Map(near as [string, DsOption][]) : null;
    }
    if (open.length !== free.size) return null;
    // Exact labels first, then the closest words, each option once
    const left = open.filter(o => !take(o.id, prompt.options.find(p => free.has(p) && (p.label === o.label || (saysNo(o) && declines(p))))));
    const last = left.length === 1 ? [...free][0] : undefined;
    if (last && (labels.all.test(last.label) || alike(last.label, left[0].label) > 0)) return take(left[0].id, last) ? pairs : null;
    return left.every(o => take(o.id, closest([...free], o.label))) ? pairs : null;
  }
  const cards = asked.kind === 'effect_cards' ? offeredCandidates(state, asked.candidateIds, asked.source.data) : asked.kind === 'discard' ? (asked.side === 'corp' ? state.corp.hq : state.runner.grip).map(c => c.instanceId) : null;
  if (!cards) return null;
  if (one && asked.kind === 'effect_cards') return new Map(cards.map(id => [id, one.yes]));
  if (isReaction(prompt)) return null;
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

/** The option that is the rest of an answer already given, where the page asks for it in steps; undefined when it asks something else. */
export function goesOn(state: GameState, action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption | undefined {
  const asked = activePrompt(state);
  const said = action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' ? action.choice.optionId : undefined;
  const ours = said !== undefined && asked?.kind === 'effect_choice' ? asked.options.find(o => o.id === said) : undefined;
  if (asksAmount(prompt)) {
    // Which card goes first says nothing of its amount
    if (asked?.kind === 'effect_choice' && asked.source.step === ABILITY_ORDER_STEP) return undefined;
    return ours && prompt.options.find(o => amount(o.label) === amount(ours.label));
  }
  const found = candidates(state, action, prompt, ids);
  if (found.length === 1) return found[0];
  // The page also offers what does nothing now (removing a tag you don't have): the option that says what we chose
  const same = ours && !saysNo(ours) ? prompt.options.filter(o => alike(o.label, ours.label) >= SAME_WORDS) : [];
  return same.length === 1 ? same[0] : undefined;
}

/** How alike the page's words and ours are for one and the same effect. */
const SAME_WORDS = 0.66;

/** The option of the card used by `use` whose words name how `cost` pays for it, or the subroutines it breaks. */
export function bundledFor(state: GameState, use: GameAction, cost: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption | undefined {
  if (cost.type !== 'RESOLVE_PROMPT') return undefined;
  // The card itself may have gone with its use: found by the page's id for it
  const own = pageIds(ids, use.type === 'USE_ABILITY' || use.type === 'REZ_CARD' ? use.cardInstanceId : use.type === 'BOOST_BREAKER' ? use.breakerInstanceId : '');
  const uses = prompt.options.filter(o => (o.category === 'ability' || does(o, 'rez')) && !!o.card_oid && own.includes(o.card_oid));
  if (cost.choice.kind === 'effect_cards') {
    const titles = cost.choice.cardInstanceIds.flatMap(id => findCardAnywhere(state, id) ?? []).map(c => cardDef(c).title);
    return titles.length ? uses.find(o => titles.every(t => o.label.split(': ').slice(1).join(': ').includes(t))) : undefined;
  }
  const paying = use.type === 'REZ_CARD' && cost.choice.kind === 'effect_choice' ? activePrompt(state) : undefined;
  if (paying?.kind === 'effect_choice' && cost.choice.kind === 'effect_choice') {
    const { optionId } = cost.choice;
    // The plain rez names nothing else to give up
    const said = paying.options.find(o => o.id === optionId)?.label ?? '';
    const given = findCardAnywhere(state, optionId);
    if (given) return uses.find(o => o.label.includes(cardDef(given).title));
    return (/\d/.test(said) ? uses.find(o => labels.plainRez.test(o.label)) : undefined) ?? closest(uses, said);
  }
  const ice = encounteredIce(state);
  if (cost.choice.kind !== 'effect_choice' || !ice || !/^\d+(,\d+)*$/.test(cost.choice.optionId)) return undefined;
  const subs = iceSubroutines(state, ice);
  const broken = cost.choice.optionId.split(',').map(i => subs[Number(i)]?.label ?? '');
  return closest(uses.filter(o => does(o, 'breaks')), `trash it to break ${broken.join(', ')}`);
}

/** The cheapest way to divide a discount: as our engine does, none of it is wasted. */
export function splitFor(prompt: DsPrompt): DsOption {
  const total = (o: DsOption) => (o.label.match(labels.costs) ?? []).reduce((n, c) => n + Number(c), 0);
  return [...prompt.options].sort((a, b) => total(a) - total(b))[0];
}

/** The payment our engine would make: credits on cards before the credit pool. */
export function payFor(prompt: DsPrompt): DsOption {
  const total = prompt.context?.amount ?? 0;
  const fromPool = (o: DsOption) => (o.verb === WORDS.verbs.pool ? total : Number(WORDS.labels.fromPool.exec(o.label)?.[1] ?? 0));
  return [...prompt.options].sort((a, b) => fromPool(a) - fromPool(b))[0];
}

/** The answer to "where does it go?" (choose_host, choose_ice, choose_server) for a move already chosen; undefined when that move doesn't say. */
export function placeFor(action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption | undefined {
  const host = action.type === 'INSTALL_CARD' ? action.hostInstanceId : undefined;
  const server = action.type === 'INSTALL_CARD' ? (action.asNewRemote ? 'new' : action.targetServerId) : action.type === 'INITIATE_RUN' ? action.targetServerId : undefined;
  const found = prompt.options.filter(o => (host ? !!o.card_oid && ids[o.card_oid] === host : !!server && targetOf(o) === server));
  return found.length === 1 ? found[0] : undefined;
}

/** What an install already chosen trashes to make room, one answer at a time: the next card it names, else "no more". */
export function roomFor(action: GameAction, prompt: DsPrompt, ids: Record<string, string>): DsOption {
  const answer = action.type === 'RESOLVE_PROMPT' && 'trashFirst' in action.choice ? action.choice.trashFirst : undefined;
  const trashes = (action.type === 'INSTALL_CARD' ? action.trashFirst : answer) ?? [];
  const next = prompt.options.find(o => o.card_oid && trashes.includes(ids[o.card_oid]));
  return next ?? prompt.options.find(declines) ?? stop(`what ${action.type} trashes to make room is not clear`);
}
