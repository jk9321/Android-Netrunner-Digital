import { CardInstance, GameAction, GameState, getLegalActions, rezCostOf } from '../../core';
import { CARDS } from '../cards';
import { breakCostAt, counterThreshold } from '../iceValues';

/**
 * The advance that takes an installed ice to the bonus it prints (CardAI counterBonus) when it is exactly one counter
 * short, played in place of a plain credit (simpleCorp.ts finish). The ice is rezzed or can still be rezzed after paying
 * for the advance. Other rezzes the 2 credits would have paid on the Runner's next turn are given up: the bonus stays for
 * the game. It does not ask whether the Runner's rig gets past the ice. Of several, the one whose bonus adds the most
 * break cost, ties in board order. Undefined when none qualifies.
 */
export function iceFinish(s: GameState): GameAction | undefined {
  const credits = s.corp.credits;
  if (credits < 1) return undefined;
  const legal = getLegalActions(s, 'corp');
  const short = Object.values(s.corp.servers)
    .flatMap(v => v.ice)
    .filter(c => CARDS[c.cardCode]?.counterBonus && c.advancementCounters === counterThreshold(c) - 1)
    .filter(c => c.isRezzed || rezCostOf(s, c) <= credits - 1)
    .map(c => ({ c, a: legal.find(x => x.type === 'ADVANCE_CARD' && x.cardInstanceId === c.instanceId) }))
    .filter((x): x is { c: CardInstance; a: GameAction } => !!x.a);
  if (short.length < 2) return short[0]?.a;
  const gain = (c: CardInstance) => breakCostAt(s, c, counterThreshold(c)) - breakCostAt(s, c, counterThreshold(c) - 1);
  return short.map(x => ({ ...x, g: gain(x.c) })).sort((p, q) => q.g - p.g)[0].a;
}
