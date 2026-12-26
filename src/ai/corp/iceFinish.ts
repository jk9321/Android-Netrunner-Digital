import { CardInstance, GameAction, GameState, getLegalActions, rezCostOf } from '../../core';
import { CARDS } from '../cards';
import { breakCostAt, counterThreshold } from '../iceValues';
import { isAgenda } from './kinds';

/**
 * The advance that takes an installed ice to the bonus it prints (CardAI counterBonus) when it is exactly one counter
 * short, played in place of a plain credit (simpleCorp.ts chooseAction). The ice is rezzed or can still be rezzed after
 * paying for the advance, and every unrezzed installed card the Corp could rez with the credit it can still rez after
 * the advance (the two choices are 2 credits apart). It does not ask whether the Runner's rig gets past the ice. Of
 * several, the one whose bonus adds the most break cost, ties in board order. Undefined when none qualifies.
 */
export function iceFinish(s: GameState): GameAction | undefined {
  const credits = s.corp.credits;
  if (credits < 1) return undefined;
  const servers = Object.values(s.corp.servers);
  const unrezzed = servers.flatMap(v => [...v.ice, ...v.root]).filter(c => !c.isRezzed && !isAgenda(c));
  if (unrezzed.some(c => {
    const cost = rezCostOf(s, c);
    return cost <= credits + 1 && cost > credits - 1;
  })) return undefined;
  const legal = getLegalActions(s, 'corp');
  const short = servers
    .flatMap(v => v.ice)
    .filter(c => CARDS[c.cardCode]?.counterBonus && c.advancementCounters === counterThreshold(c) - 1)
    .filter(c => c.isRezzed || rezCostOf(s, c) <= credits - 1)
    .map(c => ({ c, a: legal.find(x => x.type === 'ADVANCE_CARD' && x.cardInstanceId === c.instanceId) }))
    .filter((x): x is { c: CardInstance; a: GameAction } => !!x.a);
  if (short.length < 2) return short[0]?.a;
  const gain = (c: CardInstance) => breakCostAt(s, c, counterThreshold(c)) - breakCostAt(s, c, counterThreshold(c) - 1);
  return short.map(x => ({ ...x, g: gain(x.c) })).sort((p, q) => q.g - p.g)[0].a;
}
