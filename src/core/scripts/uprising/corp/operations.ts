import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { removeCard, revealInHand } from '../../../engine/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { dealDamage, giveTags, installedRunnerCards } from '../../../engine/damage';
import { endTheRun } from '../../../engine/runEnd';
import { corpTrashFromHQ, noteRevealed, removeFromGame, TurnFlag } from '../../../engine/cardEffects';
import { pushRemovedFromGame } from '../../../engine/signals';
import { CardScript, EffectContext } from '../../types';
import { answerUnlessPays, installCorpChoice, takeFromRD, unlessPaysQuestion } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts, psi, trace } from '../../steps';
import { archivesCards, hasKeyword, ids, installable, title, type } from '../../liberation/corp/helpers';

const ranSuccessfullyLastTurn = (state: GameState) => state.runnerLastTurnRuns.some(r => r.successful);
/** A lockdown's effect lasts while it is active (state.corp.lockdown); playing it does nothing else. */
const lockdownPlayed = ({ state, card }: EffectContext) => addLog(state, 'corp', `${title(card)} is the active lockdown until the Corp's next turn begins.`);
/** Root of a remote server: never ice (Kakurenbo, Digital Rights Management). */
const REMOTE_ROOT = { remoteRootOnly: true } as const;
const rootInstallable = (state: GameState, from: CardInstance[]) => installable(state, from.filter(c => type(c) !== 'ice'), REMOTE_ROOT);

// NEXT Activation Command (Lockdown): Play only if there is no active lockdown. This operation is
// not trashed until your next turn begins. Each piece of ice gets +2 strength. The Runner cannot
// use non-icebreaker cards to break subroutines.
const nEXTActivationCommand: CardScript = {
  onPlay: lockdownPlayed,
  modifiers: {
    iceStrength: (_state, _self, ice) => (type(ice) === 'ice' ? 2 : 0),
    onlyIcebreakersBreak: true,
  },
};

// Scapenet (Gray Ops): Play only if the Runner made a successful run during their last turn.
// Trace[7]. If successful, remove 1 installed chip or virtual card from the game.
const scapenetTargets = (state: GameState) => installedRunnerCards(state).filter(c => hasKeyword(c, 'chip') || hasKeyword(c, 'virtual'));

const scapenetFlow = prompts({
  trace: trace((ctx, success) => {
    const targets = scapenetTargets(ctx.state);
    if (success && targets.length > 0) scapenetFlow.cards(ctx, 'remove', cardsQuestion('corp', 'Scapenet: remove 1 installed chip or virtual card from the game.', ids(targets), 1, 1));
  }),
  remove: cards(({ state }, a) => {
    const target = scapenetTargets(state).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    removeFromGame(state, target);
    addLog(state, 'corp', `Scapenet: ${title(target)} was removed from the game.`);
  }),
});

const scapenet: CardScript = {
  canPlay: ({ state }) => (ranSuccessfullyLastTurn(state) ? null : 'The Runner did not make a successful run during their last turn'),
  onPlay: ctx => scapenetFlow.trace(ctx, 'trace', 7),
  ...scapenetFlow.script,
};

// Hyoubu Precog Manifold (Lockdown - Psi): Play only if there is no active lockdown. This operation
// is not trashed until your next turn begins. When you play this operation, choose a server.
// Whenever the Runner makes a successful run on the chosen server, play a Psi Game. (Players
// secretly bid 0–2[credit]. Then each player reveals and spends their bid.) If the bids differ, end
// the run.
const precogFlow = prompts({
  server: choice(({ state, card }, a) => {
    const server = state.corp.servers[a.optionId];
    if (!server) return;
    card.chosenServerId = server.id;
    addLog(state, 'corp', `Hyoubu Precog Manifold: Corp chose ${server.name}.`);
  }),
  psi: psi(({ state }, match) => {
    if (!match && state.activeRun) endTheRun(state);
  }),
});

const hyoubuPrecogManifold: CardScript = {
  liveValue: (state, card) => (card.chosenServerId ? (state.corp.servers[card.chosenServerId]?.name ?? '') : ''),
  onPlay: ctx =>
    precogFlow.choice(
      ctx,
      'server',
      choiceQuestion(
        'corp',
        'Hyoubu Precog Manifold: choose a server.',
        Object.values(ctx.state.corp.servers).map(s => ({ id: s.id, label: s.name })),
      ),
    ),
  triggers: {
    successful_run: (ctx, e) => {
      if (ctx.state.corp.lockdown?.instanceId !== ctx.card.instanceId || e.server !== ctx.card.chosenServerId) return;
      precogFlow.psiGame(ctx, 'psi');
    },
  },
  ...precogFlow.script,
};

// Kakurenbo (Triple): As an additional cost to play this operation, spend [click][click]. Trash any
// number of cards from HQ. Turn all cards in Archives facedown. You may install 1 card from
// Archives in the root of a remote server and place 2 advancement counters on it. Remove this
// operation from the game.
const kakurenboFlow = prompts({
  trash: cards((ctx, a) => {
    if (a.ids.length > 0) {
      corpTrashFromHQ(ctx.state, a.ids);
      addLog(ctx.state, 'corp', `Corp trashed ${a.ids.length} card(s) from HQ (Kakurenbo).`);
    }
    kakurenboFacedown(ctx);
  }),
  pick: cards((ctx, a) => {
    if (!a.ids[0] || !kakurenboFlow.corpInstall(ctx, a.ids[0], 'server', REMOTE_ROOT)) kakurenboDone(ctx);
  }),
  server: choice<InstallData>((ctx, a, data, source) => {
    if (installCorpChoice(ctx.state, source, a.raw, REMOTE_ROOT)) {
      const card = Object.values(ctx.state.corp.servers).flatMap(s => s.root).find(c => c.instanceId === data.cardId);
      if (card) {
        card.advancementCounters += 2;
        addLog(ctx.state, 'corp', 'Kakurenbo: 2 advancement counters placed on the installed card.');
      }
    }
    kakurenboDone(ctx);
  }),
});

function kakurenboFacedown(ctx: EffectContext): void {
  const { archives } = ctx.state.corp;
  const turned = archives.faceUp.filter(c => c !== ctx.card);
  archives.faceUp = archives.faceUp.filter(c => c === ctx.card);
  archives.faceDown.push(...turned);
  addLog(ctx.state, 'corp', 'Kakurenbo: all cards in Archives were turned facedown.');
  const options = rootInstallable(ctx.state, archivesCards(ctx.state).filter(c => c !== ctx.card));
  if (options.length === 0) return kakurenboDone(ctx);
  kakurenboFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Kakurenbo: you may install 1 card from Archives in the root of a remote server (with 2 advancement counters).', ids(options), 0, 1));
}

function kakurenboDone({ state, card }: EffectContext): void {
  if (!removeCard(state.corp.archives.faceUp, card)) return;
  pushRemovedFromGame(state, 'discard', card);
  addLog(state, 'corp', 'Kakurenbo was removed from the game.');
}

const kakurenbo: CardScript = {
  extraClicks: 2,
  onPlay: ctx => {
    const hq = ctx.state.corp.hq;
    if (hq.length === 0) return kakurenboFacedown(ctx);
    kakurenboFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Kakurenbo: trash any number of cards from HQ.', ids(hq), 0, hq.length));
  },
  ...kakurenboFlow.script,
};

// Digital Rights Management: Play only if the Runner did not make a successful run on HQ during
// their last turn. Search R&D for 1 agenda and reveal it. (Shuffle R&D after searching it.) Add
// that agenda to HQ. You may install 1 card from HQ in the root of a remote server. You cannot
// score agendas for the remainder of the turn.
const drmFlow = prompts({
  search: cards((ctx, a) => {
    const { state } = ctx;
    const agenda = a.ids.length ? takeFromRD(state, a.ids[0]) : undefined;
    if (agenda) {
      state.corp.hq.push(agenda);
      revealInHand(state, 'corp', [agenda]);
      addLog(state, 'corp', `Digital Rights Management: Corp revealed ${title(agenda)} and added it to HQ.`);
      noteRevealed(state, 'corp', [agenda]);
    }
    shuffleRD(state);
    const options = rootInstallable(state, state.corp.hq);
    if (options.length > 0) drmFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Digital Rights Management: you may install 1 card from HQ in the root of a remote server.', ids(options), 0, 1));
  }),
  pick: cards((ctx, a) => {
    if (a.ids[0]) drmFlow.corpInstall(ctx, a.ids[0], 'server', REMOTE_ROOT);
  }),
  server: choice<InstallData>((ctx, a, _d, source) => void installCorpChoice(ctx.state, source, a.raw, REMOTE_ROOT)),
});

const digitalRightsManagement: CardScript = {
  canPlay: ({ state }) =>
    state.runnerLastTurnRuns.some(r => r.successful && r.server === 'hq') ? 'The Runner made a successful run on HQ during their last turn' : null,
  onPlay: ctx => {
    ctx.state.turnFlags[TurnFlag.cannotScore] = 1;
    const agendas = ctx.state.corp.rd.filter(c => type(c) === 'agenda');
    drmFlow.cards(ctx, 'search', cardsQuestion('corp', 'Digital Rights Management: search R&D for 1 agenda.', ids(agendas), 0, 1));
  },
  ...drmFlow.script,
};

// SYNC Rerouting (Lockdown): Play only if there is no active lockdown. This operation is not
// trashed until your next turn begins. Whenever a run begins, give the Runner 1 tag unless they pay
// 4[credit].
const syncFlow = prompts({
  pay: choice(({ state }, a) => answerUnlessPays(state, 4, a.optionId, () => giveTags(state, 1), 'SYNC Rerouting')),
});

const sYNCRerouting: CardScript = {
  onPlay: lockdownPlayed,
  triggers: {
    run_begins: ctx => {
      if (ctx.state.corp.lockdown?.instanceId !== ctx.card.instanceId) return;
      if (!syncFlow.askIf(ctx, 'pay', unlessPaysQuestion(ctx, 4, 'take 1 tag'))) giveTags(ctx.state, 1);
    },
  },
  ...syncFlow.script,
};

// Argus Crackdown (Lockdown - Gray Ops): Play only if there is no active lockdown. This operation
// is not trashed until your next turn begins. Whenever the Runner makes a successful run on a
// server protected by ice, do 2 meat damage.
const argusCrackdown: CardScript = {
  onPlay: lockdownPlayed,
  triggers: {
    successful_run: ({ state, card }, e) => {
      if (state.corp.lockdown?.instanceId !== card.instanceId || (state.corp.servers[e.server]?.ice.length ?? 0) === 0) return;
      addLog(state, 'corp', 'Argus Crackdown: 2 meat damage.');
      dealDamage(state, 'meat', 2);
    },
  },
};

// NAPD Cordon (Lockdown): Play only if there is no active lockdown. This operation is not trashed
// until your next turn begins. As an additional cost to steal an agenda, the Runner must pay
// 4[credit] plus 2[credit] for each advancement counter on that agenda.
const nAPDCordon: CardScript = {
  onPlay: lockdownPlayed,
  stealCost: (state, self, agenda) => (state.corp.lockdown?.instanceId === self.instanceId ? { credits: 4 + 2 * agenda.advancementCounters } : null),
};

export const uprisingCorpOperationsScripts: Record<string, CardScript> = {
  '26103': nEXTActivationCommand,
  '26104': scapenet,
  '26110': hyoubuPrecogManifold,
  '26111': kakurenbo,
  '26117': digitalRightsManagement,
  '26118': sYNCRerouting,
  '26126': argusCrackdown,
  '26130': nAPDCordon,
};
