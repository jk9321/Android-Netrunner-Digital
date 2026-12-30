import { addLog } from '../../../engine/log';
import { jackOutByEffect } from '../../../engine/runEnd';
import { giveTags } from '../../../engine/damage';
import { moveRunnerTo } from '../../../engine/ice';
import { runFlagOf, setRunFlag } from '../../../engine/flags';
import { addCounters, counters, removeBadPublicity, removeCounters, spendCredits, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { choice, choiceQuestion, prompts, psi } from '../../steps';
import { isSelf, serverOf, yesNo } from '../../liberation/corp/helpers';

const ownServer = (ctx: EffectContext) => serverOf(ctx.state, ctx.card)?.id;

// Cold Site Server (Facility): [click]: Place 1 power counter on this upgrade. As an additional
// cost to run this server, the Runner must spend [click] and 1[credit] for each hosted power
// counter. When your turn begins, remove all hosted power counters.
const coldSiteServer: CardScript = {
  liveValue: (_state, card) => `Running this server costs ${counters(card, 'power')} [click] and ${counters(card, 'power')} [credit] more`,
  abilities: [
    {
      label: 'Place 1 power counter on Cold Site Server',
      clicks: 1,
      resolve: ({ state, card }) => {
        addCounters(card, 'power', 1);
        addLog(state, 'corp', 'Cold Site Server: 1 power counter placed on it.');
      },
    },
  ],
  modifiers: {
    runCost: (state, self, serverId) => {
      const n = counters(self, 'power');
      return n > 0 && serverOf(state, self)?.id === serverId ? { clicks: n, credits: n } : null;
    },
  },
  triggers: {
    turn_begins: ({ state, card }, e) => {
      if (e.side !== 'corp' || counters(card, 'power') === 0) return;
      removeCounters(card, 'power', counters(card, 'power'));
      addLog(state, 'corp', 'Cold Site Server: all power counters removed.');
    },
  },
};

// Letheia Nisei (Psi - Clone): The first time the Runner approaches this server during each run,
// play a Psi Game. (Players secretly bid 0–2[credit]. Then each player reveals and spends their
// bid.) If the bids differ, you may trash this upgrade. If you do, the Runner moves to the
// outermost position of this server. They may jack out.
const letheiaKey = (ctx: EffectContext) => `letheia:${ctx.card.instanceId}`;
const letheiaFlow = prompts({
  psi: psi((ctx, match) => {
    if (!match) letheiaFlow.choice(ctx, 'trash', choiceQuestion('corp', 'Letheia Nisei: trash it to move the Runner to the outermost position of this server?', yesNo('Trash Letheia Nisei')));
  }),
  trash: choice((ctx, a) => {
    const { state } = ctx;
    const run = state.activeRun;
    const server = ownServer(ctx);
    if (a.optionId !== 'yes' || !run || !server) return;
    trashInstalledCard(state, ctx.card);
    addLog(state, 'corp', 'Corp trashed Letheia Nisei.');
    delete run.serverApproached;
    moveRunnerTo(state, server);
    letheiaFlow.choice(ctx, 'jack', choiceQuestion('runner', 'Letheia Nisei: you may jack out.', yesNo('Jack out', 'Continue the run')));
  }),
  jack: choice(({ state }, a) => {
    if (a.optionId === 'yes') jackOutByEffect(state, 'Letheia Nisei');
  }),
});

const letheiaNisei: CardScript = {
  triggers: {
    approach_server: (ctx, e) => {
      const run = ctx.state.activeRun;
      if (!run || run.accessOnly || ownServer(ctx) !== e.server || runFlagOf(run, letheiaKey(ctx))) return;
      setRunFlag(run, letheiaKey(ctx));
      letheiaFlow.psiGame(ctx, 'psi');
    },
  },
  ...letheiaFlow.script,
};

// Increased Drop Rates (Ambush): While the Runner is accessing this upgrade in R&D, they must
// reveal it. When the Runner accesses this upgrade, remove 1 bad publicity unless they take 1 tag.
const dropRatesFlow = prompts({
  tag: choice(({ state }, a) => {
    if (a.optionId === 'tag') return giveTags(state, 1);
    if (removeBadPublicity(state, 1) > 0) addLog(state, 'corp', 'Corp removed 1 bad publicity (Increased Drop Rates).');
  }),
});

const increasedDropRates: CardScript = {
  revealedOnRdAccess: true,
  onAccessed: ctx =>
    dropRatesFlow.choice(
      ctx,
      'tag',
      choiceQuestion('runner', 'Increased Drop Rates: take 1 tag, or the Corp removes 1 bad publicity.', [
        { id: 'tag', label: 'Take 1 tag' },
        { id: 'bp', label: 'The Corp removes 1 bad publicity' },
      ]),
    ),
  ...dropRatesFlow.script,
};

// Reduced Service: When you rez this upgrade, you may pay up to 4[credit] to place that many power
// counters on it. As an additional cost to run this server, the Runner must pay 2[credit] for each
// hosted power counter. Whenever the Runner makes a successful run on a central server, remove 1
// hosted power counter.
const reducedFlow = prompts({
  pay: choice(({ state, card }, a) => {
    const n = Number(a.optionId);
    if (!(n > 0)) return;
    spendCredits(state, 'corp', n);
    addCounters(card, 'power', n);
    addLog(state, 'corp', `Corp paid ${n} [credit] to place ${n} power counter(s) on Reduced Service.`);
  }),
});

const reducedService: CardScript = {
  liveValue: (_state, card) => `Running this server costs ${2 * counters(card, 'power')} [credit] more`,
  modifiers: {
    runCost: (state, self, serverId) => {
      const n = counters(self, 'power');
      return n > 0 && serverOf(state, self)?.id === serverId ? { credits: 2 * n } : null;
    },
  },
  triggers: {
    rezzed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      const max = Math.min(4, ctx.state.corp.credits);
      const options = Array.from({ length: max + 1 }, (_, i) => ({ id: String(max - i), label: max - i === 0 ? 'Pay nothing' : `Pay ${max - i} [credit]`, ...(max - i > 0 && { needs: { credits: max - i } }) }));
      reducedFlow.choice(ctx, 'pay', choiceQuestion('corp', 'Reduced Service: pay up to 4 [credit] to place that many power counters on it.', options));
    },
    successful_run: ({ state, card }, e) => {
      if (!['hq', 'rd', 'archives'].includes(e.server) || counters(card, 'power') === 0) return;
      removeCounters(card, 'power', 1);
      addLog(state, 'corp', 'Reduced Service: 1 power counter removed.');
    },
  },
  ...reducedFlow.script,
};

export const downfallCorpUpgradesScripts: Record<string, CardScript> = {
  '26038': coldSiteServer,
  '26046': letheiaNisei,
  '26054': increasedDropRates,
  '26062': reducedService,
};
