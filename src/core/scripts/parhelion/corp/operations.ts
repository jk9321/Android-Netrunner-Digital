import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Distributed Tracing (Double - Gray Ops): As an additional cost to play this operation, spend
// [click]. Play only if the Runner stole an agenda during their last turn. Give the Runner 1 tag.
const distributedTracing: CardScript = unfinished('33100');

// Hypoxia (Black Ops): Play only if the Runner is tagged. Do 1 core damage. The Runner gets -1
// allotted [click] for their next turn. Remove this operation from the game.
const hypoxia: CardScript = unfinished('33101');

// Simulation Reset: Trash up to 5 cards from HQ. Shuffle that many cards from Archives into R&D.
// Draw that many cards. Remove this operation from the game.
const simulationReset: CardScript = unfinished('33110');

// Nonequivalent Exchange (Transaction): Gain 5[credit]. You may have each player gain 2[credit].
const nonequivalentExchange: CardScript = unfinished('33118');

// Shipment from Vladisibirsk (Gray Ops): Play only if the Runner has at least 2 tags. Place a total
// of 4 advancement counters on installed cards you can advance.
const shipmentFromVladisibirsk: CardScript = unfinished('33119');

// End of the Line (Black Ops): As an additional cost to play this operation, remove 1 tag. Do 4
// meat damage.
const endOfTheLine: CardScript = unfinished('33125');

export const parhelionCorpOperationsScripts: Record<string, CardScript> = {
  '33100': distributedTracing,
  '33101': hypoxia,
  '33110': simulationReset,
  '33118': nonequivalentExchange,
  '33119': shipmentFromVladisibirsk,
  '33125': endOfTheLine,
};
