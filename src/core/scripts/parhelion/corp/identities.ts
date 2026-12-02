import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Thule Subsea: Safety Below (Division): Whenever the Runner steals an agenda, do 1 core damage
// unless they spend [click] and 2[credit].
const thuleSubseaSafetyBelow: CardScript = unfinished('33095');

// Issuaq Adaptics: Sustaining Diversity (Division): Whenever you score an agenda that you did not
// install or advance this turn, place 1 power counter on this identity. For each hosted power
// counter, you need 1 less agenda point to win the game.
const issuaqAdapticsSustainingDiversity: CardScript = unfinished('33104');

// Ampère: Cybernetics For Anyone (Corp): Your deck cannot include more than 1 copy of any card.
// Your deck may include up to 2 different agenda cards from each Corp faction.
const ampereCyberneticsForAnyone: CardScript = unfinished('33128');

export const parhelionCorpIdentitiesScripts: Record<string, CardScript> = {
  '33095': thuleSubseaSafetyBelow,
  '33104': issuaqAdapticsSustainingDiversity,
  '33128': ampereCyberneticsForAnyone,
};
