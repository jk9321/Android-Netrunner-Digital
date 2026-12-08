import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { stealIgnoringCosts } from '../../../engine/actions/run';
import { giveTags, installedRunnerCards, trashInstalledRunnerCard } from '../../../engine/damage';
import { turnKey } from '../../../engine/helpers';
import { encounteredIce, iceStrength } from '../../../engine/ice';
import { firstThisTurn } from '../../../engine/triggers';
import { RunFlag, runFlag, setRunFlag } from '../../../engine/flags';
import {
  addCounters,
  availableCredits,
  counters,
  derez,
  drawForEffect,
  loadCredits,
  removeCounters,
  removeFromGame,
  spendCredits,
  trashInstalledCard,
  TurnFlag,
} from '../../../engine/cardEffects';
import { trashTopOfRD } from '../../liberation/corp/helpers';
import { CardScript, EffectContext } from '../../types';
import { cardNameOptions, gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { hasKeyword, ids, isInstalled, title, type, yesNo } from '../../liberation/runner/helpers';

export const runnerTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'runner' && isInstalled(ctx.state, ctx.card)) fn(ctx);
};
export const onSteal = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext) => {
  if (isInstalled(ctx.state, ctx.card)) fn(ctx);
};

// Climactic Showdown: When your turn begins, remove this resource from the game. Choose a server
// protected by ice. The Corp may trash 1 piece of ice protecting that server. If they do not, the
// first time this turn you breach either R&D or HQ, access 2 additional cards.
const climacticFlow = prompts({
  server: choice((ctx, a) => {
    const server = ctx.state.corp.servers[a.optionId];
    if (!server || server.ice.length === 0) return;
    addLog(ctx.state, 'runner', `Climactic Showdown: Runner chose ${server.name}.`);
    climacticFlow.cards(ctx, 'ice', cardsQuestion('corp', `Climactic Showdown: you may trash 1 piece of ice protecting ${server.name}. If you do not, the Runner's first breach of HQ or R&D this turn accesses 2 more cards.`, ids(server.ice), 0, 1));
  }),
  ice: cards(({ state }, a) => {
    const ice = Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === a.ids[0]);
    if (ice) {
      trashInstalledCard(state, ice);
      addLog(state, 'corp', 'Corp trashed a piece of ice (Climactic Showdown).');
      return;
    }
    state.turnFlags[TurnFlag.firstCentralBreachBonus] = (state.turnFlags[TurnFlag.firstCentralBreachBonus] ?? 0) + 2;
    addLog(state, 'corp', 'Corp did not trash ice: the Runner\'s first breach of HQ or R&D this turn accesses 2 additional cards (Climactic Showdown).');
  }),
});

const climacticShowdown: CardScript = {
  triggers: {
    turn_begins: runnerTurnBegins(ctx => {
      removeFromGame(ctx.state, ctx.card);
      addLog(ctx.state, 'runner', 'Runner removed Climactic Showdown from the game.');
      const servers = Object.values(ctx.state.corp.servers).filter(s => s.ice.length > 0);
      if (servers.length > 0)
        climacticFlow.choice(ctx, 'server', choiceQuestion('runner', 'Climactic Showdown: choose a server protected by ice.', servers.map(s => ({ id: s.id, label: s.name }))));
    }),
  },
  ...climacticFlow.script,
};

/** Companion upkeep (Fencer Fueno, Trickster Taka): when your turn ends with 3 or more hosted credits, pay or suffer `otherwise`. */
export function companionUpkeep(label: string, pay: { id: string; label: string; can: (s: GameState) => boolean; resolve: (ctx: EffectContext) => void }) {
  const flow = prompts({
    upkeep: choice((ctx, a) => {
      if (a.optionId === pay.id && pay.can(ctx.state)) return pay.resolve(ctx);
      trashInstalledRunnerCard(ctx.state, ctx.card);
      addLog(ctx.state, 'runner', `Runner trashed ${label}.`);
    }),
  });
  const trigger = (ctx: EffectContext, e: { side: string }) => {
    if (e.side !== 'runner' || !isInstalled(ctx.state, ctx.card) || counters(ctx.card, 'credit') < 3) return;
    const options = [...(pay.can(ctx.state) ? [{ id: pay.id, label: pay.label }] : []), { id: 'trash', label: `Trash ${label}` }];
    flow.choice(ctx, 'upkeep', choiceQuestion('runner', `${label} has 3 or more hosted credits: ${pay.label.toLowerCase()} or trash it.`, options));
  };
  return { trigger, script: flow.script };
}
export const placeCredit = (label: string) => ({ state, card }: EffectContext) => {
  loadCredits(state, card, 1);
  addLog(state, 'runner', `${label}: 1 [credit] placed on it.`);
};

// Fencer Fueno (Companion - Virtual): When your turn begins and whenever you steal an agenda, place
// 1[credit] on this resource. Whenever you make a successful run, you can spend hosted credits for
// the remainder of that run. When your turn ends, if there are 3 or more hosted credits, you must
// pay 1[credit] or trash this resource.
const fencerUpkeep = companionUpkeep('Fencer Fueno', {
  id: 'pay',
  label: 'Pay 1 [credit]',
  can: s => availableCredits(s, 'runner') >= 1,
  resolve: ({ state }) => {
    spendCredits(state, 'runner', 1);
    addLog(state, 'runner', 'Runner paid 1 [credit] to keep Fencer Fueno.');
  },
});
const fencerFueno: CardScript = {
  paysDuringRuns: true,
  paysAfterSuccessOnly: true,
  triggers: {
    turn_begins: runnerTurnBegins(placeCredit('Fencer Fueno')),
    agenda_stolen: onSteal(placeCredit('Fencer Fueno')),
    discard_phase_ends: fencerUpkeep.trigger,
  },
  ...fencerUpkeep.script,
};

// Trickster Taka (Companion - Stealth - Virtual): When your turn begins and whenever you steal an
// agenda, place 1[credit] on this resource. You can spend hosted credits to use programs during
// runs. When your turn ends, if there are 3 or more hosted credits, you must take 1 tag or trash
// this resource.
const takaUpkeep = companionUpkeep('Trickster Taka', { id: 'tag', label: 'Take 1 tag', can: () => true, resolve: ({ state }) => giveTags(state, 1) });
const tricksterTaka: CardScript = {
  paysFor: (state, _self, purpose) => purpose.kind === 'program' && !!state.activeRun && !state.activeRun.accessOnly,
  triggers: {
    turn_begins: runnerTurnBegins(placeCredit('Trickster Taka')),
    agenda_stolen: onSteal(placeCredit('Trickster Taka')),
    discard_phase_ends: takaUpkeep.trigger,
  },
  ...takaUpkeep.script,
};

// The Nihilist (Connection - Seedy): The first time each turn you install a virus program, place 2
// virus counters on this resource. When your turn begins, you may remove any 2 virus counters from
// your installed cards. If you do, draw 2 cards unless the Corp trashes the top card of R&D.
const isVirusProgram = (card: CardInstance) => type(card) === 'program' && hasKeyword(card, 'virus');
const virusHosts = (state: GameState) => installedRunnerCards(state).filter(c => counters(c, 'virus') > 0);
const virusTotal = (state: GameState) => installedRunnerCards(state).reduce((n, c) => n + counters(c, 'virus'), 0);

const nihilistFlow = prompts({
  start: choice((ctx, a) => {
    if (a.optionId === 'yes') askNihilistCounter(ctx, 2);
  }),
  counter: cards<{ left: number }>((ctx, a, data) => {
    const host = virusHosts(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (!host) return;
    removeCounters(host, 'virus', 1);
    if (data.left > 1) return askNihilistCounter(ctx, data.left - 1);
    addLog(ctx.state, 'runner', 'The Nihilist: Runner removed 2 virus counters.');
    nihilistFlow.choice(ctx, 'corp', choiceQuestion('corp', 'The Nihilist: trash the top card of R&D, or the Runner draws 2 cards.', [
      ...(ctx.state.corp.rd.length > 0 ? [{ id: 'trash', label: 'Trash the top card of R&D' }] : []),
      { id: 'draw', label: 'The Runner draws 2 cards' },
    ]));
  }),
  corp: choice(({ state }, a) => {
    if (a.optionId === 'trash' && state.corp.rd.length > 0) trashTopOfRD(state, 'The Nihilist');
    else drawForEffect(state, 'runner', 2, 'The Nihilist');
  }),
});
const askNihilistCounter = (ctx: EffectContext, left: number) =>
  nihilistFlow.cards(ctx, 'counter', cardsQuestion('runner', `The Nihilist: remove a virus counter from which card (${left} left)?`, ids(virusHosts(ctx.state)), 1, 1), { left });

const theNihilist: CardScript = {
  firstEachTurn: { installed: (_state, e) => isVirusProgram(e.card) },
  triggers: {
    installed: (ctx, e) => {
      if (!isVirusProgram(e.card) || !firstThisTurn(ctx.state, ctx.card)) return;
      addCounters(ctx.card, 'virus', 2);
      addLog(ctx.state, 'runner', 'The Nihilist: 2 virus counters placed on it.');
    },
    turn_begins: runnerTurnBegins(ctx => {
      if (virusTotal(ctx.state) >= 2) nihilistFlow.choice(ctx, 'start', choiceQuestion('runner', 'The Nihilist: remove 2 virus counters to draw 2 cards unless the Corp trashes the top card of R&D?', yesNo('Remove 2 virus counters')));
    }),
  },
  ...nihilistFlow.script,
};

// “Baklan” Bochkin (Connection): The first time you encounter a piece of ice during each run, place
// 1 power counter on this resource. [trash], X hosted power counters: Derez the ice you are
// encountering if its strength is X or less. Take 1 tag.
// X is the encountered ice's strength (at least 0): the card is trashed with its counters as part of the cost.
const baklanX = (state: GameState) => {
  const ice = encounteredIce(state);
  return ice ? Math.max(0, iceStrength(state, ice)) : null;
};
const baklanBochkin: CardScript = {
  triggers: {
    encounter_ice: ({ state, card }) => {
      if (runFlag(state, RunFlag.encounters) !== 1) return;
      addCounters(card, 'power', 1);
      addLog(state, 'runner', '“Baklan” Bochkin: 1 power counter placed on it.');
    },
  },
  abilities: [
    {
      label: 'Derez the ice you are encountering if its strength is X or less; take 1 tag',
      trashSelf: true,
      canUse: ({ state, card }) => {
        const x = baklanX(state);
        if (x === null) return 'Use this while encountering a piece of ice';
        return counters(card, 'power') >= x ? null : `Needs ${x} power counter(s)`;
      },
      resolve: ({ state }) => {
        const ice = encounteredIce(state);
        if (ice?.isRezzed) {
          derez(state, ice);
          addLog(state, 'runner', `“Baklan” Bochkin: Runner derezzed ${title(ice)}.`);
        }
        giveTags(state, 1);
      },
    },
  ],
};

// The Class Act (Connection - Ritzy): When a discard phase ends, if you installed this resource
// this turn, draw 4 cards. [interrupt] → The first time each turn you would draw any number of
// cards, look at the top X cards of your stack. Add 1 of those cards to the bottom of your stack. X
// is equal to the number of cards you would draw plus 1.
// The draw happens first; then the Runner picks 1 of the drawn cards and the next card of the stack to go to the
// bottom (the other stays or comes to the grip): the same cards end up drawn as looking first.
const classActFlow = prompts({
  bottom: cards<{ drawn: string[]; next: string }>(({ state }, a, data) => {
    const chosen = a.ids[0];
    if (!chosen || chosen === data.next) {
      const next = state.runner.stack.find(c => c.instanceId === data.next);
      if (next) {
        state.runner.stack.splice(state.runner.stack.indexOf(next), 1);
        state.runner.stack.push(next);
      }
    } else {
      const card = state.runner.grip.find(c => c.instanceId === chosen);
      const next = state.runner.stack[0];
      if (!card || next?.instanceId !== data.next) return;
      state.runner.grip.splice(state.runner.grip.indexOf(card), 1);
      state.runner.stack.shift();
      state.runner.grip.push(next);
      state.runner.stack.push(card);
    }
    addLog(state, 'runner', 'The Class Act: Runner added 1 card to the bottom of the stack.');
  }),
});

const theClassAct: CardScript = {
  firstEachTurn: { cards_drawn: (_state, e) => e.side === 'runner' },
  triggers: {
    discard_phase_ends: ({ state, card }) => {
      if (card.installedTurn !== turnKey(state) || !isInstalled(state, card)) return;
      drawForEffect(state, 'runner', 4, 'The Class Act');
    },
    cards_drawn: (ctx, e) => {
      const { state } = ctx;
      if (e.side !== 'runner' || !firstThisTurn(state, ctx.card)) return;
      const next = state.runner.stack[0];
      const drawn = e.ids.filter(id => state.runner.grip.some(c => c.instanceId === id));
      if (!next && drawn.length === 0) return;
      classActFlow.cards(ctx, 'bottom', cardsQuestion('runner', 'The Class Act: add 1 of these cards (those you drew and the next card of the stack) to the bottom of your stack.', [...drawn, ...(next ? [next.instanceId] : [])], 1, 1), {
        drawn,
        next: next?.instanceId ?? '',
      });
    },
  },
  ...classActFlow.script,
};

// The Artist (Connection): Once per turn → [click]: Gain 2[credit]. Once per turn → [click]:
// Install 1 program or piece of hardware from your grip, paying 1[credit] less.
const artistTargets = (state: GameState) => installableRunnerCards(state, state.runner.grip.filter(c => type(c) === 'program' || type(c) === 'hardware'), 1);
const artistFlow = prompts({
  install: cards((ctx, a) => {
    const card = artistTargets(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (card) artistFlow.installRunner(ctx, card.instanceId, 'host', 1, a.trashFirst);
  }),
  host: choice<RunnerHostData>((ctx, a, _data, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

const theArtist: CardScript = {
  abilities: [
    {
      label: 'Gain 2 [credit]',
      clicks: 1,
      oncePerTurn: true,
      resolve: ({ state }) => {
        gainCredits(state, 'runner', 2);
        addLog(state, 'runner', 'Runner gained 2 [credit] (The Artist).');
      },
    },
    {
      label: 'Install 1 program or piece of hardware from your grip, paying 1 [credit] less',
      clicks: 1,
      oncePerTurn: true,
      canUse: ({ state }) => (artistTargets(state).length > 0 ? null : 'No program or hardware in your grip you can install'),
      resolve: ctx => artistFlow.runnerInstall(ctx, 'install', { message: 'The Artist: install 1 program or piece of hardware, paying 1 [credit] less.', candidateIds: ids(artistTargets(ctx.state)), min: 1, max: 1 }),
    },
  ],
  ...artistFlow.script,
};

// Whistleblower (Connection): Whenever you make a successful run, you may trash this resource to
// choose a card name. The next time this run you access an agenda with the chosen name, steal it,
// ignoring all costs. (You are no longer accessing it.)
const whistleKey = (id: string) => `whistleblower:${id}:`;
const whistleFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes' || !isInstalled(ctx.state, ctx.card)) return;
    trashInstalledRunnerCard(ctx.state, ctx.card);
    whistleFlow.choice(ctx, 'name', choiceQuestion('runner', 'Whistleblower: choose a card name.', cardNameOptions(d => d.type_code === 'agenda')));
  }),
  name: choice(({ state, card }, a) => {
    const run = state.activeRun;
    if (!run) return;
    setRunFlag(run, whistleKey(card.instanceId) + a.optionId);
    run.runEffects.push({ cardCode: card.cardCode, instanceId: card.instanceId });
    addLog(state, 'runner', `Whistleblower: Runner named ${a.optionId}.`);
  }),
});

const whistleblower: CardScript = {
  delayedRunTriggers: ['card_accessed'],
  triggers: {
    successful_run: ctx => {
      if (isInstalled(ctx.state, ctx.card)) whistleFlow.choice(ctx, 'use', choiceQuestion('runner', 'Whistleblower: trash it to choose a card name? The next agenda with that name you access this run is stolen.', yesNo('Trash Whistleblower')));
    },
    card_accessed: ({ state, card }, e) => {
      const run = state.activeRun;
      const key = run && Object.keys(run.runFlags ?? {}).find(k => k.startsWith(whistleKey(card.instanceId)));
      if (!run || !key || type(e.card) !== 'agenda' || title(e.card) !== key.slice(whistleKey(card.instanceId).length)) return;
      run.runFlags = Object.fromEntries(Object.entries(run.runFlags ?? {}).filter(([k]) => k !== key));
      if (stealIgnoringCosts(state, e.card)) addLog(state, 'runner', `Whistleblower: Runner stole ${title(e.card)}, ignoring all costs.`);
    },
  },
  ...whistleFlow.script,
};

export const downfallRunnerResourcesScripts: Record<string, CardScript> = {
  '26006': climacticShowdown,
  '26007': fencerFueno,
  '26008': theNihilist,
  '26009': tricksterTaka,
  '26017': baklanBochkin,
  '26018': theClassAct,
  '26027': theArtist,
  '26030': whistleblower,
};
