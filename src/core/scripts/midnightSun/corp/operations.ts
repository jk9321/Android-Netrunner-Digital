import { CORP_CARDS_ARCHIVED } from '../../../engine/flags';
import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { checkAgendaVictory, findInstalledCorpCard, removeCard, turnKey } from '../../../engine/helpers';
import { trashInstalledRunnerCard, giveTags } from '../../../engine/damage';
import { payAndScore, scoreBlocker } from '../../../engine/actions/corp';
import { installCorpCardFrom } from '../../../engine/actions/install';
import { cannotRezKey, removeTags, trashInstalledCard } from '../../../engine/cardEffects';
import { pushRemovedFromGame } from '../../../engine/signals';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts } from '../../steps';
import { archivesCards, ids, installAmongQuestion, installAndRez, installAndRezOptions, installedCorpCards, title, type, yesNo } from '../../liberation/corp/helpers';

// Big Deal (Terminal): After you resolve this operation, your action phase ends. Place 4
// advancement counters on 1 installed card. You may score that card, if able. Remove this operation
// from the game.
const bigDealFlow = prompts({
  target: cards((ctx, a) => {
    const found = findInstalledCorpCard(ctx.state, a.ids[0] ?? '');
    if (!found) return;
    found.card.advancementCounters += 4;
    addLog(ctx.state, 'corp', `Big Deal: Corp placed 4 advancement counters on a card in ${found.server.name}.`);
    if (found.location === 'root' && !scoreBlocker(ctx.state, found.card))
      bigDealFlow.choice(ctx, 'score', choiceQuestion('corp', `Big Deal: score ${title(found.card)}?`, yesNo('Score it')), { cardId: found.card.instanceId });
  }),
  score: choice<{ cardId: string }>(({ state }, a, data) => {
    const found = findInstalledCorpCard(state, data.cardId);
    if (a.optionId !== 'yes' || !found || scoreBlocker(state, found.card)) return;
    payAndScore(state, found.card);
  }),
});

const bigDeal: CardScript = {
  terminal: true,
  canPlay: ({ state }) => (installedCorpCards(state).length > 0 ? null : 'No installed card to place advancement counters on'),
  onPlay: ctx => {
    bigDealFlow.cards(ctx, 'target', cardsQuestion('corp', 'Big Deal: place 4 advancement counters on 1 installed card.', ids(installedCorpCards(ctx.state)), 1, 1));
    const { state, card } = ctx;
    if (removeCard(state.corp.archives.faceUp, card)) {
      // Never trashed (rules 8.6.6a, 8.6.7): the play-time count for Regenesis is taken back
      const archived = (state.turnFlags[CORP_CARDS_ARCHIVED] ?? 1) - 1;
      if (archived > 0) state.turnFlags[CORP_CARDS_ARCHIVED] = archived;
      else delete state.turnFlags[CORP_CARDS_ARCHIVED];
      pushRemovedFromGame(state, 'discard', card);
      addLog(state, 'corp', 'Big Deal was removed from the game.');
    }
  },
  ...bigDealFlow.script,
};

// Mitosis (Double): As an additional cost to play this operation, spend [click]. Install up to 2
// cards from HQ, creating a new remote server each time. Place 2 advancement counters on each of
// those cards. You cannot score or rez either of those cards this turn.
const mitosisCandidates = (state: GameState) => state.corp.hq.filter(c => type(c) !== 'operation');

const mitosisFlow = prompts({
  install: cards(({ state }, a) => {
    for (const id of a.ids) {
      const card = state.corp.hq.find(c => c.instanceId === id);
      if (!card) continue;
      installCorpCardFrom(state, card, state.corp.hq, null, false);
      card.advancementCounters += 2;
      card.cannotScoreTurn = turnKey(state);
      state.turnFlags[cannotRezKey(card.instanceId)] = 1;
      addLog(state, 'corp', 'Mitosis: Corp installed a card in a new remote server with 2 advancement counters.');
    }
  }),
});

const mitosis: CardScript = {
  extraClicks: 1,
  onPlay: ctx => {
    const hq = mitosisCandidates(ctx.state);
    if (hq.length > 0) mitosisFlow.cards(ctx, 'install', cardsQuestion('corp', 'Mitosis: install up to 2 cards from HQ, each in a new remote server, with 2 advancement counters each.', ids(hq), 0, 2));
  },
  ...mitosisFlow.script,
};

// Backroom Machinations (Gray Ops): As an additional cost to play this operation, remove 1 tag. Add
// this operation to your score area as an agenda worth 1 agenda point.
const backroomMachinations: CardScript = {
  canPlay: ({ state }) => (state.runner.tags > 0 ? null : 'Remove 1 tag to play Backroom Machinations (additional cost): the Runner has none'),
  onPlay: ({ state, card }) => {
    removeTags(state, 1);
    addLog(state, 'corp', 'Corp removed 1 tag (Backroom Machinations).');
    if (!removeCard(state.corp.archives.faceUp, card)) return;
    card.asAgendaPoints = 1;
    state.corp.scoreArea.push(card);
    state.corp.score += 1;
    addLog(state, 'corp', `Backroom Machinations was added to the Corp's score area as an agenda worth 1 point. Total: ${state.corp.score}`);
    checkAgendaVictory(state);
  },
};

// Extract (Transaction): Gain 6[credit]. You may trash 1 of your installed cards to gain 3[credit].
const extractFlow = prompts({
  trash: cards(({ state }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    const name = target.isRezzed ? title(target) : 'an installed card';
    trashInstalledCard(state, target);
    gainCredits(state, 'corp', 3);
    addLog(state, 'corp', `Corp trashed ${name} and gained 3 [credit] (Extract).`);
  }),
});

const extract: CardScript = {
  onPlay: ctx => {
    gainCredits(ctx.state, 'corp', 6);
    addLog(ctx.state, 'corp', 'Corp gained 6 [credit] (Extract).');
    const installed = installedCorpCards(ctx.state);
    if (installed.length > 0) extractFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Extract: you may trash 1 of your installed cards to gain 3 [credit].', ids(installed), 0, 1));
  },
  ...extractFlow.script,
};

// Mutually Assured Destruction (Triple): As an additional cost to play this operation, spend
// [click][click]. Trash any number of your rezzed cards. Give the Runner 1 tag for each card
// trashed this way.
const madFlow = prompts({
  trash: cards(({ state }, a) => {
    const targets = installedCorpCards(state).filter(c => c.isRezzed && a.ids.includes(c.instanceId));
    for (const c of targets) trashInstalledCard(state, c);
    if (targets.length === 0) return;
    addLog(state, 'corp', `Corp trashed ${targets.map(title).join(', ')} (Mutually Assured Destruction).`);
    giveTags(state, targets.length);
  }),
});

const mutuallyAssuredDestruction: CardScript = {
  extraClicks: 2,
  liveValue: state => `Up to ${installedCorpCards(state).filter(c => c.isRezzed).length} tag(s)`,
  onPlay: ctx => {
    const rezzed = installedCorpCards(ctx.state).filter(c => c.isRezzed);
    if (rezzed.length > 0) madFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Mutually Assured Destruction: trash any number of your rezzed cards. The Runner takes 1 tag for each.', ids(rezzed), 0, rezzed.length));
  },
  ...madFlow.script,
};

// Trust Operation (Gray Ops): Play only if the Runner is tagged. Trash 1 installed resource.
// Install and rez 1 card from Archives, ignoring all costs.
const rezzableFromArchives = (state: GameState) =>
  archivesCards(state).filter((c: CardInstance) => type(c) !== 'operation' && type(c) !== 'agenda' && installAndRezOptions(state, c, 0, true).length > 0);

const trustFlow = prompts({
  resource: cards((ctx, a) => {
    const resource = ctx.state.runner.rig.resources.find(c => c.instanceId === a.ids[0]);
    if (resource) {
      trashInstalledRunnerCard(ctx.state, resource);
      addLog(ctx.state, 'corp', `Corp trashed ${title(resource)} (Trust Operation).`);
    }
    askTrustInstall(ctx);
  }),
  archives: cards((ctx, a) => {
    const card = rezzableFromArchives(ctx.state).find(c => c.instanceId === a.ids[0]);
    if (card) trustFlow.askIf(ctx, 'server', installAmongQuestion(ctx.state, card.instanceId, installAndRezOptions(ctx.state, card, 0, true)), { cardId: card.instanceId, install: true });
  }),
  server: choice<InstallData>(({ state }, a, data) => installAndRez(state, data.cardId, a.optionId, 0, true)),
});

function askTrustInstall(ctx: EffectContext): void {
  const candidates = rezzableFromArchives(ctx.state);
  if (candidates.length > 0) trustFlow.cards(ctx, 'archives', cardsQuestion('corp', 'Trust Operation: install and rez 1 card from Archives, ignoring all costs.', ids(candidates), 1, 1));
}

const trustOperation: CardScript = {
  canPlay: ({ state }) => (state.runner.tags > 0 ? null : 'Play only if the Runner is tagged'),
  onPlay: ctx => {
    const resources = ctx.state.runner.rig.resources;
    if (resources.length > 0) trustFlow.cards(ctx, 'resource', cardsQuestion('corp', 'Trust Operation: trash 1 installed resource.', ids(resources), 1, 1));
    else askTrustInstall(ctx);
  },
  ...trustFlow.script,
};

export const midnightSunCorpOperationsScripts: Record<string, CardScript> = {
  '33038': bigDeal,
  '33046': mitosis,
  '33055': backroomMachinations,
  '33063': extract,
  '33064': mutuallyAssuredDestruction,
  '33065': trustOperation,
};
