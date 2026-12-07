import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Chastushka (Run - Sabotage): Run HQ. If successful, instead of breaching HQ, sabotage 4. (The
// Corp trashes 4 cards of their choice from HQ and/or the top of R&D.)
const chastushka: CardScript = unfinished('33002');

// Running Hot: As an additional cost to play this event, suffer 1 core damage. Gain
// [click][click][click].
const runningHot: CardScript = unfinished('33003');

// Steelskin Scarring: Draw 3 cards. When this event is trashed from your grip or stack, you may
// draw 2 cards.
const steelskinScarring: CardScript = unfinished('33004');

// Carpe Diem (Run): Identify your mark. (If you don’t have a mark, a random central server becomes
// your mark for this turn.) Gain 4[credit]. You may run your mark.
const carpeDiem: CardScript = unfinished('33012');

// Pinhole Threading (Run): Run any server. If successful, instead of breaching the attacked server,
// access 1 card in the root of another server. If that card is an agenda, you cannot steal or trash
// it during this access.
const pinholeThreading: CardScript = unfinished('33013');

// Deep Dive: Play only if you made a successful run on HQ, R&D, and Archives this turn. The Corp
// must set aside the top 8 cards of R&D faceup. Access 1 of those cards. You may spend [click] to
// access another 1 of those cards. Then, the Corp shuffles the set-aside cards into R&D.
const deepDive: CardScript = unfinished('33022');

// Into the Depths (Run): Run any server. If successful, for each time you passed ice this run,
// resolve 1 of the following that you have not yet resolved this run:Gain 4[credit].Search your
// stack for a program. Install it. (Shuffle your stack after searching it.)Charge 1 of your
// installed cards. (Add 1 power counter to a card that already has one.)
const intoTheDepths: CardScript = unfinished('33023');

// Rigging Up (Mod): Install 1 program or piece of hardware from your grip, paying 3[credit] less.
// You may charge that card if able. (If it has a power counter on it, add another.)
const riggingUp: CardScript = unfinished('33024');

export const midnightSunRunnerEventsScripts: Record<string, CardScript> = {
  '33002': chastushka,
  '33003': runningHot,
  '33004': steelskinScarring,
  '33012': carpeDiem,
  '33013': pinholeThreading,
  '33022': deepDive,
  '33023': intoTheDepths,
  '33024': riggingUp,
};
