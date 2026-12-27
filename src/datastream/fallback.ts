/**
 * An answer for a question the bridge can't put to our AI: always one of the options Datastream offers, the least
 * committal it can find by the option's category. It is no part of the AI and weighs nothing; every use is counted
 * (Answer.fallback), because how often it is needed is how far the bridge is from ready.
 */
import { ourCard } from './cards';
import { declines, does, WORDS, type DsOption, type DsPrompt } from './page';

export function fallbackOption(prompt: DsPrompt): DsOption {
  const { options } = prompt;
  const { kinds, verbs } = WORDS;
  const basic = (what: 'credit' | 'draw') => options.find(o => o.category === 'basic' && !o.card_oid && does(o, what));
  const plainPass = options.find(o => o.id === 'pass') ?? options.find(o => o.category === 'pass');
  // A card has to go to make room: the one that is cheapest to put back
  const cost = (o: DsOption) => ourCard({ card_id: o.card_id, title: o.card_title })?.cost ?? Infinity;
  if ((WORDS.makingRoom as readonly string[]).includes(prompt.kind) && !options.some(declines)) return [...options].sort((a, b) => cost(a) - cost(b))[0];
  const ways: (DsOption | undefined)[] =
    prompt.kind === kinds.action || options.some(o => o.action)
      ? // A turn has clicks to spend: money, then a card, before ending it
        [basic('credit'), basic('draw'), plainPass]
      : prompt.kind === kinds.mulligan
        ? [options.find(o => !does(o, 'mulligan'))]
        : // An agenda in reach is taken; for the rest, what the site does when nobody answers
          [options.find(o => o.verb === verbs.steal), options.find(o => o.id === prompt.default), plainPass, options.find(o => !o.card_oid && declines(o)), options.find(o => !o.card_oid)];
  return ways.find(o => o !== undefined) ?? options[0];
}
