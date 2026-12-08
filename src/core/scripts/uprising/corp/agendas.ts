import { checkAgendaVictory } from '../../../engine/helpers';
import { CardInstance } from '../../../types/card';
import { signalReveal } from '../../../engine/signals';
import { addLog } from '../../../engine/log';
import { runnerSeesRd } from '../../../engine/rdKnowledge';
import { RunFlag, setRunFlag } from '../../../engine/flags';
import { addCounters, agendaPoints, counters, drawForEffect, forfeitAgenda, gainFromCard, noteRevealed, purgeVirusCounters, removeCounters } from '../../../engine/cardEffects';
import { firstThisTurn } from '../../../engine/triggers';
import { CardScript, EffectContext } from '../../types';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, isSelf, title, yesNo } from '../../liberation/corp/helpers';

const onScore = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { card: CardInstance }) => isSelf(ctx, e.card) && fn(ctx);

// Megaprix Qualifier: When you score this agenda, if there is another copy of Megaprix Qualifier in
// either playerʼs score area, place 1 agenda counter on this agenda. While this agenda has a hosted
// agenda counter, it is worth 1 more agenda point.
// Its counter is never removed by any card in the pool, so the extra point is set once as it is placed.
const MEGAPRIX = '26096';
const megaprixQualifier: CardScript = {
  triggers: {
    agenda_scored: onScore(({ state, card }) => {
      const others = [...state.corp.scoreArea, ...state.runner.scoreArea].filter(c => c.cardCode === MEGAPRIX && c !== card);
      if (others.length === 0) return;
      addCounters(card, 'agenda', 1);
      card.asAgendaPoints = agendaPoints(card) + 1;
      state.corp.score += 1;
      addLog(state, 'corp', 'Megaprix Qualifier: 1 agenda counter placed on it; it is worth 1 more agenda point.');
      checkAgendaVictory(state); // 7 points wins at once (rules 1.17.2)
    }),
  },
};

// Project Vacheron (Research): [interrupt] → When this agenda would be added to the Runnerʼs score
// area from anywhere except Archives, instead it is added to their score area with 4 hosted agenda
// counters. While this agenda is in the Runnerʼs score area with 1 or more hosted agenda counters,
// it is worth 0 agenda points and gains “When the Runnerʼs turn begins, remove 1 hosted agenda
// counter.“
const projectVacheron: CardScript = {
  onStolenInterrupt: (state, self, fromArchives) => {
    if (fromArchives) return;
    addCounters(self, 'agenda', 4);
    self.asAgendaPoints = 0;
    addLog(state, 'corp', 'Project Vacheron: added to the Runner\'s score area with 4 agenda counters, worth 0 points while it has any.');
  },
  activeInRunnerScoreArea: (state, self) => state.runner.scoreArea.includes(self) && counters(self, 'agenda') > 0,
  triggers: {
    turn_begins: ({ state, card }, e) => {
      if (e.side !== 'runner' || !state.runner.scoreArea.includes(card) || counters(card, 'agenda') === 0) return;
      removeCounters(card, 'agenda', 1);
      addLog(state, 'runner', `Project Vacheron: 1 agenda counter removed (${counters(card, 'agenda')} left).`);
      if (counters(card, 'agenda') > 0) return;
      delete card.asAgendaPoints;
      state.runner.score += agendaPoints(card);
      addLog(state, 'runner', `Project Vacheron is now worth ${agendaPoints(card)} agenda points to the Runner.`);
      checkAgendaVictory(state); // rules 10.3.1c
    },
  },
  liveValue: (state, card) => (state.runner.scoreArea.includes(card) ? `${counters(card, 'agenda')} agenda counter(s)` : 'Stolen: 4 agenda counters, 0 points until they are gone'),
};

// Flower Sermon: When you score this agenda, place 5 agenda counters on it. Once per turn → Hosted
// agenda counter: Reveal the top card of R&D. Draw 2 cards. Add 1 card from HQ to the top of R&D.
const flowerFlow = prompts({
  top: cards(({ state }, a) => {
    const card = state.corp.hq.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    state.corp.hq.splice(state.corp.hq.indexOf(card), 1);
    state.corp.rd.unshift(card);
    addLog(state, 'corp', 'Flower Sermon: Corp added 1 card from HQ to the top of R&D.');
  }),
});
const flowerSermon: CardScript = {
  triggers: { agenda_scored: onScore(({ card }) => addCounters(card, 'agenda', 5)) },
  abilities: [
    {
      label: 'Hosted agenda counter: reveal the top card of R&D, draw 2 cards, add 1 card from HQ to the top of R&D',
      counters: { type: 'agenda', count: 1 },
      oncePerTurn: true,
      resolve: ctx => {
        const { state } = ctx;
        const top = state.corp.rd[0];
        if (top) {
          runnerSeesRd(state, top);
          addLog(state, 'corp', `Flower Sermon: Corp revealed ${title(top)} from the top of R&D.`);
          noteRevealed(state, 'corp', [top]);
          signalReveal(state, 'corp', [top]);
        }
        drawForEffect(state, 'corp', 2, 'Flower Sermon');
        if (state.corp.hq.length > 0) flowerFlow.cards(ctx, 'top', cardsQuestion('corp', 'Flower Sermon: add 1 card from HQ to the top of R&D.', ids(state.corp.hq), 1, 1));
      },
    },
  ],
  ...flowerFlow.script,
};

// Bellona (Expansion): As an additional cost to steal this agenda, the Runner must pay 5[credit].
// When you score this agenda, gain 5[credit].
const bellona: CardScript = {
  stealCost: (_state, self, agenda) => (agenda.instanceId === self.instanceId ? { credits: 5 } : null),
  triggers: { agenda_scored: onScore(({ state, card }) => gainFromCard(state, 'corp', 5, card)) },
};

// Transport Monopoly (Initiative): When you score this agenda, place 2 agenda counters on it. Once
// per turn → Hosted agenda counter: This run cannot be declared successful. (This effect does not
// cause the run to become unsuccessful.) Use this ability only during a run.
const transportMonopoly: CardScript = {
  triggers: { agenda_scored: onScore(({ card }) => addCounters(card, 'agenda', 2)) },
  abilities: [
    {
      label: 'Hosted agenda counter: this run cannot be declared successful',
      counters: { type: 'agenda', count: 1 },
      oncePerTurn: true,
      canUse: ({ state }) => (state.activeRun && !state.activeRun.accessOnly ? null : 'Use this ability only during a run'),
      resolve: ({ state }) => {
        if (!state.activeRun) return;
        setRunFlag(state.activeRun, RunFlag.cannotBeSuccessful);
        addLog(state, 'corp', 'Transport Monopoly: this run cannot be declared successful.');
      },
    },
  ],
};

// Cyberdex Sandbox (Security): The first time each turn you purge virus counters, gain 4[credit].
// When you score this agenda, you may purge virus counters.
const sandboxFlow = prompts({
  purge: choice(({ state }, a) => {
    if (a.optionId !== 'yes') return;
    const removed = purgeVirusCounters(state);
    addLog(state, 'corp', `Corp purged virus counters (Cyberdex Sandbox): ${removed} removed.`);
  }),
});
const cyberdexSandbox: CardScript = {
  firstEachTurn: { virus_purged: () => true },
  triggers: {
    agenda_scored: onScore(ctx => sandboxFlow.choice(ctx, 'purge', choiceQuestion('corp', 'Cyberdex Sandbox: purge virus counters?', yesNo('Purge virus counters')))),
    virus_purged: ({ state, card }) => {
      if (!state.corp.scoreArea.includes(card) || !firstThisTurn(state, card)) return;
      gainFromCard(state, 'corp', 4, card);
    },
  },
  ...sandboxFlow.script,
};

// False Lead (Security): Forfeit this agenda: If the Runner has 2 or more [click] remaining, they
// lose [click][click].
const falseLead: CardScript = {
  abilities: [
    {
      label: 'Forfeit False Lead: if the Runner has 2 or more [click], they lose [click][click]',
      canUse: ({ state, card }) => (state.corp.scoreArea.includes(card) ? null : 'Only from your score area'),
      resolve: ({ state, card }) => {
        forfeitAgenda(state, card);
        addLog(state, 'corp', 'Corp forfeited False Lead.');
        if (state.runner.clicks < 2) return;
        state.runner.clicks -= 2;
        addLog(state, 'corp', 'The Runner lost [click][click] (False Lead).');
      },
    },
  ],
};

export const uprisingCorpAgendasScripts: Record<string, CardScript> = {
  '26096': megaprixQualifier,
  '26097': projectVacheron,
  '26106': flowerSermon,
  '26114': bellona,
  '26121': transportMonopoly,
  '26128': cyberdexSandbox,
  '26129': falseLead,
};
