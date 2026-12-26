import { CardScript } from '../../types';

// Nova Initiumia: Catalyst & Impetus (Digital - Natural): Your deck cannot include more than 1 copy
// of any card. (Deckbuilding only: validateDeck reads it, src/core/deckValidation.ts.)
const novaInitiumiaCatalystImpetus: CardScript = {};

export const parhelionRunnerIdentitiesScripts: Record<string, CardScript> = {
  '33093': novaInitiumiaCatalystImpetus,
};
