import { addLog } from '../../../engine/log';
import { startRun, runnerTrashInstalledCorpCard } from '../../../engine/actions/run';
import { replaceBreach } from '../../../engine/signals';
import { runnerSeesRd } from '../../../engine/rdKnowledge';
import { encounteredIce, iceStrength } from '../../../engine/ice';
import { addCounters, counters } from '../../../engine/cardEffects';
import { firstThisTurn } from '../../../engine/triggers';
import { gainedSubtypeKey, RunFlag, runFlag, setEncounterFlag, setRunFlag, turnStrengthKey } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { hasKeyword, ids, runSource, title } from '../../liberation/runner/helpers';
import { brokeAllWith, fullyBrokeByCode } from '../../parhelion/runner/programs';

const onInstall = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: { instanceId: string } }) => {
  if (e.card.instanceId === ctx.card.instanceId) fn(ctx);
};

// Chisel (Virus - Trojan): Install only on a piece of ice. Host ice gets −1 strength for each
// hosted virus counter. Whenever you encounter host ice, if its strength is 0 or less, trash it.
// Otherwise, place 1 virus counter on this program.
const chisel: CardScript = {
  installsOnIce: true,
  // Devil Charm (or any strength cut that asks) triggering on the same encounter can resolve first (rules 9.2.8d)
  ordersWithAskers: true,
  liveValue: (_state, card) => `Host ice −${counters(card, 'virus')} strength`,
  modifiers: { iceStrength: (_state, self, ice) => (ice.instanceId === self.hostedOnId ? -counters(self, 'virus') : 0) },
  triggers: {
    encounter_ice: ({ state, card }, e) => {
      if (e.ice.instanceId !== card.hostedOnId) return;
      if (iceStrength(state, e.ice) <= 0) return runnerTrashInstalledCorpCard(state, e.ice, 'Chisel');
      addCounters(card, 'virus', 1);
      addLog(state, 'runner', 'Chisel: 1 virus counter placed on it.');
    },
  },
};

// Stargate: Once per turn → [click]: Run R&D. If successful, instead of breaching R&D, reveal the
// top 3 cards of R&D. Trash 1 of the revealed cards.
const stargateFlow = prompts({
  trash: cards(({ state }, a) => {
    const card = state.corp.rd.slice(0, 3).find(c => c.instanceId === a.ids[0]);
    if (card) runnerTrashInstalledCorpCard(state, card, 'Stargate');
  }),
});

const stargate: CardScript = {
  abilities: [
    {
      label: 'Run R&D; if successful, reveal the top 3 cards of R&D and trash 1 instead of breaching',
      clicks: 1,
      oncePerTurn: true,
      resolve: ctx => {
        startRun(ctx.state, 'rd', { source: runSource(ctx) });
        if (ctx.state.activeRun) replaceBreach(ctx.state, 'none');
      },
    },
  ],
  onRunSuccessful: ctx => {
    const top = ctx.state.corp.rd.slice(0, 3);
    if (top.length === 0) return;
    for (const c of top) runnerSeesRd(ctx.state, c);
    addLog(ctx.state, 'runner', `Stargate revealed ${top.map(title).join(', ')} from the top of R&D.`);
    stargateFlow.cards(ctx, 'trash', cardsQuestion('runner', 'Stargate: trash 1 of the revealed cards.', ids(top), 1, 1));
  },
  ...stargateFlow.script,
};

// Utae (Icebreaker - Decoder): Interface → X[credit]: Break X code gate subroutines. Use this
// ability only once per run. Interface → 1[credit]: Break 1 code gate subroutine. Use this ability
// only if you have 3 or more installed virtual resources. 1[credit]: +1 strength.
// Both break abilities cost 1[credit] per subroutine: each use here breaks 1. "Once per run" holds the X ability to the
// encounter it was first used in, unless the second ability is usable (3 or more virtual resources).
const utaeKey = (id: string) => `utae:${id}`;
const virtualResources = (ctx: { state: EffectContext['state'] }) => ctx.state.runner.rig.resources.filter(c => hasKeyword(c, 'virtual')).length;

const utae: CardScript = {
  liveValue: state => `${virtualResources({ state })} virtual resource(s)`,
  breaker: {
    breaks: 'code gate',
    breakMax: 1,
    breakCost: () => 1,
    boostCost: 1,
    boostAmount: () => 1,
    canInterface: (state, breaker) => {
      if (virtualResources({ state }) >= 3) return null;
      const usedIn = runFlag(state, utaeKey(breaker.instanceId));
      return usedIn && usedIn !== runFlag(state, RunFlag.encounters) ? 'Utae: its X ability was already used this run' : null;
    },
    onBreakUsed: (state, breaker) => {
      if (state.activeRun && !runFlag(state, utaeKey(breaker.instanceId))) setRunFlag(state.activeRun, utaeKey(breaker.instanceId), runFlag(state, RunFlag.encounters));
    },
  },
};

// Bukhgalter (Icebreaker - Killer): Interface → 1[credit]: Break 1 sentry subroutine. 1[credit]: +1
// strength. The first time each turn this program fully breaks a piece of ice, gain 2[credit].
const bukhgalter: CardScript = {
  breaker: { breaks: 'sentry', breakMax: 1, breakCost: () => 1, boostCost: 1, boostAmount: () => 1 },
  firstEachTurn: { ice_fully_broken: fullyBrokeByCode('26016') },
  triggers: {
    ice_fully_broken: ({ state, card }) => {
      if (!brokeAllWith(state, card) || !firstThisTurn(state, card)) return;
      gainCredits(state, 'runner', 2);
      addLog(state, 'runner', 'Runner gained 2 [credit] (Bukhgalter).');
    },
  },
};

// Gauss (Icebreaker - Fracter): When you install this program, it gets +3 strength for the
// remainder of the turn. Interface → 1[credit]: Break 1 barrier subroutine. 2[credit]: +2 strength.
const gauss: CardScript = {
  breaker: { breaks: 'barrier', breakMax: 1, breakCost: () => 1, boostCost: 2, boostAmount: () => 2 },
  triggers: {
    installed: onInstall(({ state, card }) => {
      state.turnFlags[turnStrengthKey(card.instanceId)] = (state.turnFlags[turnStrengthKey(card.instanceId)] ?? 0) + 3;
      addLog(state, 'runner', 'Gauss gets +3 strength for the remainder of the turn.');
    }),
  },
};

// Pelangi (Virus): When you install this program, place 2 virus counters on it. Once per turn →
// Hosted virus counter: Choose an ice subtype. The ice you are encountering gains that subtype for
// the remainder of this encounter.
const pelangiFlow = prompts({
  subtype: choice(({ state }, a) => {
    const encounter = state.activeRun?.encounter;
    const ice = encounteredIce(state);
    if (!encounter || !ice) return;
    setEncounterFlag(encounter, gainedSubtypeKey(a.optionId));
    addLog(state, 'runner', `Pelangi: ${title(ice)} gains ${a.optionId} for the remainder of this encounter.`);
  }),
});

const pelangi: CardScript = {
  triggers: { installed: onInstall(({ card }) => addCounters(card, 'virus', 2)) },
  abilities: [
    {
      label: 'Hosted virus counter: the ice you are encountering gains an ice subtype for this encounter',
      oncePerTurn: true,
      counters: { type: 'virus', count: 1 },
      canUse: ({ state }) => (encounteredIce(state) ? null : 'Use this while encountering a piece of ice'),
      resolve: ctx =>
        pelangiFlow.choice(
          ctx,
          'subtype',
          choiceQuestion('runner', 'Pelangi: choose an ice subtype for the encountered ice.', [
            { id: 'barrier', label: 'Barrier' },
            { id: 'code gate', label: 'Code Gate' },
            { id: 'sentry', label: 'Sentry' },
          ]),
        ),
    },
  ],
  ...pelangiFlow.script,
};

// Rezeki: When your turn begins, gain 1[credit].
const rezeki: CardScript = {
  triggers: {
    turn_begins: ({ state }, e) => {
      if (e.side !== 'runner') return;
      gainCredits(state, 'runner', 1);
      addLog(state, 'runner', 'Runner gained 1 [credit] (Rezeki).');
    },
  },
};


export const downfallRunnerProgramsScripts: Record<string, CardScript> = {
  '26003': chisel,
  '26004': stargate,
  '26005': utae,
  '26016': bukhgalter,
  '26024': gauss,
  '26025': pelangi,
  '26026': rezeki,
};
