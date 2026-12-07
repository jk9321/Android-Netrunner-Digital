import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Esâ Afontov: Eco-Insurrectionist (Cyborg): The first time each turn you suffer core damage, you
// may draw 1 card and sabotage 2. (The Corp trashes 2 cards of their choice from HQ and/or the top
// of R&D.)
const esaAfontovEcoInsurrectionist: CardScript = unfinished('33001');

// Nyusha "Sable" Sintashta: Symphonic Prodigy (G-mod): When your turn begins, identify your mark.
// (If you don’t have a mark, a random central server becomes your mark for this turn.) The first
// time each turn you make a successful run on your mark, gain [click].
const nyushaSableSintashtaSymphonicProdigy: CardScript = unfinished('33011');

// Captain Padma Isbister: Intrepid Explorer (Cyborg): The first time each turn a run on R&D begins,
// you may charge 1 of your installed cards. (Add 1 power counter to a card that already has one.)
const captainPadmaIsbisterIntrepidExplorer: CardScript = unfinished('33021');

export const midnightSunRunnerIdentitiesScripts: Record<string, CardScript> = {
  '33001': esaAfontovEcoInsurrectionist,
  '33011': nyushaSableSintashtaSymphonicProdigy,
  '33021': captainPadmaIsbisterIntrepidExplorer,
};
