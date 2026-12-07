import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Avgustina Ivanovskaya (Connection): The first time each turn you install a virus program,
// sabotage 1. (The Corp trashes 1 card of their choice from HQ or the top of R&D.)
const avgustinaIvanovskaya: CardScript = unfinished('33008');

// Light the Fire! (Sabotage): [click], [trash], suffer 1 core damage: Run a remote server. During
// that run, cards in the root of the attacked server lose all abilities. When that run is
// successful, trash all cards in the root of the attacked server.
const lightTheFire: CardScript = unfinished('33009');

// The Twinning (Virtual): The first time each turn you spend credits from an installed card, place
// 1 power counter on this resource. Whenever you breach HQ or R&D, you may remove up to 2 hosted
// power counters to access that many additional cards.
const theTwinning: CardScript = unfinished('33010');

// Backstitching (Virtual): When your turn begins, identify your mark. (If you don’t have a mark, a
// random central server becomes your mark for this turn.) Whenever you encounter a piece of ice
// during a run on your mark, you may trash this resource to bypass that ice.
const backstitching: CardScript = unfinished('33019');

// No Free Lunch: [trash]: Gain 3[credit]. [trash]: Remove 1 tag.
const noFreeLunch: CardScript = unfinished('33020');

// Daeg, First Net-Cat (Companion - Virtual): Whenever an agenda is scored or stolen, you may charge
// 1 of your installed cards. (Add 1 power counter to a card that already has one.)
const daegFirstNetCat: CardScript = unfinished('33028');

// Environmental Testing: Whenever you install a program or piece of hardware, place 1 power counter
// on this resource. When there are 4 or more hosted power counters, trash this resource and gain
// 9[credit].
const environmentalTesting: CardScript = unfinished('33029');

// Stoneship Chart Room (Location): [trash]: Draw 2 cards. [trash]: Charge 1 of your installed
// cards.
const stoneshipChartRoom: CardScript = unfinished('33030');

export const midnightSunRunnerResourcesScripts: Record<string, CardScript> = {
  '33008': avgustinaIvanovskaya,
  '33009': lightTheFire,
  '33010': theTwinning,
  '33019': backstitching,
  '33020': noFreeLunch,
  '33028': daegFirstNetCat,
  '33029': environmentalTesting,
  '33030': stoneshipChartRoom,
};
