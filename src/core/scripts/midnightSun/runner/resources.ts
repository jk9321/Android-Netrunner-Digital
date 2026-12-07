import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { dealDamage, trashInstalledRunnerCard } from '../../../engine/damage';
import { runnerTrashInstalledCorpCard, startRun } from '../../../engine/actions/run';
import { firstThisTurn } from '../../../engine/triggers';
import { addCounters, charge, chargeableCards, counters, currentMark, drawForEffect, identifyMark, removeCounters, removeTags } from '../../../engine/cardEffects';
import { RunFlag, setRunFlag } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { bypassIfStill, hasKeyword, ids, isInstalled, isSelf, remoteServers, runQuestion, runSource, title, type, yesNo } from '../../liberation/runner/helpers';

const runnerTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'runner' && isInstalled(ctx.state, ctx.card)) fn(ctx);
};

/** "Charge 1 of your installed cards": the Runner chooses among those with a power counter (rules 10.10.2). */
const chargeQuestion = (state: GameState, label: string, optional: boolean) => {
  const targets = chargeableCards(state);
  return targets.length > 0 ? cardsQuestion('runner', `${label}: ${optional ? 'you may ' : ''}charge 1 of your installed cards.`, ids(targets), optional ? 0 : 1, 1) : null;
};
const chargeChosen = (state: GameState, chosen: string[], label: string) => {
  const card = chargeableCards(state).find(c => c.instanceId === chosen[0]);
  if (card) charge(state, card, label);
};

// Avgustina Ivanovskaya (Connection): The first time each turn you install a virus program,
// sabotage 1. (The Corp trashes 1 card of their choice from HQ or the top of R&D.)
const isVirusProgram = (card: CardInstance) => type(card) === 'program' && hasKeyword(card, 'virus');

const avgustinaFlow = prompts({
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 1), a.ids)),
});

const avgustinaIvanovskaya: CardScript = {
  firstEachTurn: { installed: (_state, e) => isVirusProgram(e.card) },
  triggers: {
    installed: (ctx, e) => {
      if (!isVirusProgram(e.card) || !firstThisTurn(ctx.state, ctx.card)) return;
      avgustinaFlow.askIf(ctx, 'sabotage', sabotageQuestion(ctx.state, 1), { x: 1 });
    },
  },
  ...avgustinaFlow.script,
};

// Light the Fire! (Sabotage): [click], [trash], suffer 1 core damage: Run a remote server. During
// that run, cards in the root of the attacked server lose all abilities. When that run is
// successful, trash all cards in the root of the attacked server.
const lightFlow = prompts({
  run: choice((ctx, a) => {
    if (a.optionId === 'no' || ctx.state.activeRun) return;
    startRun(ctx.state, a.optionId, { source: runSource(ctx) });
    if (ctx.state.activeRun) setRunFlag(ctx.state.activeRun, RunFlag.rootLosesAbilities);
  }),
});

const lightTheFire: CardScript = {
  abilities: [
    {
      label: 'Suffer 1 core damage: run a remote server. Its root cards lose all abilities; trash them all if the run is successful.',
      clicks: 1,
      trashSelf: true,
      canUse: ctx => (runQuestion(ctx, 'Light the Fire!', remoteServers(ctx.state)) ? null : 'No remote server to run'),
      resolve: ctx => {
        // Paying a cost cannot be modified by optional interrupts such as damage prevention (rules 1.16.1a)
        dealDamage(ctx.state, 'core', 1, false, { preventionAsked: true });
        if (ctx.state.winner) return;
        lightFlow.askIf(ctx, 'run', runQuestion(ctx, 'Light the Fire!', remoteServers(ctx.state)));
      },
    },
  ],
  onRunSuccessful: ({ state }) => {
    const run = state.activeRun;
    const root = run ? [...(state.corp.servers[run.server]?.root ?? [])] : [];
    for (const c of root) runnerTrashInstalledCorpCard(state, c, 'Light the Fire!');
  },
  ...lightFlow.script,
};

// The Twinning (Virtual): The first time each turn you spend credits from an installed card, place
// 1 power counter on this resource. Whenever you breach HQ or R&D, you may remove up to 2 hosted
// power counters to access that many additional cards.
const twinningFlow = prompts({
  breach: choice(({ state, card }, a) => {
    const n = Math.min(Number(a.optionId), counters(card, 'power'));
    if (!(n > 0) || !state.activeRun) return;
    removeCounters(card, 'power', n);
    state.activeRun.extraAccesses += n;
    addLog(state, 'runner', `The Twinning: Runner removed ${n} power counter(s) to access ${n} additional card(s).`);
  }),
});

const theTwinning: CardScript = {
  firstEachTurn: { credits_spent_from_card: (_state, e) => e.side === 'runner' },
  triggers: {
    credits_spent_from_card: ({ state, card }, e) => {
      if (e.side !== 'runner' || !firstThisTurn(state, card)) return;
      addCounters(card, 'power', 1);
      addLog(state, 'runner', 'The Twinning: 1 power counter placed on it.');
    },
    breach_server: (ctx, e) => {
      const n = Math.min(2, counters(ctx.card, 'power'));
      if ((e.server !== 'hq' && e.server !== 'rd') || n === 0) return;
      const options = [...Array.from({ length: n }, (_, i) => ({ id: String(n - i), label: `Remove ${n - i}: access ${n - i} more` })), { id: '0', label: "Don't" }];
      twinningFlow.choice(ctx, 'breach', choiceQuestion('runner', 'The Twinning: remove power counters to access that many additional cards?', options));
    },
  },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...twinningFlow.script,
};

// Backstitching (Virtual): When your turn begins, identify your mark. (If you don’t have a mark, a
// random central server becomes your mark for this turn.) Whenever you encounter a piece of ice
// during a run on your mark, you may trash this resource to bypass that ice.
const backstitchingFlow = prompts({
  bypass: choice<{ iceId: string }>((ctx, a, data) => {
    if (a.optionId !== 'yes' || !isInstalled(ctx.state, ctx.card)) return;
    trashInstalledRunnerCard(ctx.state, ctx.card);
    addLog(ctx.state, 'runner', 'Runner trashed Backstitching to bypass the ice.');
    bypassIfStill(ctx.state, data.iceId);
  }),
});

const backstitching: CardScript = {
  triggers: {
    turn_begins: runnerTurnBegins(({ state }) => void identifyMark(state, 'Backstitching')),
    encounter_ice: (ctx, e) => {
      const run = ctx.state.activeRun;
      if (!run || run.server !== currentMark(ctx.state)) return;
      backstitchingFlow.choice(ctx, 'bypass', choiceQuestion('runner', `Backstitching: trash it to bypass ${title(e.ice)}?`, yesNo('Trash it and bypass')), { iceId: e.ice.instanceId });
    },
  },
  liveValue: state => `Mark: ${currentMark(state) ?? 'none'}`,
  ...backstitchingFlow.script,
};

// No Free Lunch: [trash]: Gain 3[credit]. [trash]: Remove 1 tag.
const noFreeLunch: CardScript = {
  abilities: [
    {
      label: 'Gain 3 [credit].',
      trashSelf: true,
      resolve: ({ state }) => {
        gainCredits(state, 'runner', 3);
        addLog(state, 'runner', 'Runner gained 3 [credit] (No Free Lunch).');
      },
    },
    {
      label: 'Remove 1 tag.',
      trashSelf: true,
      canUse: ({ state }) => (state.runner.tags > 0 ? null : 'No tags to remove'),
      resolve: ({ state }) => {
        removeTags(state, 1);
        addLog(state, 'runner', 'Runner removed 1 tag (No Free Lunch).');
      },
    },
  ],
};

// Daeg, First Net-Cat (Companion - Virtual): Whenever an agenda is scored or stolen, you may charge
// 1 of your installed cards. (Add 1 power counter to a card that already has one.)
const daegFlow = prompts({
  charge: cards(({ state }, a) => chargeChosen(state, a.ids, 'Daeg, First Net-Cat')),
});

const daegAsk = (ctx: EffectContext) => void daegFlow.askIf(ctx, 'charge', chargeQuestion(ctx.state, 'Daeg, First Net-Cat', true));

const daegFirstNetCat: CardScript = {
  triggers: { agenda_scored: daegAsk, agenda_stolen: daegAsk },
  ...daegFlow.script,
};

// Environmental Testing: Whenever you install a program or piece of hardware, place 1 power counter
// on this resource. When there are 4 or more hosted power counters, trash this resource and gain
// 9[credit].
const environmentalTesting: CardScript = {
  triggers: {
    installed: (ctx, e) => {
      const { state, card } = ctx;
      if (isSelf(ctx, e.card) || (type(e.card) !== 'program' && type(e.card) !== 'hardware') || !isInstalled(state, card)) return;
      addCounters(card, 'power', 1);
      addLog(state, 'runner', `Environmental Testing: 1 power counter placed on it (${counters(card, 'power')}).`);
      if (counters(card, 'power') < 4) return;
      trashInstalledRunnerCard(state, card);
      gainCredits(state, 'runner', 9);
      addLog(state, 'runner', 'Environmental Testing was trashed and the Runner gained 9 [credit].');
    },
  },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
};

// Stoneship Chart Room (Location): [trash]: Draw 2 cards. [trash]: Charge 1 of your installed
// cards.
const stoneshipFlow = prompts({
  charge: cards(({ state }, a) => chargeChosen(state, a.ids, 'Stoneship Chart Room')),
});

const stoneshipChartRoom: CardScript = {
  abilities: [
    { label: 'Draw 2 cards.', trashSelf: true, resolve: ({ state }) => drawForEffect(state, 'runner', 2, 'Stoneship Chart Room') },
    {
      label: 'Charge 1 of your installed cards.',
      trashSelf: true,
      canUse: ({ state }) => (chargeableCards(state).length > 0 ? null : 'No installed card with a power counter'),
      resolve: ctx => void stoneshipFlow.askIf(ctx, 'charge', chargeQuestion(ctx.state, 'Stoneship Chart Room', false)),
    },
  ],
  ...stoneshipFlow.script,
};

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
