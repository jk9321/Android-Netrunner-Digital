import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { turnKey } from '../../../engine/helpers';
import { shuffleRunnerStack } from '../../../engine/signals';
import { iceSubtypes } from '../../../engine/ice';
import { abilityPurpose, addCounters, counters, removeCounters, spendCredits, stealthCredits, swapIce, useOncePerTurn } from '../../../engine/cardEffects';
import { firstThisTurn } from '../../../engine/triggers';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { bypassIfStill, centralServers, hasKeyword, ids, title, type, yesNo } from '../../liberation/runner/helpers';
import { brokeAllWith, fullyBrokeByCode } from '../../parhelion/runner/programs';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};
const installedThisTurn = (state: GameState, card: CardInstance) => card.installedTurn === turnKey(state);
const virtualResources = (state: GameState) => state.runner.rig.resources.filter(c => hasKeyword(c, 'virtual')).length;

// Odore (Icebreaker - Killer): Interface → 2[credit]: Break any number of sentry subroutines.
// Interface → 0[credit]: Break 1 sentry subroutine. Use this ability only if you have 3 or more
// installed virtual resources. 3[credit]: +3 strength.
const odore: CardScript = {
  liveValue: state => `${virtualResources(state)} virtual resource(s)`,
  breaker: {
    breaks: 'sentry',
    breakMax: 99,
    breakCost: () => 2,
    altBreak: state => (virtualResources(state) >= 3 ? { cost: 0, max: 1 } : null),
    boostCost: 3,
    boostAmount: () => 3,
  },
};

// Afterimage (Icebreaker - Killer): Once per turn → When you encounter a sentry, you may pay
// 2[credit] to bypass it. Spend credits only from stealth cards to use this ability. Interface →
// 1[credit]: Break up to 2 sentry subroutines. 1[credit]: +2 strength. Spend credits only from
// stealth cards to use this ability.
const afterimageKey = (card: CardInstance) => `afterimage:${card.instanceId}`;
const afterimageFlow = prompts({
  bypass: choice<{ iceId: string }>(({ state, card }, a, d) => {
    if (a.optionId !== 'yes' || stealthCredits(state, card) < 2 || !useOncePerTurn(state, afterimageKey(card))) return;
    spendCredits(state, 'runner', 2, abilityPurpose(card, true));
    addLog(state, 'runner', 'Runner paid 2 [credit] from stealth cards to bypass with Afterimage.');
    bypassIfStill(state, d.iceId);
  }),
});

const afterimage: CardScript = {
  turnLimitSpent: (state, card) => Boolean(state.turnFlags[afterimageKey(card)]),
  breaker: { breaks: 'sentry', breakMax: 2, breakCost: () => 1, boostCost: 1, boostAmount: () => 2, boostStealthOnly: true },
  triggers: {
    encounter_ice: (ctx, e) => {
      if (!iceSubtypes(e.ice, ctx.state).includes('sentry') || ctx.state.turnFlags[afterimageKey(ctx.card)] || stealthCredits(ctx.state, ctx.card) < 2) return;
      afterimageFlow.choice(ctx, 'bypass', choiceQuestion('runner', `Afterimage: pay 2 [credit] from stealth cards to bypass ${title(e.ice)}?`, yesNo('Pay 2 [credit] and bypass')), { iceId: e.ice.instanceId });
    },
  },
  ...afterimageFlow.script,
};

// Makler (Icebreaker - Fracter): Interface → 2[credit]: Break up to 2 barrier subroutines.
// 2[credit]: +2 strength. The first time each turn this program fully breaks a piece of ice, gain
// 1[credit].
const makler: CardScript = {
  breaker: { breaks: 'barrier', breakMax: 2, breakCost: () => 2, boostCost: 2, boostAmount: () => 2 },
  firstEachTurn: { ice_fully_broken: fullyBrokeByCode('26080') },
  triggers: {
    ice_fully_broken: ({ state, card }) => {
      if (!brokeAllWith(state, card) || !firstThisTurn(state, card)) return;
      gainCredits(state, 'runner', 1);
      addLog(state, 'runner', 'Runner gained 1 [credit] (Makler).');
    },
  },
};

// Cordyceps (Virus): When you install this program, place 2 virus counters on it. Once per turn →
// When you make a successful run on a central server, you may remove 1 hosted virus counter to swap
// 1 piece of ice protecting that server with another installed piece of ice.
const cordycepsKey = (card: CardInstance) => `cordyceps:${card.instanceId}`;
const allIce = (state: GameState) => Object.values(state.corp.servers).flatMap(s => s.ice);
const cordycepsFlow = prompts({
  pick: cards<{ server: string }>((ctx, a, d) => {
    const ice = ctx.state.corp.servers[d.server]?.ice.find(c => c.instanceId === a.ids[0]);
    if (!ice) return;
    const others = allIce(ctx.state).filter(c => c !== ice);
    cordycepsFlow.cards(ctx, 'other', cardsQuestion('runner', 'Cordyceps: swap it with which other installed piece of ice?', ids(others), 1, 1), { iceId: ice.instanceId });
  }),
  other: cards<{ iceId: string }>(({ state, card }, a, d) => {
    if (!a.ids[0] || counters(card, 'virus') < 1 || !useOncePerTurn(state, cordycepsKey(card))) return;
    removeCounters(card, 'virus', 1);
    addLog(state, 'runner', 'Runner removed 1 virus counter from Cordyceps.');
    swapIce(state, d.iceId, a.ids[0]);
  }),
});

const cordyceps: CardScript = {
  turnLimitSpent: (state, card) => Boolean(state.turnFlags[cordycepsKey(card)]),
  liveValue: (_state, card) => `${counters(card, 'virus')} virus counters`,
  triggers: {
    installed: onInstall(({ card }) => addCounters(card, 'virus', 2)),
    successful_run: (ctx, e) => {
      const server = ctx.state.corp.servers[e.server];
      if (!centralServers.includes(e.server) || !server || server.ice.length === 0 || allIce(ctx.state).length < 2) return;
      if (counters(ctx.card, 'virus') < 1 || ctx.state.turnFlags[cordycepsKey(ctx.card)]) return;
      cordycepsFlow.cards(ctx, 'pick', cardsQuestion('runner', `Cordyceps: you may remove 1 virus counter to swap a piece of ice protecting ${server.name} with another installed piece of ice.`, ids(server.ice), 0, 1), { server: e.server });
    },
  },
  ...cordycepsFlow.script,
};

// Euler (Icebreaker - Decoder): Interface → 0[credit]: Break 1 code gate subroutine. Use this
// ability only if this program was installed this turn. Interface → 2[credit]: Break up to 2 code
// gate subroutines. 1[credit]: +1 strength.
const euler: CardScript = {
  breaker: {
    breaks: 'code gate',
    breakMax: 2,
    breakCost: () => 2,
    altBreak: (state, breaker) => (installedThisTurn(state, breaker) ? { cost: 0, max: 1 } : null),
    boostCost: 1,
    boostAmount: () => 1,
  },
};

// Mantle (Stealth): 1[recurring-credit] You can spend hosted credits to use hardware and programs.
const mantle: CardScript = {
  recurringCredits: 1,
  paysFor: (_state, _self, purpose) => purpose.kind === 'program' || purpose.kind === 'hardware',
};

// Penrose (Icebreaker - Decoder - Fracter): Interface → 1[credit]: Break 1 barrier subroutine. Use
// this ability only if this program was installed this turn. Interface → 1[credit]: Break 1 code
// gate subroutine. 1[credit]: +3 strength. Spend credits only from stealth cards to use this
// ability.
const penrose: CardScript = {
  breaker: {
    breaks: 'code gate',
    alsoBreaks: (state, breaker) => (installedThisTurn(state, breaker) ? 'barrier' : null),
    breakMax: 1,
    breakCost: () => 1,
    boostCost: 1,
    boostAmount: () => 3,
    boostStealthOnly: true,
  },
};

// Self-modifying Code: 2[credit], [trash]: Search your stack for 1 program. Install it. (Shuffle
// your stack after searching it.)
const smcFlow = prompts({
  search: cards((ctx, a) => {
    const program = ctx.state.runner.stack.find(c => c.instanceId === a.ids[0]);
    if (program) smcFlow.installRunner(ctx, program.instanceId, 'host', 0, a.trashFirst);
    shuffleRunnerStack(ctx.state);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

const selfModifyingCode: CardScript = {
  abilities: [
    {
      label: 'Search your stack for 1 program and install it',
      credits: 2,
      trashSelf: true,
      resolve: ctx => {
        const programs = installableRunnerCards(ctx.state, ctx.state.runner.stack.filter(c => type(c) === 'program'));
        if (programs.length === 0) return shuffleRunnerStack(ctx.state);
        smcFlow.runnerInstall(ctx, 'search', { message: 'Self-modifying Code: install 1 program from your stack.', candidateIds: ids(programs), min: 0, max: 1 });
      },
    },
  ],
  ...smcFlow.script,
};

export const uprisingRunnerProgramsScripts: Record<string, CardScript> = {
  '26071': odore,
  '26079': afterimage,
  '26080': makler,
  '26086': cordyceps,
  '26087': euler,
  '26088': mantle,
  '26089': penrose,
  '26090': selfModifyingCode,
};
