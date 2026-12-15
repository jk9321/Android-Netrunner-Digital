import { withSource } from '../signals';
import { AdvanceCardAction, RezCardAction, ScoreAgendaAction } from '../../types/actions';
import { GameState } from '../../types/state';
import { CardInstance } from '../../types/card';
import { activeCards, fireTrigger } from '../triggers';
import {
  advancementRequirement,
  agendaPoints,
  availableCredits,
  bumpTurnFlag,
  enforceInstallLimits,
  refillRecurring,
  rezCost,
  spendCredits,
  turnFlag,
  mayRez,
  TurnFlag,
  registerSettledScore,
  whenSettled,
} from '../cardEffects';
import { cardDef } from '../../cards';
import { activeIceScript } from '../lostAbilities';
import { getCardScript } from '../../scripts';
import { addLog } from '../log';
import {
  checkAgendaVictory,
  findInstalledCorpCard,
  illegal,
  isAdvanceable,
  removeCard,
  requireActionPhase,
  requireClicks,
  turnKey,
  iceAtPosition,
} from '../helpers';
import { noteAgendaOrigin } from '../holdRecord';

export function advanceCard(state: GameState, action: AdvanceCardAction): void {
  if (action.player !== 'corp') illegal('Only Corp can advance');
  requireActionPhase(state, 'corp');
  requireClicks(state, 'corp');
  if (state.corp.credits < 1) illegal('Not enough credits to advance');

  const found = findInstalledCorpCard(state, action.cardInstanceId);
  if (!found || found.server.id !== action.serverId) illegal('Card not found in that server');
  const { card, server } = found;
  if (!isAdvanceable(card)) illegal('This card cannot be advanced');

  state.corp.clicks -= 1;
  state.corp.credits -= 1;
  const hadCounters = card.advancementCounters > 0;
  card.advancementCounters += 1;

  addLog(state, 'corp', `Corp spent [click] and 1 [credit] to advance a card in ${server.name} (now ${card.advancementCounters} counters).`);
  fireTrigger(state, { type: 'advanced', card, hadCounters });
}

/** Scoring is a separate Corp choice, available in their own turn once the requirement is met. */
export function scoreAgenda(state: GameState, action: ScoreAgendaAction): void {
  if (action.player !== 'corp') illegal('Only Corp can score agendas');
  // Also in the paid ability window before the turn begins (rules 5.6.1b)
  if (state.turnStep?.kind !== 'corp_turn_start') requireActionPhase(state, 'corp');

  const found = findInstalledCorpCard(state, action.cardInstanceId);
  if (!found || found.location !== 'root') illegal('Agenda not found in a server root');
  const blocked = scoreBlocker(state, found.card);
  if (blocked) illegal(blocked);
  payAndScore(state, found.card);
}

/** Why this installed agenda can't be scored now, outside the timing of the score action (also for "you may score it": Big Deal), or null. */
export function scoreBlocker(state: GameState, card: CardInstance): string | null {
  if (cardDef(card).type_code !== 'agenda') return 'Only agendas can be scored';
  if (turnFlag(state, TurnFlag.cannotScore)) return 'You cannot score agendas for the remainder of the turn';
  if (card.cannotScoreTurn === turnKey(state)) return 'You cannot score this agenda this turn';
  const requirement = advancementRequirement(state, card);
  if (card.advancementCounters < requirement) return `Needs ${requirement} advancement counters to score`;
  return getCardScript(card.cardCode)?.scoreCostBlocker?.(state, card) ?? null;
}

/**
 * Scores an agenda that scoreBlocker allows: its additional costs (Word on the Street), then its own (Azef Protocol),
 * which may ask first and then calls completeScore.
 */
export function payAndScore(state: GameState, card: CardInstance): void {
  for (const c of activeCards(state, 'runner')) getCardScript(c.cardCode)?.payScoreCost?.({ state, card: c, side: 'runner' }, card);
  const own = getCardScript(card.cardCode);
  if (own?.payOwnScoreCost) return own.payOwnScoreCost({ state, card, side: 'corp' });
  scoreAfterCost(state, card.instanceId);
}

/**
 * Scores an agenda once its additional cost is paid: at once, or after the reactions to paying it resolve (Ob
 * Superheavy Logistics searching after Azef Protocol's trash: rules 1.16.10c), when paying asked a question.
 */
export function scoreAfterCost(state: GameState, cardInstanceId: string): void {
  if (state.pendingPrompts.length) whenSettled(state, { type: 'complete_score', cardId: cardInstanceId });
  else completeScore(state, cardInstanceId);
}

registerSettledScore((state, id) => completeScore(state, id));

/** Scores an agenda whose costs are paid: moves it to the score area and fires "when scored" (scoreAgenda, CardScript.payOwnScoreCost). */
export function completeScore(state: GameState, cardInstanceId: string): void {
  const found = findInstalledCorpCard(state, cardInstanceId);
  if (!found || found.location !== 'root') return;
  const { card, server } = found;
  const def = cardDef(card);
  noteAgendaOrigin(state, card, 'root', 'scored');
  removeCard(server.root, card);
  card.isRezzed = true;
  delete card.faceUp;
  // Advancement counters on a scored agenda go back to the bank (rules 1.17.5); "when scored"
  // abilities still see the last known count (1.17.8), passed in the event below.
  const advanced = card.advancementCounters;
  card.advancementCounters = 0;
  card.scoredTurn = turnKey(state);
  state.corp.scoreArea.push(card);
  const pts = agendaPoints(card);
  state.corp.score += pts;
  bumpTurnFlag(state, TurnFlag.agendaPointsScored, pts);
  bumpTurnFlag(state, TurnFlag.agendasScoredOrStolen);
  if (card.installedTurn !== turnKey(state)) bumpTurnFlag(state, TurnFlag.scoredNotInstalledThisTurn);
  addLog(state, 'corp', `Corp scored ${def.title} for ${pts} agenda point(s)! Total: ${state.corp.score}`);
  checkAgendaVictory(state);
  if (!state.winner) fireTrigger(state, { type: 'agenda_scored', card, serverId: server.id, advancementCounters: advanced });
}

export function rezCard(state: GameState, action: RezCardAction): void {
  if (action.player !== 'corp') illegal('Only Corp can rez cards');

  const found = findInstalledCorpCard(state, action.cardInstanceId);
  if (!found) illegal('Card to rez not found');
  const { card, server, location } = found;
  if (card.isRezzed) illegal('Card already rezzed');
  if (state.pendingPrompts.length > 0) illegal('Waiting on a decision');

  const def = cardDef(card);
  if (def.type_code === 'agenda') illegal('Agendas cannot be rezzed');
  if (!mayRez(state, card)) illegal('You cannot rez this card this turn');

  // During an encounter players may only use paid abilities (rules 6.9.3b)
  if (state.activeRun?.phase === 'encounter_ice') illegal('Cards cannot be rezzed during an encounter');

  if (location === 'ice') {
    // Ice can only be rezzed while the Runner is approaching it.
    const run = state.activeRun;
    const approached =
      run && run.phase === 'approach_ice' && run.server === server.id ? iceAtPosition(state) ?? null : null;
    // Rime: rezzed like a non-ice card during runs against its server
    const likeNonIce = !!run && !run.accessOnly && run.server === server.id && !!getCardScript(card.cardCode)?.rezzesLikeNonIce;
    if (!likeNonIce && (!approached || approached.instanceId !== card.instanceId)) {
      illegal('Ice can only be rezzed while the Runner is approaching it');
    }
  }

  const cost = rezCost(state, card);
  const purpose = { kind: 'rez' as const, card };
  const script = getCardScript(card.cardCode);
  const blocker = script?.rezBlocker
    ? script.rezBlocker(state, card, cost)
    : availableCredits(state, 'corp', purpose) < cost
      ? 'Not enough credits to rez'
      : null;
  if (blocker) illegal(blocker);

  if (script?.payRez) {
    // Additional or alternative costs (Plutus, Biawak); the script finishes the rez
    script.payRez({ state, card, side: 'corp' }, cost);
    return;
  }
  spendCredits(state, 'corp', cost, purpose);
  addLog(state, 'corp', `Corp spent ${cost} [credit] to rez ${def.title}.`, undefined, 'rez');
  completeRez(state, card);
}

/** Finishes a paid rez (after payment, or a script's alternative cost). */
export function completeRez(state: GameState, card: CardInstance): void {
  rezForFree(state, card);
}

/**
 * Rezzes a card without paying (rez action after payment, or "ignoring all
 * costs") and fires rez triggers, including "when you rez this ice during a
 * run against this server" (Ping): that triggers on any rez during such a
 * run, paid or by a card ability (rules 8.1.2b), e.g. Send a Message.
 */
export function rezForFree(state: GameState, card: CardInstance): void {
  card.isRezzed = true;
  // Rezzed, it is faceup and the Runner sees it; they may remember it if it is derezzed (rules 1.12.5)
  card.runnerKnows = true;
  delete card.faceUp;
  if (cardDef(card).type_code === 'ice') bumpTurnFlag(state, TurnFlag.iceRezzed);
  refillRecurring(card);
  enforceInstallLimits(state, card);
  fireTrigger(state, { type: 'rezzed', card });
  const server = findInstalledCorpCard(state, card.instanceId)?.server;
  if (server && state.activeRun?.server === server.id) {
    withSource(card, () => activeIceScript(state, card)?.onRezDuringRunOnServer?.({ state, card, side: 'corp' }));
  }
}
