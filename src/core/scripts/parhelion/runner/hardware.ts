import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Time Bomb (Weapon): Install only if you made a successful run on a central server this turn. When
// you install this hardware, place 1 power counter on it. When your turn begins, if there are 3 or
// more hosted power counters, trash this hardware and sabotage 3. (The Corp trashes 3 cards of
// their choice from HQ and/or the top of R&D.) Otherwise, place 1 power counter on this hardware.
const timeBomb: CardScript = unfinished('33069');

// Poison Vial (Weapon): When you install this hardware, load 3 power counters onto it. When it is
// empty, trash it. Hosted power counter: Break up to 2 subroutines. Use this ability only if you
// have already broken a subroutine during this encounter.
const poisonVial: CardScript = unfinished('33077');

// WAKE Implant v2A-JRJ (Cybernetic): When you install this hardware, suffer 1 meat damage. Whenever
// you make a successful run on HQ, place 1 power counter on this hardware. Whenever you breach R&D,
// you may remove up to 3 hosted power counters to access that many additional cards.
const wAKEImplantV2AJRJ: CardScript = unfinished('33078');

// Zenit Chip JZ-2MJ (Cybernetic - Chip): When you install this hardware, suffer 1 core damage. The
// first time each turn you make a successful run on a central server, draw 1 card.
const zenitChipJZ2MJ: CardScript = unfinished('33079');

// Hippocampic Mechanocytes (Cybernetic): When you install this hardware, place 2 power counters on
// it and suffer 1 meat damage. You get +1 maximum hand size for each hosted power counter.
const hippocampicMechanocytes: CardScript = unfinished('33085');

// Basilar Synthgland 2KVJ (Cybernetic): When you install this hardware, suffer 2 core damage. You
// get +1 allotted [click] for each of your turns.
const basilarSynthgland2KVJ: CardScript = unfinished('33086');

export const parhelionRunnerHardwareScripts: Record<string, CardScript> = {
  '33069': timeBomb,
  '33077': poisonVial,
  '33078': wAKEImplantV2AJRJ,
  '33079': zenitChipJZ2MJ,
  '33085': hippocampicMechanocytes,
  '33086': basilarSynthgland2KVJ,
};
