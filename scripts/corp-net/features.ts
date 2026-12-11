/** The prototype's feature names, in collect.ts featuresOf's order (rough tier A; no card ids). */
const SLOTS = ['hq', 'rd', 'arc', 'r1', 'r2', 'r3', 'rRest'];
const PER_SLOT = ['ice', 'rezzed', 'unrezzed', 'unrezCost', 'unrezCostMinusCredits', 'rezBarrier', 'rezGate', 'rezSentry', 'agendaPts', 'adv', 'rootCards'];

export const FEATURE_NAMES: string[] = [
  'turn', 'corpScore', 'runnerScore', 'corpCredits', 'corpClicks', 'hqSize', 'hqAgendas', 'hqAgendaPts', 'rdSize', 'arcDown', 'arcUp', 'badPub',
  'runCredits', 'runClicks', 'grip', 'stack', 'heap', 'tags', 'coreDmg', 'muFree', 'programs', 'hardware', 'resources', 'installed',
  'brkFracter', 'brkDecoder', 'brkKiller', 'brkAI', 'unseenFracter', 'unseenDecoder', 'unseenKiller', 'unseenAI', 'unseenEvents', 'unseen', 'gripSeen',
  'vCorpCredits', 'vCorpHand', 'vCorpPoints', 'vCorpBoard', 'vCorpCounters',
  'vRunCredits', 'vRunHand', 'vRunPoints', 'vRunTags', 'vRunCore', 'vRunClock', 'vRunRig',
  ...SLOTS.flatMap(s => PER_SLOT.map(p => `${s}.${p}`)),
];
