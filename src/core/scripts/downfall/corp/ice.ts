import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { dealDamage, installedRunnerCards, registerDamageFollowUp, trashInstalledRunnerCard } from '../../../engine/damage';
import { endTheRun } from '../../../engine/runEnd';
import { installedIcebreakers } from '../../../engine/ice';
import { EncounterFlag, encounterFlag, RunFlag, setEncounterFlag, setRunFlag } from '../../../engine/flags';
import { addCounters, counters, loseCredits, takeBadPublicity, trashInstalledCard } from '../../../engine/cardEffects';
import { shuffleRunnerStack } from '../../../engine/signals';
import { CardScript, Subroutine } from '../../types';
import { answerUnlessPays, gainCredits, unlessPaysQuestion } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, trace } from '../../steps';
import { hasKeyword, ids, isSelf, serverOf, title, type } from '../../liberation/corp/helpers';
import { printedIndex } from '../../parhelion/corp/ice';

const endTheRunSub: Subroutine = { label: 'End the run.', resolve: ({ state }) => endTheRun(state) };

// Hagen (Barrier - Destroyer): This ice gets −1 strength for each installed icebreaker.
// [subroutine] Trash 1 installed program that is not a decoder, fracter, or killer. [subroutine]
// End the run.
const hagenTargets = (state: GameState) => state.runner.rig.programs.filter(c => !['decoder', 'fracter', 'killer'].some(k => hasKeyword(c, k)));
const hagenFlow = prompts({
  trash: cards(({ state }, a) => {
    const program = hagenTargets(state).find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(state, program);
    addLog(state, 'corp', `Hagen: Corp trashed ${title(program)}.`);
  }),
});

const hagen: CardScript = {
  liveValue: state => `${-installedIcebreakers(state).length} strength`,
  ice: {
    strengthModifier: state => -installedIcebreakers(state).length,
    subroutines: [
      {
        label: 'Trash 1 installed program that is not a decoder, fracter, or killer.',
        resolve: ctx => {
          const targets = hagenTargets(ctx.state);
          if (targets.length > 0) hagenFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Hagen: trash 1 installed program that is not a decoder, fracter, or killer.', ids(targets), 1, 1));
        },
      },
      endTheRunSub,
    ],
  },
  ...hagenFlow.script,
};

// Saisentan (Sentry - AP - Observer): When the Runner encounters this ice, choose a card type. For
// the remainder of the encounter, whenever you trash a card of the chosen type with net damage from
// a subroutine on this ice, do 1 net damage. [subroutine] Do 1 net damage. [subroutine] Do 1 net
// damage. [subroutine] Do 1 net damage.
const SAISENTAN_TYPES = ['event', 'hardware', 'program', 'resource'] as const;
const saisentanChosen = (state: GameState) => SAISENTAN_TYPES[encounterFlag(state.activeRun?.encounter, EncounterFlag.saisentanType) - 1];

registerDamageFollowUp('saisentan', (state, trashed) => {
  const chosen = saisentanChosen(state);
  const hits = trashed.filter(c => cardDef(c).type_code === chosen).length;
  for (let i = 0; i < hits && !state.winner; i++) {
    addLog(state, 'corp', `Saisentan: a ${chosen} was trashed, 1 more net damage.`);
    dealDamage(state, 'net', 1);
  }
});

const saisentanFlow = prompts({
  type: choice(({ state }, a) => {
    const i = SAISENTAN_TYPES.indexOf(a.optionId as (typeof SAISENTAN_TYPES)[number]);
    const encounter = state.activeRun?.encounter;
    if (i < 0 || !encounter) return;
    setEncounterFlag(encounter, EncounterFlag.saisentanType, i + 1);
    addLog(state, 'corp', `Saisentan: Corp chose ${a.optionId}.`);
  }),
});

const saisentanSub: Subroutine = { label: 'Do 1 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 1, true, { then: 'saisentan' }) };
const saisentan: CardScript = {
  ice: {
    onEncounter: ctx =>
      saisentanFlow.choice(
        ctx,
        'type',
        choiceQuestion(
          'corp',
          'Saisentan: choose a card type. Each card of that type its subroutines trash with net damage does 1 more net damage.',
          SAISENTAN_TYPES.map(t => ({ id: t, label: t[0].toUpperCase() + t.slice(1) })),
        ),
      ),
    subroutines: [saisentanSub, saisentanSub, saisentanSub],
  },
  ...saisentanFlow.script,
};

// Congratulations! (Code Gate - Advertisement): When the Runner passes this ice, gain 1[credit].
// [subroutine] Gain 2[credit]. The Runner gains 1[credit].
const congratulations: CardScript = {
  ice: {
    onPass: ({ state }) => {
      gainCredits(state, 'corp', 1);
      addLog(state, 'corp', 'Corp gained 1 [credit] (Congratulations!).');
    },
    subroutines: [
      {
        label: 'Gain 2 [credit]. The Runner gains 1 [credit].',
        resolve: ({ state }) => {
          gainCredits(state, 'corp', 2);
          gainCredits(state, 'runner', 1);
          addLog(state, 'corp', 'Corp gained 2 [credit] and the Runner gained 1 [credit] (Congratulations!).');
        },
      },
    ],
  },
};

// Loot Box (Trap): [subroutine] End the run unless the Runner pays 2[credit]. [subroutine] Reveal
// the top 3 cards of the stack. Add 1 of those cards to the grip and gain X[credit], where X is
// equal to that cardʼs play or install cost. The Runner shuffles the stack. Trash this ice.
const lootBoxFlow = prompts({
  pay: choice((ctx, a) => answerUnlessPays(ctx.state, 2, a.optionId, () => endTheRun(ctx.state), 'Loot Box')),
  pick: cards((ctx, a) => {
    const { state } = ctx;
    const card = state.runner.stack.slice(0, 3).find(c => c.instanceId === a.ids[0]);
    if (card) {
      state.runner.stack.splice(state.runner.stack.indexOf(card), 1);
      state.runner.grip.push(card);
      const x = cardDef(card).cost ?? 0;
      gainCredits(state, 'corp', x);
      addLog(state, 'corp', `Loot Box: Corp added ${title(card)} to the grip and gained ${x} [credit].`);
    }
    lootBoxEnd(ctx.state, ctx.card);
  }),
});

function lootBoxEnd(state: GameState, ice: CardInstance): void {
  shuffleRunnerStack(state);
  addLog(state, 'runner', 'Runner shuffled the stack (Loot Box).');
  if (serverOf(state, ice)) {
    trashInstalledCard(state, ice);
    addLog(state, 'corp', 'Corp trashed Loot Box.');
  }
}

const lootBox: CardScript = {
  ice: {
    subroutines: [
      {
        label: 'End the run unless the Runner pays 2 [credit].',
        resolve: ctx => {
          if (!lootBoxFlow.askIf(ctx, 'pay', unlessPaysQuestion(ctx, 2, 'end the run'))) endTheRun(ctx.state);
        },
      },
      {
        label: 'Reveal the top 3 cards of the stack. Add 1 to the grip and gain its cost. The Runner shuffles the stack. Trash this ice.',
        resolve: ctx => {
          const top = ctx.state.runner.stack.slice(0, 3);
          if (top.length === 0) return lootBoxEnd(ctx.state, ctx.card);
          addLog(ctx.state, 'corp', `Loot Box revealed ${top.map(title).join(', ')} from the top of the stack.`);
          lootBoxFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Loot Box: add 1 of these cards to the grip and gain credits equal to its cost.', ids(top), 1, 1));
        },
      },
    ],
  },
  ...lootBoxFlow.script,
};

// Afshar (Code Gate): While this ice is protecting HQ, the Runner cannot break more than 1 of its
// printed subroutines during each encounter. [subroutine] The Runner loses 2[credit]. [subroutine]
// End the run.
const afshar: CardScript = {
  ice: {
    breakRestriction: (state, ice, _breaker, indices) => {
      const encounter = state.activeRun?.encounter;
      if (!encounter || serverOf(state, ice)?.id !== 'hq') return null;
      const printed = printedIndex(state, ice, 2);
      const already = encounter.broken.filter((b, i) => b && printed(i)).length;
      return already + indices.filter(printed).length > 1 ? "Only 1 of Afshar's printed subroutines can be broken this encounter while it protects HQ" : null;
    },
    subroutines: [
      {
        label: 'The Runner loses 2 [credit].',
        resolve: ({ state }) => {
          const lost = loseCredits(state, 'runner', 2);
          addLog(state, 'corp', `The Runner lost ${lost} [credit] (Afshar).`);
        },
      },
      endTheRunSub,
    ],
  },
};

// Sandstone (Barrier): When the Runner encounters this ice, place 1 virus counter on it. This ice
// gets −1 strength for each hosted virus counter. [subroutine] End the run.
const sandstone: CardScript = {
  liveValue: (_state, card) => `${-counters(card, 'virus')} strength`,
  ice: {
    onEncounter: ({ state, card }) => {
      addCounters(card, 'virus', 1);
      addLog(state, 'corp', 'Sandstone: 1 virus counter placed on it.');
    },
    strengthModifier: (_state, ice) => -counters(ice, 'virus'),
    subroutines: [endTheRunSub],
  },
};

// Trebuchet (Sentry - Destroyer - Tracer - Liability): When you rez this ice, take 1 bad publicity.
// [subroutine] Trash 1 installed Runner card. [subroutine] Trace[6]. If successful, the Runner
// cannot steal or trash Corp cards for the remainder of this run.
const trebuchetFlow = prompts({
  trash: cards(({ state }, a) => {
    const target = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    trashInstalledRunnerCard(state, target);
    addLog(state, 'corp', `Trebuchet: Corp trashed ${title(target)}.`);
  }),
  trace: trace(({ state }, success) => {
    if (!success || !state.activeRun) return;
    setRunFlag(state.activeRun, RunFlag.cannotStealOrTrash);
    addLog(state, 'corp', 'Trebuchet: the Runner cannot steal or trash Corp cards for the remainder of this run.');
  }),
});

const trebuchet: CardScript = {
  triggers: {
    rezzed: (ctx, e) => isSelf(ctx, e.card) && takeBadPublicity(ctx.state, 1),
  },
  ice: {
    subroutines: [
      {
        label: 'Trash 1 installed Runner card.',
        resolve: ctx => {
          const targets = installedRunnerCards(ctx.state);
          if (targets.length > 0) trebuchetFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Trebuchet: trash 1 installed Runner card.', ids(targets), 1, 1));
        },
      },
      { label: 'Trace[6]. If successful, the Runner cannot steal or trash Corp cards for the remainder of this run.', resolve: ctx => trebuchetFlow.trace(ctx, 'trace', 6) },
    ],
  },
  ...trebuchetFlow.script,
};

// Rime (Mythic): During runs against this server, you can rez this ice any time you could rez
// non-ice cards. Each piece of ice protecting this server gets +1 strength. [subroutine] The Runner
// loses 1[credit].
const rime: CardScript = {
  rezzesLikeNonIce: true,
  modifiers: {
    iceStrength: (state, self, ice) => {
      const server = serverOf(state, self);
      return server && server.ice.includes(ice) && type(ice) === 'ice' ? 1 : 0;
    },
  },
  ice: {
    subroutines: [
      {
        label: 'The Runner loses 1 [credit].',
        resolve: ({ state }) => {
          const lost = loseCredits(state, 'runner', 1);
          addLog(state, 'corp', `The Runner lost ${lost} [credit] (Rime).`);
        },
      },
    ],
  },
};

export const downfallCorpIceScripts: Record<string, CardScript> = {
  '26035': hagen,
  '26044': saisentan,
  '26050': congratulations,
  '26051': lootBox,
  '26058': afshar,
  '26059': sandstone,
  '26060': trebuchet,
  '26065': rime,
};
