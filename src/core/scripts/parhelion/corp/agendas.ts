import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Ontological Dependence (Research): This agenda gets -1 advancement requirement for each core
// damage the Runner has taken this game.
const ontologicalDependence: CardScript = unfinished('33096');

// Hybrid Release (Expansion): When you score this agenda, you may install 1 facedown card from
// Archives.
const hybridRelease: CardScript = unfinished('33105');

// Freedom of Information (Research): This agenda gets -1 advancement requirement for each tag the
// Runner has.
const freedomOfInformation: CardScript = unfinished('33112');

// Post-Truth Dividend (Initiative): When you score this agenda, you may draw 1 card.
const postTruthDividend: CardScript = unfinished('33113');

// Regulatory Capture (Research): For each bad publicity you have up to 4, this agenda gets −1
// advancement requirement.
const regulatoryCapture: CardScript = unfinished('33120');

// Kimberlite Field (Expansion): When you score this agenda, you may trash 1 of your rezzed cards.
// If you do, trash 1 installed Runner card with a printed install cost equal to or less than the
// printed rez cost of the Corp card you trashed.
const kimberliteField: CardScript = unfinished('33121');

export const parhelionCorpAgendasScripts: Record<string, CardScript> = {
  '33096': ontologicalDependence,
  '33105': hybridRelease,
  '33112': freedomOfInformation,
  '33113': postTruthDividend,
  '33120': regulatoryCapture,
  '33121': kimberliteField,
};
