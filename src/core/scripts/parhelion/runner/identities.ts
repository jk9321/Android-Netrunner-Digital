import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Nova Initiumia: Catalyst & Impetus (Digital - Natural): Your deck cannot include more than 1 copy
// of any card.
const novaInitiumiaCatalystImpetus: CardScript = unfinished('33093');

export const parhelionRunnerIdentitiesScripts: Record<string, CardScript> = {
  '33093': novaInitiumiaCatalystImpetus,
};
