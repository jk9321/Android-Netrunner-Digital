import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { dealDamage, trashInstalledRunnerCard } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import { counters, drawForEffect, removeCounters } from '../../../engine/cardEffects';
import { breakBlocker, encounteredIce, markSubroutinesBroken } from '../../../engine/ice';
import { activeIceScript } from '../../../engine/lostAbilities';
import { CardScript, EffectContext } from '../../types';
import { resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, choice, choiceQuestion, prompts } from '../../steps';
import { centralServers, isInstalled, place, spendLoad } from '../../liberation/runner/helpers';

/** "When you install this hardware": the handler runs only for this card. */
const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};

const madeSuccessfulCentralRun = (state: GameState) => state.runsThisTurn.some(r => r.successful && centralServers.includes(r.server));

// Time Bomb (Weapon): Install only if you made a successful run on a central server this turn. When
// you install this hardware, place 1 power counter on it. When your turn begins, if there are 3 or
// more hosted power counters, trash this hardware and sabotage 3. (The Corp trashes 3 cards of their
// choice from HQ and/or the top of R&D.) Otherwise, place 1 power counter on this hardware.
const timeBombFlow = prompts({
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 3), a.ids)),
});

const timeBomb: CardScript = {
  canInstall: ({ state }) => (madeSuccessfulCentralRun(state) ? null : 'Install only if you made a successful run on a central server this turn'),
  triggers: {
    installed: onInstall(({ card }) => place(card, 'power', 1)),
    turn_begins: (ctx, e) => {
      const { state, card } = ctx;
      if (e.side !== 'runner' || !isInstalled(state, card)) return;
      if (counters(card, 'power') < 3) return void place(card, 'power', 1);
      trashInstalledRunnerCard(state, card);
      addLog(state, 'runner', 'Time Bomb went off and was trashed.');
      timeBombFlow.askIf(ctx, 'sabotage', sabotageQuestion(state, 3), { x: 3 });
    },
  },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...timeBombFlow.script,
};

// Poison Vial (Weapon): When you install this hardware, load 3 power counters onto it. When it is
// empty, trash it. Hosted power counter: Break up to 2 subroutines. Use this ability only if you have
// already broken a subroutine during this encounter.
const vialBreakable = (ctx: EffectContext): number[] => {
  const { state, card } = ctx;
  const ice = encounteredIce(state);
  const encounter = state.activeRun?.encounter;
  if (!ice || !encounter || breakBlocker(state, ice, card)) return [];
  return encounter.broken.flatMap((b, i) => (b || activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, [i]) ? [] : [i]));
};

const vialFlow = prompts({
  break: choice(({ state, card }, a) => {
    const ice = encounteredIce(state);
    if (!ice || a.optionId === 'none' || counters(card, 'power') === 0) return;
    const chosen = a.optionId.split(',').map(Number);
    const restricted = activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, chosen);
    if (restricted) return;
    addLog(state, 'runner', `Runner spent a power counter on Poison Vial to break ${chosen.length} subroutine(s).`);
    markSubroutinesBroken(state, chosen, card);
    spendLoad(state, card);
  }),
});

const poisonVial: CardScript = {
  triggers: { installed: onInstall(({ card }) => place(card, 'power', 3)) },
  abilities: [
    {
      label: 'Hosted power counter: break up to 2 subroutines (only after you broke one this encounter).',
      canUse: ctx => {
        const encounter = ctx.state.activeRun?.encounter;
        if (!encounter || ctx.state.activeRun?.phase !== 'encounter_ice' || encounter.resolvingIndex !== null) return 'Only while encountering ice, before subroutines fire';
        if (!encounter.broken.some(Boolean)) return 'Use this only if you have already broken a subroutine this encounter';
        if (counters(ctx.card, 'power') === 0) return 'No hosted power counter';
        return vialBreakable(ctx).length > 0 ? null : 'No subroutine Poison Vial can break';
      },
      resolve: ctx => {
        const open = vialBreakable(ctx);
        const ice = encounteredIce(ctx.state)!;
        const pairs: number[][] = [];
        for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) pairs.push([open[i], open[j]]);
        const allowed = [...pairs.filter(p => !activeIceScript(ctx.state, ice)?.breakRestriction?.(ctx.state, ice, ctx.card, p)), ...open.map(i => [i])];
        vialFlow.choice(ctx, 'break', choiceQuestion('runner', 'Poison Vial: break which subroutines?', allowed.map(p => ({ id: p.join(','), label: `Subroutine${p.length > 1 ? 's' : ''} ${p.map(i => i + 1).join(' and ')}` }))));
      },
    },
  ],
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...vialFlow.script,
};

// WAKE Implant v2A-JRJ (Cybernetic): When you install this hardware, suffer 1 meat damage. Whenever
// you make a successful run on HQ, place 1 power counter on this hardware. Whenever you breach R&D,
// you may remove up to 3 hosted power counters to access that many additional cards.
const wakeFlow = prompts({
  breach: choice(({ state, card }, a) => {
    const n = Math.min(Number(a.optionId), counters(card, 'power'));
    if (!(n > 0) || !state.activeRun) return;
    removeCounters(card, 'power', n);
    state.activeRun.extraAccesses += n;
    addLog(state, 'runner', `Runner removed ${n} power counter(s) from WAKE Implant to access ${n} additional card(s).`);
  }),
});

const wakeImplant: CardScript = {
  triggers: {
    installed: onInstall(({ state }) => void dealDamage(state, 'meat', 1, false)),
    successful_run: ({ card }, e) => {
      if (e.server === 'hq') place(card, 'power', 1);
    },
    breach_server: (ctx, e) => {
      const n = Math.min(3, counters(ctx.card, 'power'));
      if (e.server !== 'rd' || n === 0) return;
      const options = Array.from({ length: n }, (_, i) => ({ id: String(n - i), label: `Remove ${n - i}: access ${n - i} more` }));
      wakeFlow.choice(ctx, 'breach', choiceQuestion('runner', 'WAKE Implant: remove power counters to access additional cards?', [...options, { id: '0', label: 'No' }]));
    },
  },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...wakeFlow.script,
};

// Zenit Chip JZ-2MJ (Cybernetic - Chip): When you install this hardware, suffer 1 core damage. The
// first time each turn you make a successful run on a central server, draw 1 card.
const zenitChip: CardScript = {
  firstEachTurn: { successful_run: (_state, e) => centralServers.includes(e.server) },
  triggers: {
    installed: onInstall(({ state }) => void dealDamage(state, 'core', 1, false)),
    successful_run: ({ state, card }, e) => {
      if (centralServers.includes(e.server) && firstThisTurn(state, card)) drawForEffect(state, 'runner', 1, 'Zenit Chip JZ-2MJ');
    },
  },
};

// Hippocampic Mechanocytes (Cybernetic): When you install this hardware, place 2 power counters on
// it and suffer 1 meat damage. You get +1 maximum hand size for each hosted power counter.
const hippocampicMechanocytes: CardScript = {
  triggers: {
    installed: onInstall(({ state, card }) => {
      place(card, 'power', 2);
      dealDamage(state, 'meat', 1, false);
    }),
  },
  modifiers: { handSize: (_state, self) => counters(self, 'power') },
  liveValue: (_state, self) => `+${counters(self, 'power')} maximum hand size`,
};

// Basilar Synthgland 2KVJ (Cybernetic): When you install this hardware, suffer 2 core damage. You
// get +1 allotted [click] for each of your turns.
const basilarSynthgland: CardScript = {
  triggers: { installed: onInstall(({ state }) => void dealDamage(state, 'core', 2, false)) },
  modifiers: { allottedClicks: 1 },
};

export const parhelionRunnerHardwareScripts: Record<string, CardScript> = {
  '33069': timeBomb,
  '33077': poisonVial,
  '33078': wakeImplant,
  '33079': zenitChip,
  '33085': hippocampicMechanocytes,
  '33086': basilarSynthgland,
};
