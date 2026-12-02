import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Tsakhia "Bankhar" Gantulga (Connection): When your turn begins, you may choose a server. During
// the first encounter each turn with a piece of ice protecting the chosen server, whenever the Corp
// would resolve a subroutine, instead they resolve "[subroutine] Do 1 net damage.".
const tsakhiaBankharGantulga: CardScript = unfinished('33074');

// Asmund Pudlat (Connection - Seedy): When you install this resource, search your stack for up to 2
// virus or weapon cards with different names. Host those cards faceup on this resource. (They are
// not installed.) When your turn begins, you may add 1 hosted card to your grip. If there are no
// more hosted cards, trash this resource.
const asmundPudlat: CardScript = unfinished('33082');

// Info Bounty (Job): When your turn begins, identify your mark. (If you donʼt have a mark, a random
// central server becomes your mark for this turn.) The first time each turn a run on your mark
// ends, gain 2[credit] if you breached that server during that run.
const infoBounty: CardScript = unfinished('33083');

// Dr. Nuka Vrolyck (Connection): When you install this resource, load 2 power counters onto it.
// When it is empty, trash it. [click], hosted power counter: Draw 3 cards.
const drNukaVrolyck: CardScript = unfinished('33092');

export const parhelionRunnerResourcesScripts: Record<string, CardScript> = {
  '33074': tsakhiaBankharGantulga,
  '33082': asmundPudlat,
  '33083': infoBounty,
  '33092': drNukaVrolyck,
};
