import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Finality (Run): As an additional cost to play this event, suffer 1 core damage. Run R&D. If
// successful, access 3 additional cards when you breach R&D.
const finality: CardScript = unfinished('33066');

// Katorga Breakout (Run): Run any server. If successful, add 1 card from your heap to your grip.
const katorgaBreakout: CardScript = unfinished('33067');

// Raindrops Cut Stone (Run): Run any server. Whenever a subroutine resolves during that run
// (including a subroutine that ends the run), place 1 power counter on this event. When that run
// ends, draw 1 card for each hosted power counter and gain 3[credit].
const raindropsCutStone: CardScript = unfinished('33068');

// Concerto (Run): Reveal the top card of your stack and place credits equal to its printed play or
// install cost on this event. Add the revealed card to your grip. Run any server. You can spend
// hosted credits during that run.
const concerto: CardScript = unfinished('33075');

// Reprise (Run): Play only if you stole an agenda this turn. Add 1 installed Corp card to HQ. You
// may run any server.
const reprise: CardScript = unfinished('33076');

// Spark of Inspiration (Mod): Set aside cards from the top of your stack faceup until you set aside
// a program. You may install that program, paying 10[credit] less. Shuffle the set-aside cards into
// your stack.
const sparkOfInspiration: CardScript = unfinished('33084');

export const parhelionRunnerEventsScripts: Record<string, CardScript> = {
  '33066': finality,
  '33067': katorgaBreakout,
  '33068': raindropsCutStone,
  '33075': concerto,
  '33076': reprise,
  '33084': sparkOfInspiration,
};
