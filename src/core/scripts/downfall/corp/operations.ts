import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { signalReveal } from '../../../engine/signals';
import { addLog } from '../../../engine/log';
import { dealDamage, installedRunnerCards, registerDamageFollowUp, trashInstalledRunnerCard } from '../../../engine/damage';
import { findCardAnywhere, fromSetAside, revealInHand, setAside } from '../../../engine/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { isIcebreaker } from '../../../engine/ice';
import { availableCredits, drawForEffect, noteRevealed, spendCredits, takeBadPublicity } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { cardNameOptions, corpInstallOptions, gainCredits, installCorpChoice, takeFromRD } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts } from '../../steps';
import { ids, installable, installAmongQuestion, installedCorpCards, placeAdvancement, title, type } from '../../liberation/corp/helpers';

const ranSuccessfullyLastTurn = (state: GameState) => state.runnerLastTurnRuns.some(r => r.successful);

// Fully Operational: Gain 2[credit] or draw 2 cards. Repeat this process for each remote server
// that has a card in its root and is protected by ice.
const fullyOperationalRemotes = (state: GameState) => Object.values(state.corp.servers).filter(s => s.isRemote && s.root.length > 0 && s.ice.length > 0).length;
const fullyOperationalTimes = (state: GameState) => 1 + fullyOperationalRemotes(state);
// Spells out the base resolution, so "2 times" with one iced remote doesn't read as "one per remote".
const fullyOperationalLive = (state: GameState) => {
  const remotes = fullyOperationalRemotes(state);
  const times = 1 + remotes;
  return `${times} time${times === 1 ? '' : 's'}: once + ${remotes} remote${remotes === 1 ? '' : 's'} with ice and a card in its root`;
};

const fullyFlow = prompts({
  pick: choice<{ left: number }>((ctx, a, data) => {
    if (a.optionId === 'draw') drawForEffect(ctx.state, 'corp', 2, 'Fully Operational');
    else {
      gainCredits(ctx.state, 'corp', 2, ctx.card);
      addLog(ctx.state, 'corp', 'Corp gained 2 [credit] (Fully Operational).');
    }
    if (data.left > 1) askFully(ctx, data.left - 1);
  }),
});
const askFully = (ctx: EffectContext, left: number) =>
  fullyFlow.choice(
    ctx,
    'pick',
    choiceQuestion('corp', `Fully Operational: gain 2 [credit] or draw 2 cards (${left} left).`, [
      { id: 'credits', label: 'Gain 2 [credit]' },
      { id: 'draw', label: 'Draw 2 cards' },
    ]),
    { left },
  );

const fullyOperational: CardScript = {
  liveValue: fullyOperationalLive,
  onPlay: ctx => askFully(ctx, fullyOperationalTimes(ctx.state)),
  ...fullyFlow.script,
};

// Red Level Clearance (Transaction): Resolve 2 of the following in any order:Draw 2 cards.Gain
// 2[credit].Install 1 non-agenda card from HQ.Gain [click].
const RLC = [
  { id: 'draw', label: 'Draw 2 cards' },
  { id: 'credits', label: 'Gain 2 [credit]' },
  { id: 'install', label: 'Install 1 non-agenda card from HQ' },
  { id: 'click', label: 'Gain [click]' },
];
const rlcInstallable = (state: GameState) => installable(state, state.corp.hq.filter(c => type(c) !== 'agenda'));

type RlcData = { done: string[] };
const rlcFlow = prompts({
  pick: choice<RlcData>((ctx, a, data) => {
    const done = [...data.done, a.optionId];
    const { state } = ctx;
    if (a.optionId === 'draw') drawForEffect(state, 'corp', 2, 'Red Level Clearance');
    else if (a.optionId === 'credits') {
      gainCredits(state, 'corp', 2, ctx.card);
      addLog(state, 'corp', 'Corp gained 2 [credit] (Red Level Clearance).');
    } else if (a.optionId === 'click') {
      state.corp.clicks += 1;
      addLog(state, 'corp', 'Corp gained [click] (Red Level Clearance).');
    } else if (a.optionId === 'install') {
      const cardsIn = rlcInstallable(state);
      if (cardsIn.length > 0) return rlcFlow.cards(ctx, 'card', cardsQuestion('corp', 'Red Level Clearance: install 1 non-agenda card from HQ.', ids(cardsIn), 1, 1), { done });
    }
    rlcNext(ctx, done);
  }),
  card: cards<RlcData>((ctx, a, data) => {
    if (!a.ids[0] || !rlcFlow.corpInstall(ctx, a.ids[0], 'server', {}, { done: data.done })) rlcNext(ctx, data.done);
  }),
  server: choice<InstallData & RlcData>((ctx, a, data, source) => {
    installCorpChoice(ctx.state, source, a.raw);
    rlcNext(ctx, data.done);
  }),
});
function rlcNext(ctx: EffectContext, done: string[]): void {
  if (done.length >= 2) return;
  const options = RLC.filter(o => !done.includes(o.id));
  rlcFlow.choice(ctx, 'pick', choiceQuestion('corp', `Red Level Clearance: resolve ${done.length === 0 ? 'the first' : 'the second'} of 2.`, options), { done });
}

const redLevelClearance: CardScript = {
  onPlay: ctx => rlcNext(ctx, []),
  ...rlcFlow.script,
};

// Complete Image (Terminal - Gray Ops): Play only if the Runner has 3 or more agenda points and
// they made a successful run during their last turn. After you resolve this operation, your action
// phase ends. Choose a card name, then do 1 net damage. If you trash a card with the chosen name
// this way, repeat this process.
const runnerNames = () => cardNameOptions(d => d.side_code === 'runner' && d.type_code !== 'identity');
/** Turn flag holding the operation resolving and the name chosen, for the net damage's follow-up. */
const COMPLETE_IMAGE = 'complete-image:';

const completeImageFlow = prompts({
  name: choice((ctx, a) => {
    const { state } = ctx;
    addLog(state, 'corp', `Complete Image: Corp named ${a.optionId}.`);
    for (const k of Object.keys(state.turnFlags)) if (k.startsWith(COMPLETE_IMAGE)) delete state.turnFlags[k];
    state.turnFlags[`${COMPLETE_IMAGE}${ctx.card.instanceId}:${a.optionId}`] = 1;
    dealDamage(state, 'net', 1, true, { then: 'complete-image' });
  }),
});
const askCompleteImage = (ctx: EffectContext) => completeImageFlow.choice(ctx, 'name', choiceQuestion('corp', 'Complete Image: choose a card name, then do 1 net damage.', runnerNames()));

registerDamageFollowUp('complete-image', (state, [trashed]) => {
  const key = Object.keys(state.turnFlags).find(k => k.startsWith(COMPLETE_IMAGE));
  if (!key) return;
  delete state.turnFlags[key];
  const [instanceId, ...name] = key.slice(COMPLETE_IMAGE.length).split(':');
  const card = findCardAnywhere(state, instanceId);
  if (!card || !trashed || cardDef(trashed).title !== name.join(':') || state.winner) return;
  askCompleteImage({ state, card, side: 'corp' });
});

const completeImage: CardScript = {
  terminal: true,
  canPlay: ({ state }) =>
    state.runner.score >= 3 && ranSuccessfullyLastTurn(state) ? null : 'Play only if the Runner has 3 or more agenda points and made a successful run during their last turn',
  onPlay: askCompleteImage,
  ...completeImageFlow.script,
};

// Focus Group: Play only if the Runner made a successful run during their last turn. Choose a card
// type, then reveal the grip. Choose a value for X equal to or less than the number of revealed
// cards of the chosen type. You may pay X[credit] to place X advancement counters on 1 installed
// card.
const RUNNER_TYPES = ['event', 'hardware', 'program', 'resource'];

const focusFlow = prompts({
  type: choice((ctx, a) => {
    const { state } = ctx;
    const grip = state.runner.grip;
    revealInHand(state, 'runner', grip);
    addLog(state, 'corp', `Focus Group: Corp chose ${a.optionId}; the Runner revealed ${grip.length ? grip.map(title).join(', ') : 'an empty grip'}.`);
    noteRevealed(state, 'runner', grip);
    signalReveal(state, 'runner', grip);
    const max = Math.min(grip.filter(c => type(c) === a.optionId).length, availableCredits(state, 'corp'));
    if (max === 0 || installedCorpCards(state).length === 0) return;
    focusFlow.choice(
      ctx,
      'x',
      choiceQuestion('corp', 'Focus Group: pay X [credit] to place X advancement counters on 1 installed card.', Array.from({ length: max + 1 }, (_, i) => ({ id: String(max - i), label: max - i === 0 ? 'Pay nothing' : `X = ${max - i}`, ...(max - i > 0 && { needs: { credits: max - i } }) }))),
    );
  }),
  x: choice((ctx, a) => {
    const x = Number(a.optionId);
    if (!(x > 0)) return;
    focusFlow.cards(ctx, 'place', cardsQuestion('corp', `Focus Group: place ${x} advancement counters on 1 installed card.`, ids(installedCorpCards(ctx.state)), 1, 1), { x });
  }),
  place: cards<{ x: number }>(({ state }, a, data) => {
    if (!a.ids[0] || availableCredits(state, 'corp') < data.x) return;
    spendCredits(state, 'corp', data.x);
    placeAdvancement(state, a.ids[0], data.x, 'Focus Group');
  }),
});

const focusGroup: CardScript = {
  canPlay: ({ state }) => (ranSuccessfullyLastTurn(state) ? null : 'The Runner did not make a successful run during their last turn'),
  onPlay: ctx => focusFlow.choice(ctx, 'type', choiceQuestion('corp', 'Focus Group: choose a card type.', RUNNER_TYPES.map(t => ({ id: t, label: t[0].toUpperCase() + t.slice(1) })))),
  ...focusFlow.script,
};

// Game Over (Gray Ops - Liability): Play only if the Runner stole an agenda during their last turn.
// Choose a Runner card type. Trash all installed non-icebreaker cards of the chosen type. For each
// card that would be trashed this way, the Runner may pay 3[credit] to prevent that card from being
// trashed. Take 1 bad publicity.
const gameOverTargets = (state: GameState, t: string) => installedRunnerCards(state).filter(c => type(c) === t && !isIcebreaker(c));

const gameOverFlow = prompts({
  type: choice((ctx, a) => {
    const { state } = ctx;
    addLog(state, 'corp', `Game Over: Corp chose ${a.optionId}.`);
    const targets = gameOverTargets(state, a.optionId);
    const canSave = Math.min(targets.length, Math.floor(availableCredits(state, 'runner') / 3));
    if (canSave > 0)
      return gameOverFlow.cards(ctx, 'save', cardsQuestion('runner', 'Game Over: pay 3 [credit] for each card you prevent from being trashed.', ids(targets), 0, canSave), { type: a.optionId });
    gameOverTrash(state, targets, []);
  }),
  save: cards<{ type: string }>(({ state }, a, data) => {
    const saved = a.ids.slice(0, Math.floor(availableCredits(state, 'runner') / 3));
    if (saved.length > 0) {
      spendCredits(state, 'runner', 3 * saved.length);
      addLog(state, 'runner', `Runner paid ${3 * saved.length} [credit] to prevent ${saved.length} card(s) from being trashed (Game Over).`);
    }
    gameOverTrash(state, gameOverTargets(state, data.type), saved);
  }),
});

function gameOverTrash(state: GameState, targets: CardInstance[], saved: string[]): void {
  const trashed = targets.filter(c => !saved.includes(c.instanceId));
  for (const c of trashed) trashInstalledRunnerCard(state, c);
  if (trashed.length > 0) addLog(state, 'corp', `Game Over: Corp trashed ${trashed.map(title).join(', ')}.`);
  takeBadPublicity(state, 1);
}

const gameOver: CardScript = {
  canPlay: ({ state }) => (state.runnerLastTurnStole ? null : 'The Runner did not steal an agenda during their last turn'),
  onPlay: ctx =>
    gameOverFlow.choice(
      ctx,
      'type',
      choiceQuestion('corp', 'Game Over: choose a Runner card type. Installed non-icebreaker cards of that type are trashed.', ['hardware', 'program', 'resource'].map(t => ({ id: t, label: t[0].toUpperCase() + t.slice(1) }))),
    ),
  ...gameOverFlow.script,
};

// Secure and Protect (Double): As an additional cost to play this operation, spend [click]. Search
// R&D for 1 piece of ice and reveal it. (Shuffle R&D after searching it.) Install that ice
// protecting a central server, paying 3[credit] less.
const CENTRALS = ['hq', 'rd', 'archives'];
const secureOptions = (state: GameState, ice: CardInstance) => corpInstallOptions(state, ice, { discount: 3 }).filter(o => CENTRALS.includes(o.id));

const secureFlow = prompts({
  search: cards((ctx, a) => {
    const { state } = ctx;
    const ice = a.ids.length ? takeFromRD(state, a.ids[0]) : undefined;
    if (!ice) return shuffleRD(state);
    addLog(state, 'corp', `Secure and Protect: Corp revealed ${title(ice)}.`);
    // Set aside while the server is chosen (rules 8.7.2, 4.8.4)
    setAside(state, ice, 'rd');
    shuffleRD(state);
    if (!secureFlow.askIf(ctx, 'server', installAmongQuestion(state, ice.instanceId, secureOptions(state, ice)), { cardId: ice.instanceId, install: true })) secureReturn(state, ice.instanceId);
  }),
  server: choice<InstallData>(({ state }, a, data, source) => {
    installCorpChoice(state, source, a.raw, { discount: 3, revealed: true });
    secureReturn(state, data.cardId);
  }),
});

/** Ice Secure and Protect found but did not install goes back into R&D, which is shuffled again. */
function secureReturn(state: GameState, id: string): void {
  const ice = state.setAside?.find(c => c.instanceId === id);
  if (!ice) return;
  fromSetAside(state, ice);
  state.corp.rd.push(ice);
  shuffleRD(state);
}

const secureAndProtect: CardScript = {
  extraClicks: 1,
  onPlay: ctx =>
    secureFlow.cards(ctx, 'search', cardsQuestion('corp', 'Secure and Protect: search R&D for 1 piece of ice to install protecting a central server, paying 3 [credit] less.', ids(ctx.state.corp.rd.filter(c => type(c) === 'ice')), 0, 1)),
  ...secureFlow.script,
};

export const downfallCorpOperationsScripts: Record<string, CardScript> = {
  '26036': fullyOperational,
  '26037': redLevelClearance,
  '26045': completeImage,
  '26052': focusGroup,
  '26053': gameOver,
  '26061': secureAndProtect,
};
