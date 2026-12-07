import { addLog } from '../../../engine/log';
import { dealDamage } from '../../../engine/damage';
import { addCounters, counters } from '../../../engine/cardEffects';
import { iceSubtypes } from '../../../engine/ice';
import { CardScript, EffectContext } from '../../types';
import { place } from '../../liberation/runner/helpers';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};

// Begemot (Icebreaker - Fracter): When you install this program, suffer 1 core damage. This program
// gets +1 strength for each core damage you have taken this game. Interface → 1[credit]: Break any
// number of barrier subroutines.
const begemot: CardScript = {
  triggers: { installed: onInstall(({ state }) => void dealDamage(state, 'core', 1, false)) },
  breaker: {
    breaks: 'barrier',
    breakMax: 10, // "any number": no ice has more subroutines than this
    breakCost: () => 1,
    boostCost: 0,
    boostAmount: () => 0,
    // "+1 strength for each core damage you have taken this game": core damage is never healed, so it is the count now
    strengthModifier: state => state.runner.coreDamage,
  },
  liveValue: state => `+${state.runner.coreDamage} strength`,
};

// Cat's Cradle (Icebreaker - Decoder): The rez cost of each piece of code gate ice is increased by
// 1[credit]. Interface → 1[credit]: Break 1 code gate subroutine. 1[credit]: +1 strength.
const catSCradle: CardScript = {
  modifiers: { rezCost: (state, _self, rezzing) => (iceSubtypes(rezzing, state).includes('code gate') ? 1 : 0) },
  breaker: { breaks: 'code gate', breakMax: 1, breakCost: () => 1, boostCost: 1, boostAmount: () => 1 },
};

// Cezve: 2[recurring-credit] (When you install this card and before your turn begins, refill to 2
// hosted credits.) You can spend hosted credits during runs on central servers.
const cezve: CardScript = {
  recurringCredits: 2,
  paysDuringRuns: true,
  paysDuringCentralRunsOnly: true,
  liveValue: (_state, self) => `${counters(self, 'credit')} hosted [credit]`,
};

// Revolver (Icebreaker - Killer - Weapon): When you install this program, place 6 power counters on
// it. Interface → [trash] or hosted power counter: Break 1 sentry subroutine. 2[credit]: +3
// strength.
// The [trash] cost is offered only once no counter is left: trashing with counters left is never better than paying one.
const revolver: CardScript = {
  triggers: { installed: onInstall(({ card }) => place(card, 'power', 6)) },
  breaker: { breaks: 'sentry', breakMax: 1, breakCost: () => 0, breakCounter: 'power', breakOrTrashSelf: true, boostCost: 2, boostAmount: () => 3 },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
};

// Hyperbaric (Icebreaker - Decoder): When you install this program, place 1 power counter on it.
// This program gets +1 strength for each hosted power counter. Interface → 1[credit]: Break 1 code
// gate subroutine. 2[credit]: Place 1 power counter on this program.
const hyperbaric: CardScript = {
  triggers: { installed: onInstall(({ card }) => place(card, 'power', 1)) },
  breaker: { breaks: 'code gate', breakMax: 1, breakCost: () => 1, boostCost: 0, boostAmount: () => 0, strengthModifier: (_state, self) => counters(self, 'power') },
  abilities: [
    {
      label: 'Place 1 power counter on this program.',
      credits: 2,
      resolve: ({ state, card }) => {
        addCounters(card, 'power', 1);
        addLog(state, 'runner', `Hyperbaric: 1 power counter placed on it (strength ${counters(card, 'power')}).`);
      },
    },
  ],
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
};

// Propeller (Icebreaker - Fracter): When you install this program, place 4 power counters on it.
// Interface → 1[credit]: Break 1 barrier subroutine. Hosted power counter: +2 strength.
const propeller: CardScript = {
  triggers: { installed: onInstall(({ card }) => place(card, 'power', 4)) },
  breaker: { breaks: 'barrier', breakMax: 1, breakCost: () => 1, boostCost: 0, boostCounter: 'power', boostAmount: () => 2 },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
};

export const midnightSunRunnerProgramsScripts: Record<string, CardScript> = {
  '33007': begemot,
  '33016': catSCradle,
  '33017': cezve,
  '33018': revolver,
  '33026': hyperbaric,
  '33027': propeller,
};
