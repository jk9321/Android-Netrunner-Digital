import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Ghosttongue (Cybernetic): When you install this hardware, suffer 1 core damage. The play cost of
// each event is lowered by 1[credit].
const ghosttongue: CardScript = unfinished('33005');

// Marrow (Console - Cybernetic): +1[mu] You get +3 maximum hand size. When you install this
// hardware, suffer 1 core damage. Whenever the Corp scores an agenda, sabotage 1. (The Corp trashes
// 1 card of their choice from HQ or the top of R&D.) Limit 1 console per player.
const marrow: CardScript = unfinished('33006');

// PAN-Weave (Cybernetic): When you install this hardware, suffer 1 meat damage. The first time each
// turn you make a successful run on HQ, the Corp loses 1[credit]. If they do, gain 1[credit].
const pANWeave: CardScript = unfinished('33014');

// Virtuoso (Console): +1[mu] When your turn begins, identify your mark. (If you don’t have a mark,
// a random central server becomes your mark for this turn.) The first time each turn you make a
// successful run on your mark, if that server is HQ, access 1 additional card when you breach HQ.
// Otherwise, breach HQ when the run ends. Limit 1 console per player.
const virtuoso: CardScript = unfinished('33015');

// Endurance (Console - Vehicle): +2[mu] When you install this hardware, place 3 power counters on
// it. The first time each turn you make a successful run, place 1 power counter on this hardware. 2
// hosted power counters: Break up to 2 subroutines. Limit 1 console per player.
const endurance: CardScript = unfinished('33025');

export const midnightSunRunnerHardwareScripts: Record<string, CardScript> = {
  '33005': ghosttongue,
  '33006': marrow,
  '33014': pANWeave,
  '33015': virtuoso,
  '33025': endurance,
};
