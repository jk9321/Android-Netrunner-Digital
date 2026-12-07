import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Begemot (Icebreaker - Fracter): When you install this program, suffer 1 core damage. This program
// gets +1 strength for each core damage you have taken this game. Interface → 1[credit]: Break any
// number of barrier subroutines.
const begemot: CardScript = unfinished('33007');

// Cat's Cradle (Icebreaker - Decoder): The rez cost of each piece of code gate ice is increased by
// 1[credit]. Interface → 1[credit]: Break 1 code gate subroutine. 1[credit]: +1 strength.
const catSCradle: CardScript = unfinished('33016');

// Cezve: 2[recurring-credit] (When you install this card and before your turn begins, refill to 2
// hosted credits.) You can spend hosted credits during runs on central servers.
const cezve: CardScript = unfinished('33017');

// Revolver (Icebreaker - Killer - Weapon): When you install this program, place 6 power counters on
// it. Interface → [trash] or hosted power counter: Break 1 sentry subroutine. 2[credit]: +3
// strength.
const revolver: CardScript = unfinished('33018');

// Hyperbaric (Icebreaker - Decoder): When you install this program, place 1 power counter on it.
// This program gets +1 strength for each hosted power counter. Interface → 1[credit]: Break 1 code
// gate subroutine. 2[credit]: Place 1 power counter on this program.
const hyperbaric: CardScript = unfinished('33026');

// Propeller (Icebreaker - Fracter): When you install this program, place 4 power counters on it.
// Interface → 1[credit]: Break 1 barrier subroutine. Hosted power counter: +2 strength.
const propeller: CardScript = unfinished('33027');

export const midnightSunRunnerProgramsScripts: Record<string, CardScript> = {
  '33007': begemot,
  '33016': catSCradle,
  '33017': cezve,
  '33018': revolver,
  '33026': hyperbaric,
  '33027': propeller,
};
