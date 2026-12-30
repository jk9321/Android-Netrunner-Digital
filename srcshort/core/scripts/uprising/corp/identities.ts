import { addLog } from '../../../engine/log';
import { flipIdentity } from '../../../engine/cardEffects';
import { CardScript } from '../../types';
import { gainCredits } from '../../effects';

// GameNET: Where Dreams are Real (Division): Whenever a Corp card ability causes the Runner to
// spend or lose at least 1[credit] during a run, gain 1[credit].
const gameNETWhereDreamsAreReal: CardScript = {
  triggers: {
    runner_credits_taken_by_corp: ({ state }) => {
      gainCredits(state, 'corp', 1);
      addLog(state, 'corp', 'Corp gained 1 [credit] (GameNET).');
    },
  },
};

// Earth Station: SEA Headquarters (Division): Limit 1 remote server. As an additional cost to run
// HQ, the Runner must pay 1[credit]. [click]: Flip this identity. Flip side: Limit 1 remote server.
// As an additional cost to run a remote server, the Runner must pay 6[credit]. When the Runner
// makes a successful run on HQ, flip this identity.
const earthStationSEAHeadquarters: CardScript = {
  maxRemotes: 1,
  liveValue: (_state, card) => (card.flipped ? 'Flipped: running a remote server costs 6 [credit] more' : 'Running HQ costs 1 [credit] more'),
  modifiers: {
    runCost: (state, self, serverId) => {
      if (!self.flipped) return serverId === 'hq' ? { credits: 1 } : null;
      return state.corp.servers[serverId]?.isRemote ? { credits: 6 } : null;
    },
  },
  abilities: [
    {
      label: 'Flip this identity',
      clicks: 1,
      canUse: ({ card }) => (card.flipped ? 'Only the front side has this ability' : null),
      resolve: ({ state }) => flipIdentity(state, 'corp'),
    },
  ],
  triggers: {
    successful_run: ({ state, card }, e) => {
      if (card.flipped && e.server === 'hq') flipIdentity(state, 'corp');
    },
  },
};

export const uprisingCorpIdentitiesScripts: Record<string, CardScript> = {
  '26113': gameNETWhereDreamsAreReal,
  '26120': earthStationSEAHeadquarters,
};
