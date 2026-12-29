import { addLog } from '../../../engine/log';
import { dealDamage } from '../../../engine/damage';
import { isAdvanceable } from '../../../engine/helpers';
import { purgeVirusCounters } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, placeAdvancement, serverOf, yesNo } from '../../liberation/corp/helpers';

// Mavirus (Ambush): While the Runner is accessing this upgrade in R&D, they must reveal it. When
// the Runner accesses this upgrade, you may purge virus counters. If this upgrade is rezzed, do 1
// net damage. [trash]: Purge virus counters.
const mavirusFlow = prompts({
  purge: choice((ctx, a) => {
    if (a.optionId === 'yes') {
      const removed = purgeVirusCounters(ctx.state);
      addLog(ctx.state, 'corp', `Mavirus: Corp purged virus counters (${removed} removed).`);
    }
    if (ctx.card.isRezzed) dealDamage(ctx.state, 'net', 1);
  }),
});

const mavirus: CardScript = {
  revealedOnRdAccess: true,
  onAccessed: ctx => mavirusFlow.choice(ctx, 'purge', choiceQuestion('corp', 'Mavirus: purge virus counters?', yesNo('Purge virus counters'))),
  abilities: [
    {
      label: 'Trash this upgrade: purge virus counters.',
      trashSelf: true,
      resolve: ({ state }) => {
        const removed = purgeVirusCounters(state);
        addLog(state, 'corp', `Mavirus: Corp purged virus counters (${removed} removed).`);
      },
    },
  ],
  ...mavirusFlow.script,
};

// Vladisibirsk City Grid (Region): You can advance this upgrade. Once per turn → 2 hosted
// advancement counters: Place 2 advancement counters on another card you can advance in the root of
// this server. Limit 1 region per server.
const vladTargets = (ctx: EffectContext) => {
  const server = serverOf(ctx.state, ctx.card);
  return (server?.root ?? []).filter(c => c.instanceId !== ctx.card.instanceId && isAdvanceable(c));
};

const vladFlow = prompts({
  target: cards((ctx, a) => {
    if (a.ids[0]) placeAdvancement(ctx.state, a.ids[0], 2, 'Vladisibirsk City Grid');
  }),
});

const vladisibirskCityGrid: CardScript = {
  abilities: [
    {
      label: 'Once per turn, 2 hosted advancement counters: place 2 advancement counters on another card you can advance in the root of this server.',
      oncePerTurn: true,
      canUse: ctx => {
        if (ctx.card.advancementCounters < 2) return 'Needs 2 hosted advancement counters';
        return vladTargets(ctx).length > 0 ? null : 'No other card you can advance in the root of this server';
      },
      resolve: ctx => {
        ctx.card.advancementCounters -= 2;
        vladFlow.cards(ctx, 'target', cardsQuestion('corp', 'Vladisibirsk City Grid: place 2 advancement counters on another card you can advance in the root of this server.', ids(vladTargets(ctx)), 1, 1));
      },
    },
  ],
  ...vladFlow.script,
};

export const midnightSunCorpUpgradesScripts: Record<string, CardScript> = {
  '33047': mavirus,
  '33056': vladisibirskCityGrid,
};
