import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Nightmare Archive (Ambush): While the Runner is accessing this asset in R&D, they must reveal it.
// When the Runner accesses this asset, they may add it to their score area as an agenda worth -1
// agenda point. If they do not, do 1 core damage and remove this asset from the game.
const nightmareArchive: CardScript = unfinished('33097');

// Dr. Vientiane Keeling (Academic): When you rez this asset and when your turn begins, place 1
// power counter on this asset. The Runner gets -1 maximum hand size for each hosted power counter.
const drVientianeKeeling: CardScript = unfinished('33106');

// Reaper Function (Hostile): When your turn begins, you may trash this asset to do 2 net damage.
const reaperFunction: CardScript = unfinished('33107');

// Gaslight: When your turn begins, you may trash this asset. If you do, search R&D for an operation
// and reveal it. (Shuffle R&D after searching it.) Add that operation to HQ.
const gaslight: CardScript = unfinished('33114');

// Vera Ivanovna Shuyskaya (Executive): Whenever an agenda is scored or stolen, you may reveal the
// grip. Trash 1 card revealed this way.
const veraIvanovnaShuyskaya: CardScript = unfinished('33115');

// Hostile Architecture (Hostile): The first time each turn the Runner trashes any of your installed
// cards (including this asset), do 2 meat damage.
const hostileArchitecture: CardScript = unfinished('33122');

// Superdeep Borehole (Industrial - Liability): When you rez this asset, load 6 bad publicity
// counters onto it. When it is empty, you win the game. When your turn begins, take 1 bad publicity
// from this asset.
const superdeepBorehole: CardScript = unfinished('33123');

export const parhelionCorpAssetsScripts: Record<string, CardScript> = {
  '33097': nightmareArchive,
  '33106': drVientianeKeeling,
  '33107': reaperFunction,
  '33114': gaslight,
  '33115': veraIvanovnaShuyskaya,
  '33122': hostileArchitecture,
  '33123': superdeepBorehole,
};
