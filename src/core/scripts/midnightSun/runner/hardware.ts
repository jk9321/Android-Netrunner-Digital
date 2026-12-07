import { addLog } from '../../../engine/log';
import { breachOutsideRun } from '../../../engine/actions/run';
import { dealDamage } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import { breakBlocker, encounteredIce, markSubroutinesBroken } from '../../../engine/ice';
import { activeIceScript } from '../../../engine/lostAbilities';
import { addCounters, counters, currentMark, identifyMark, loseCredits, removeCounters } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, choice, choiceQuestion, prompts } from '../../steps';
import { isInstalled, place, type } from '../../liberation/runner/helpers';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};

// Ghosttongue (Cybernetic): When you install this hardware, suffer 1 core damage. The play cost of
// each event is lowered by 1[credit].
const ghosttongue: CardScript = {
  triggers: { installed: onInstall(({ state }) => void dealDamage(state, 'core', 1, false)) },
  modifiers: { playCost: (_state, _self, playing) => (type(playing) === 'event' ? -1 : 0) },
};

// Marrow (Console - Cybernetic): +1[mu] You get +3 maximum hand size. When you install this
// hardware, suffer 1 core damage. Whenever the Corp scores an agenda, sabotage 1. (The Corp trashes
// 1 card of their choice from HQ or the top of R&D.) Limit 1 console per player.
const marrowFlow = prompts({
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 1), a.ids)),
});

const marrow: CardScript = {
  modifiers: { memory: 1, handSize: 3 },
  triggers: {
    installed: onInstall(({ state }) => void dealDamage(state, 'core', 1, false)),
    agenda_scored: ctx => void marrowFlow.askIf(ctx, 'sabotage', sabotageQuestion(ctx.state, 1), { x: 1 }),
  },
  ...marrowFlow.script,
};

// PAN-Weave (Cybernetic): When you install this hardware, suffer 1 meat damage. The first time each
// turn you make a successful run on HQ, the Corp loses 1[credit]. If they do, gain 1[credit].
const pANWeave: CardScript = {
  firstEachTurn: { successful_run: (_state, e) => e.server === 'hq' },
  triggers: {
    installed: onInstall(({ state }) => void dealDamage(state, 'meat', 1, false)),
    successful_run: ({ state, card }, e) => {
      if (e.server !== 'hq' || !firstThisTurn(state, card)) return;
      if (loseCredits(state, 'corp', 1) < 1) return;
      gainCredits(state, 'runner', 1);
      addLog(state, 'runner', 'PAN-Weave: the Corp lost 1 [credit] and the Runner gained 1 [credit].');
    },
  },
};

// Virtuoso (Console): +1[mu] When your turn begins, identify your mark. (If you don’t have a mark,
// a random central server becomes your mark for this turn.) The first time each turn you make a
// successful run on your mark, if that server is HQ, access 1 additional card when you breach HQ.
// Otherwise, breach HQ when the run ends. Limit 1 console per player.
const virtuosoBreachKey = (id: string) => `virtuoso-breach:${id}`;

const virtuoso: CardScript = {
  modifiers: { memory: 1 },
  firstEachTurn: { successful_run: (state, e) => e.server === currentMark(state) },
  triggers: {
    turn_begins: ({ state, card }, e) => {
      if (e.side === 'runner' && isInstalled(state, card)) identifyMark(state, 'Virtuoso');
    },
    successful_run: ({ state, card }, e) => {
      if (e.server !== currentMark(state) || !firstThisTurn(state, card)) return;
      if (e.server === 'hq') {
        if (state.activeRun) state.activeRun.extraAccesses += 1;
        addLog(state, 'runner', 'Virtuoso: access 1 additional card when you breach HQ.');
      } else {
        state.turnFlags[virtuosoBreachKey(card.instanceId)] = 1;
        addLog(state, 'runner', 'Virtuoso: the Runner will breach HQ when the run ends.');
      }
    },
    run_ends: ({ state, card }) => {
      const key = virtuosoBreachKey(card.instanceId);
      if (!state.turnFlags[key] || state.activeRun) return;
      delete state.turnFlags[key];
      breachOutsideRun(state, 'hq');
    },
  },
  liveValue: state => `Mark: ${currentMark(state) ?? 'none'}`,
};

// Endurance (Console - Vehicle): +2[mu] When you install this hardware, place 3 power counters on
// it. The first time each turn you make a successful run, place 1 power counter on this hardware. 2
// hosted power counters: Break up to 2 subroutines. Limit 1 console per player.
const enduranceBreakable = (ctx: EffectContext): number[] => {
  const { state, card } = ctx;
  const ice = encounteredIce(state);
  const encounter = state.activeRun?.encounter;
  if (!ice || !encounter || breakBlocker(state, ice, card)) return [];
  return encounter.broken.flatMap((b, i) => (b || activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, [i]) ? [] : [i]));
};

const enduranceFlow = prompts({
  break: choice(({ state, card }, a) => {
    const ice = encounteredIce(state);
    if (!ice || a.optionId === 'none' || counters(card, 'power') < 2) return;
    const chosen = a.optionId.split(',').map(Number);
    if (activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, chosen)) return;
    removeCounters(card, 'power', 2);
    addLog(state, 'runner', `Runner spent 2 power counters on Endurance to break ${chosen.length} subroutine(s).`);
    markSubroutinesBroken(state, chosen, card);
  }),
});

const endurance: CardScript = {
  modifiers: { memory: 2 },
  firstEachTurn: { successful_run: () => true },
  triggers: {
    installed: onInstall(({ card }) => place(card, 'power', 3)),
    successful_run: ({ state, card }) => {
      if (!firstThisTurn(state, card)) return;
      addCounters(card, 'power', 1);
      addLog(state, 'runner', 'Endurance: 1 power counter placed on it.');
    },
  },
  abilities: [
    {
      label: '2 hosted power counters: break up to 2 subroutines.',
      canUse: ctx => {
        const encounter = ctx.state.activeRun?.encounter;
        if (!encounter || ctx.state.activeRun?.phase !== 'encounter_ice' || encounter.resolvingIndex !== null) return 'Only while encountering ice, before subroutines fire';
        if (counters(ctx.card, 'power') < 2) return 'Needs 2 hosted power counters';
        return enduranceBreakable(ctx).length > 0 ? null : 'No subroutine Endurance can break';
      },
      resolve: ctx => {
        const open = enduranceBreakable(ctx);
        const ice = encounteredIce(ctx.state)!;
        const pairs: number[][] = [];
        for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) pairs.push([open[i], open[j]]);
        const allowed = [...pairs.filter(p => !activeIceScript(ctx.state, ice)?.breakRestriction?.(ctx.state, ice, ctx.card, p)), ...open.map(i => [i])];
        enduranceFlow.choice(ctx, 'break', choiceQuestion('runner', 'Endurance: break which subroutines?', allowed.map(p => ({ id: p.join(','), label: `Subroutine${p.length > 1 ? 's' : ''} ${p.map(i => i + 1).join(' and ')}` }))));
      },
    },
  ],
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...enduranceFlow.script,
};

export const midnightSunRunnerHardwareScripts: Record<string, CardScript> = {
  '33005': ghosttongue,
  '33006': marrow,
  '33014': pANWeave,
  '33015': virtuoso,
  '33025': endurance,
};
