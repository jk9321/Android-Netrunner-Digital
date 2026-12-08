import { shuffleRunnerStack } from '../../../engine/signals';
import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { addLog } from '../../../engine/log';
import { findCardAnywhere, noteTrashedFromHand, removeCard } from '../../../engine/helpers';
import { installedRunnerCards, trashInstalledRunnerCard, uninstallRunnerCard } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import {
  abilityPurpose,
  availableCredits,
  charge,
  chargeableCards,
  counters,
  currentMark,
  drawForEffect,
  identifyMark,
  installedIce,
  spendCredits,
} from '../../../engine/cardEffects';
import { breakBlocker, breakerStrength, encounteredIce, iceStrength, iceSubroutines, isIcebreaker, markSubroutinesBroken } from '../../../engine/ice';
import { combinationsOf } from '../../../engine/actions/install';
import { activeIceScript } from '../../../engine/lostAbilities';
import { encounterFlag, setEncounterFlag } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { installRunnerHostChoice, iceLabel, resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { hasKeyword, ids, isInstalled, isSelf, place, spendLoad, title, yesNo } from '../../liberation/runner/helpers';

/** True while the Runner is encountering ice and can still break (before subroutines fire). */
function inBreakWindow(state: GameState): boolean {
  const encounter = state.activeRun?.encounter;
  return Boolean(encounter && encounter.resolvingIndex === null && state.activeRun?.phase === 'encounter_ice' && !encounter.onEncounterPending);
}

/** The ice's subroutines this encounter that are not broken. */
const unbrokenIndices = (state: GameState) => (state.activeRun?.encounter?.broken ?? []).flatMap((b, i) => (b ? [] : [i]));

/** All of the encountered ice's subroutines were broken with this one card's abilities (rules 6.5.7b). */
export function brokeAllWith(state: GameState, breaker: CardInstance): boolean {
  const encounter = state.activeRun?.encounter;
  return !!encounter && encounter.broken.every(Boolean) && Object.values(encounter.brokenBy ?? {}).every(id => id === breaker.instanceId);
}

/** "The first time each turn this program fully breaks a piece of ice" (rules 6.5.7b, 9.3.2b): counted by card name. */
export const fullyBrokeByCode = (code: string) => (state: GameState) => {
  const encounter = state.activeRun?.encounter;
  const by = Object.values(encounter?.brokenBy ?? {});
  return !!encounter && by.length > 0 && by.every(id => id === by[0] && findCardAnywhere(state, id)?.cardCode === code);
};

/** "Charge 1 of your installed cards" (rules 10.10.2): the Runner chooses among those with a power counter. */
const chargeQuestion = (state: GameState, label: string) => {
  const targets = chargeableCards(state);
  return targets.length > 0 ? cardsQuestion('runner', `${label}: you may charge 1 of your installed cards.`, ids(targets), 0, 1) : null;
};
const chargeChosen = (state: GameState, ids: string[], label: string) => {
  const card = chargeableCards(state).find(c => c.instanceId === ids[0]);
  if (card) charge(state, card, label);
};

const cyberneticHardware = (state: GameState) => state.runner.rig.hardware.filter(c => hasKeyword(c, 'cybernetic')).length;

// Abaasy (Icebreaker - Decoder): The first time each turn this program fully breaks a piece of ice,
// you may trash 1 card from your grip to draw 1 card. Interface → 1[credit]: Break 1 code gate
// subroutine. 2[credit]: +2 strength.
const abaasyFlow = prompts({
  loot: cards(({ state }, a) => {
    const card = state.runner.grip.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.grip, card);
    state.runner.heap.push(card);
    addLog(state, 'runner', `Runner trashed ${title(card)} from the grip (Abaasy).`);
    noteTrashedFromHand(state, [card]);
    drawForEffect(state, 'runner', 1, 'Abaasy');
  }),
});

const abaasy: CardScript = {
  breaker: { breaks: 'code gate', breakMax: 1, breakCost: () => 1, boostCost: 2, boostAmount: () => 2 },
  firstEachTurn: { ice_fully_broken: fullyBrokeByCode('33070') },
  triggers: {
    ice_fully_broken: ctx => {
      const { state, card } = ctx;
      if (!brokeAllWith(state, card) || !firstThisTurn(state, card) || state.runner.grip.length === 0) return;
      abaasyFlow.cards(ctx, 'loot', cardsQuestion('runner', 'Abaasy: you may trash 1 card from your grip to draw 1 card.', ids(state.runner.grip), 0, 1));
    },
  },
  ...abaasyFlow.script,
};

// Hush (Trojan): Install only on a piece of ice. Host ice cannot gain abilities and loses all
// abilities except its printed subroutines. [click]: Host this program on another installed piece
// of ice.
const hushFlow = prompts({
  move: cards(({ state, card }, a) => {
    const target = installedIce(state).find(i => i.instanceId === a.ids[0] && i.instanceId !== card.hostedOnId);
    if (!target) return;
    const old = card.hostedOnId ? findCardAnywhere(state, card.hostedOnId) : undefined;
    if (old) old.hostedCardIds = old.hostedCardIds.filter(id => id !== card.instanceId);
    card.hostedOnId = target.instanceId;
    target.hostedCardIds = [...target.hostedCardIds, card.instanceId];
    addLog(state, 'runner', `Runner moved Hush onto ${iceLabel(state, target)}.`);
  }),
});

const hush: CardScript = {
  installsOnIce: true,
  hostLosesAbilities: true,
  abilities: [
    {
      label: 'Host this program on another installed piece of ice.',
      clicks: 1,
      canUse: ({ state, card }) => (installedIce(state).some(i => i.instanceId !== card.hostedOnId) ? null : 'No other installed ice'),
      resolve: ctx => {
        const others = installedIce(ctx.state).filter(i => i.instanceId !== ctx.card.hostedOnId);
        hushFlow.cards(ctx, 'move', cardsQuestion('runner', 'Hush: host it on which other piece of ice?', ids(others), 1, 1));
      },
    },
  ],
  ...hushFlow.script,
};

// Nga: When you install this program, load 3 power counters onto it. When it is empty, trash it.
// The first time each turn you make a successful run, you may remove 1 hosted power counter to
// sabotage 1.
const ngaFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes' || counters(ctx.card, 'power') === 0) return;
    spendLoad(ctx.state, ctx.card);
    ngaFlow.askIf(ctx, 'sabotage', sabotageQuestion(ctx.state, 1), { x: 1 });
  }),
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 1), a.ids)),
});

const nga: CardScript = {
  firstEachTurn: { successful_run: () => true },
  triggers: {
    installed: (ctx, e) => {
      if (isSelf(ctx, e.card)) place(ctx.card, 'power', 3);
    },
    successful_run: ctx => {
      if (!firstThisTurn(ctx.state, ctx.card) || counters(ctx.card, 'power') === 0) return;
      ngaFlow.choice(ctx, 'use', choiceQuestion('runner', 'Nga: remove 1 power counter to sabotage 1?', yesNo('Sabotage 1')));
    },
  },
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
  ...ngaFlow.script,
};

// Num (Icebreaker - Killer): Interface → 2[credit]: Break 1 sentry subroutine.
const num: CardScript = {
  breaker: { breaks: 'sentry', breakMax: 1, breakCost: () => 2, boostCost: 0, boostAmount: () => 0 },
};

// Tremolo (Icebreaker - Fracter): Interface → 3[credit]: Break up to 2 barrier subroutines. This
// ability costs 1[credit] less to use for each installed piece of cybernetic hardware. 2[credit]: +2
// strength.
const tremolo: CardScript = {
  breaker: { breaks: 'barrier', breakMax: 2, breakCost: state => Math.max(0, 3 - cyberneticHardware(state)), boostCost: 2, boostAmount: () => 2 },
  liveValue: state => `Breaks up to 2 for ${Math.max(0, 3 - cyberneticHardware(state))}[credit]`,
};

// Tunnel Vision (Icebreaker - AI): When your turn begins, identify your mark. (If you donʼt have a
// mark, a random central server becomes your mark for this turn.) Interface → 2[credit]: Break up to
// 2 subroutines on a piece of ice protecting your mark. 2[credit]: +2 strength.
const protectsMark = (state: GameState, ice: CardInstance) => {
  const mark = currentMark(state);
  return !!mark && !!state.corp.servers[mark]?.ice.some(c => c.instanceId === ice.instanceId);
};

const tunnelVision: CardScript = {
  breaker: {
    breaks: 'any',
    breakMax: 2,
    breakCost: () => 2,
    boostCost: 2,
    boostAmount: () => 2,
    canInterface: (state, _breaker, ice) => (protectsMark(state, ice) ? null : 'Tunnel Vision only breaks ice protecting your mark'),
  },
  triggers: {
    turn_begins: ({ state }, e) => {
      if (e.side === 'runner') identifyMark(state, 'Tunnel Vision');
    },
  },
  liveValue: state => `Mark: ${currentMark(state) ?? 'none yet'}`,
};

// Flux Capacitor (Trojan): Install only on a piece of ice. The first time you break a subroutine
// during each encounter with host ice, you may charge 1 of your installed cards. (Add 1 power counter
// to a card that already has one.)
const fluxKey = (card: CardInstance) => `flux:${card.instanceId}`;

const fluxFlow = prompts({
  charge: cards(({ state }, a) => chargeChosen(state, a.ids, 'Flux Capacitor')),
});

const fluxCapacitor: CardScript = {
  installsOnIce: true,
  triggers: {
    subroutines_broken: (ctx, e) => {
      const { state, card } = ctx;
      const encounter = state.activeRun?.encounter;
      if (!encounter || e.ice.instanceId !== card.hostedOnId || encounterFlag(encounter, fluxKey(card))) return;
      setEncounterFlag(encounter, fluxKey(card));
      fluxFlow.askIf(ctx, 'charge', chargeQuestion(state, 'Flux Capacitor'));
    },
  },
  ...fluxFlow.script,
};

// Nanuq (Icebreaker - AI): When this program is uninstalled, remove it from the game. When an agenda
// is scored or stolen, remove this program from the game. Interface → 2[credit]: Break up to 2
// subroutines. 1[credit]: +1 strength.
const removeNanuq = ({ state, card }: EffectContext) => {
  if (!isInstalled(state, card)) return;
  uninstallRunnerCard(state, card, 'removed');
  addLog(state, 'runner', 'Nanuq was removed from the game.');
};

const nanuq: CardScript = {
  removedWhenUninstalled: true,
  breaker: { breaks: 'any', breakMax: 2, breakCost: () => 2, boostCost: 1, boostAmount: () => 1 },
  triggers: { agenda_scored: removeNanuq, agenda_stolen: removeNanuq },
};

// Orca (Icebreaker - Killer): The first time each turn this program fully breaks a piece of ice, you
// may charge 1 of your installed cards. Interface → 2[credit]: Break any number of sentry
// subroutines. 2[credit]: +3 strength.
const orcaFlow = prompts({
  charge: cards(({ state }, a) => chargeChosen(state, a.ids, 'Orca')),
});

const orca: CardScript = {
  breaker: { breaks: 'sentry', breakMax: 99, breakCost: () => 2, boostCost: 2, boostAmount: () => 3 },
  firstEachTurn: { ice_fully_broken: fullyBrokeByCode('33089') },
  triggers: {
    ice_fully_broken: ctx => {
      if (!brokeAllWith(ctx.state, ctx.card) || !firstThisTurn(ctx.state, ctx.card)) return;
      orcaFlow.askIf(ctx, 'charge', chargeQuestion(ctx.state, 'Orca'));
    },
  },
  ...orcaFlow.script,
};

// K2CP Turbine: Each installed non-AI icebreaker gets +2 strength.
const k2cpTurbine: CardScript = {
  modifiers: {
    breakerStrength: (_state, _self, breaker) => (isIcebreaker(breaker) && !hasKeyword(breaker, 'ai') ? 2 : 0),
  },
};

// World Tree (Deep Net): The first time each turn you make a successful run, you may trash 1 of
// your other installed cards to search your stack for 1 card of the same type. (Shuffle your stack
// after searching it.) Install the card you found, paying 3[credit] less.
const shuffleStack = shuffleRunnerStack;

const worldTreeFlow = prompts({
  trash: cards((ctx, a) => {
    const { state, card } = ctx;
    const trashed = installedRunnerCards(state).find(c => c.instanceId === a.ids[0] && c.instanceId !== card.instanceId);
    if (!trashed) return;
    const kind = cardDef(trashed).type_code;
    trashInstalledRunnerCard(state, trashed);
    addLog(state, 'runner', `Runner trashed ${title(trashed)} (World Tree).`);
    const found = state.runner.stack.filter(c => cardDef(c).type_code === kind);
    // A search may fail to find even when a match exists (rules 8.7.2e)
    if (found.length === 0) {
      shuffleStack(state);
      addLog(state, 'runner', `Runner searched their stack and found no ${kind} (World Tree).`);
      return;
    }
    worldTreeFlow.runnerInstall(ctx, 'install', { message: `World Tree: search your stack for 1 ${kind} and install it, paying 3[credit] less.`, candidateIds: ids(found), min: 0, max: 1 });
  }),
  install: cards((ctx, a) => {
    const id = a.ids[0];
    if (id) worldTreeFlow.installRunner(ctx, id, 'host', 3, a.trashFirst);
    if (!ctx.state.pendingPrompts.length) shuffleStack(ctx.state);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => {
    installRunnerHostChoice(ctx.state, source, a.raw);
    shuffleStack(ctx.state);
  }),
});

const worldTree: CardScript = {
  firstEachTurn: { successful_run: () => true },
  triggers: {
    successful_run: ctx => {
      const { state, card } = ctx;
      if (!firstThisTurn(state, card)) return;
      const others = installedRunnerCards(state).filter(c => c.instanceId !== card.instanceId);
      if (others.length > 0) worldTreeFlow.cards(ctx, 'trash', cardsQuestion('runner', 'World Tree: you may trash 1 of your other installed cards to search your stack for a card of the same type.', ids(others), 0, 1));
    },
  },
  ...worldTreeFlow.script,
};

// Matryoshka (Icebreaker - AI): When your turn begins, turn each hosted card faceup. [click]: Host a
// copy of Matryoshka from your grip faceup on this program. (It is not installed.) Interface →
// X[credit], turn 1 hosted copy of Matryoshka facedown: Break X subroutines. 1[credit]: +1 strength.
// Limit 6 per deck.
const MATRYOSHKA = '33094';
const FACEDOWN = 'facedown';
const faceUpCopies = (self: CardInstance) => (self.hostedCards ?? []).filter(c => c.cardCode === MATRYOSHKA && !c.tokens[FACEDOWN]);

/** Why Matryoshka can't break now, or null. */
function matryoshkaBlocker(state: GameState, self: CardInstance): string | null {
  const ice = encounteredIce(state);
  if (!ice || !inBreakWindow(state)) return 'Only while encountering ice, before subroutines fire';
  if (faceUpCopies(self).length === 0) return 'No faceup hosted copy of Matryoshka to turn facedown';
  if (breakerStrength(state, self) < iceStrength(state, ice)) return `Matryoshka needs strength ${iceStrength(state, ice)}`;
  const blocked = breakBlocker(state, ice, self);
  if (blocked) return blocked;
  if (breakableBy(state, self).length === 0) return 'No subroutine left to break';
  return availableCredits(state, 'runner', abilityPurpose(self)) >= 1 ? null : 'Not enough credits';
}

/** Unbroken subroutines Matryoshka may break, one at a time (the ice's own limits apply, rules 1.2.2). */
function breakableBy(state: GameState, self: CardInstance): number[] {
  const ice = encounteredIce(state);
  if (!ice) return [];
  return unbrokenIndices(state).filter(i => !activeIceScript(state, ice)?.breakRestriction?.(state, ice, self, [i]));
}

/** The sets of X unbroken subroutines Matryoshka may break together (the ice's own limits on the whole set, rules 1.2.2). */
function matryoshkaSets(state: GameState, self: CardInstance, x: number): number[][] {
  const ice = encounteredIce(state);
  if (!ice || availableCredits(state, 'runner', abilityPurpose(self)) < x) return [];
  const restrict = activeIceScript(state, ice)?.breakRestriction;
  return [...combinationsOf(breakableBy(state, self), x)].filter(set => !restrict?.(state, ice, self, set));
}

function matryoshkaBreak(state: GameState, self: CardInstance, chosen: number[]): void {
  const copy = faceUpCopies(self)[0];
  copy.tokens = { ...copy.tokens, [FACEDOWN]: 1 };
  spendCredits(state, 'runner', chosen.length, abilityPurpose(self));
  addLog(state, 'runner', `Runner paid ${chosen.length} [credit] and turned a hosted Matryoshka facedown to break ${chosen.length} subroutine(s).`);
  markSubroutinesBroken(state, chosen, self);
}

const matryoshkaFlow = prompts({
  host: cards(({ state, card }, a) => {
    const copy = state.runner.grip.find(c => c.instanceId === a.ids[0] && c.cardCode === MATRYOSHKA);
    if (!copy) return;
    removeCard(state.runner.grip, copy);
    card.hostedCards = [...(card.hostedCards ?? []), copy];
    addLog(state, 'runner', 'Runner hosted a copy of Matryoshka faceup on Matryoshka.');
  }),
  // X (rules 1.15.1b: a number is chosen as the ability resolves), then which X subroutines: they are the Runner's
  // targets (rules 1.15.1, Cleaver's example; 9.8.6: unbroken ones only). Asked only when there is a choice.
  break: choice((ctx, a) => {
    const x = Number(a.optionId);
    if (!(x > 0) || matryoshkaBlocker(ctx.state, ctx.card)) return;
    const sets = matryoshkaSets(ctx.state, ctx.card, x);
    if (sets.length === 1) return matryoshkaBreak(ctx.state, ctx.card, sets[0]);
    const subs = iceSubroutines(ctx.state, encounteredIce(ctx.state)!);
    const label = (set: number[]) => set.map(i => `${i + 1}: ${subs[i]?.label ?? ''}`).join('; ');
    matryoshkaFlow.choice(ctx, 'targets', choiceQuestion('runner', `Matryoshka: break which ${x} subroutine${x > 1 ? 's' : ''}?`, sets.map(set => ({ id: set.join(','), label: label(set) }))));
  }),
  targets: choice(({ state, card }, a) => {
    const chosen = a.optionId.split(',').map(Number);
    if (matryoshkaBlocker(state, card) || !matryoshkaSets(state, card, chosen.length).some(set => set.join(',') === a.optionId)) return;
    matryoshkaBreak(state, card, chosen);
  }),
});

const matryoshka: CardScript = {
  // The break ability is the card ability below; the breaker entry gives it strength (+1 for 1[credit])
  breaker: { breaks: 'any', breakMax: 0, breakCost: () => 0, boostCost: 1, boostAmount: () => 1 },
  triggers: {
    turn_begins: ({ card }, e) => {
      if (e.side !== 'runner') return;
      for (const c of card.hostedCards ?? []) if (c.tokens[FACEDOWN]) c.tokens = {};
    },
  },
  abilities: [
    {
      label: 'Host a copy of Matryoshka from your grip faceup on this program.',
      clicks: 1,
      canUse: ({ state }) => (state.runner.grip.some(c => c.cardCode === MATRYOSHKA) ? null : 'No copy of Matryoshka in your grip'),
      resolve: ctx => {
        const copies = ctx.state.runner.grip.filter(c => c.cardCode === MATRYOSHKA);
        matryoshkaFlow.cards(ctx, 'host', cardsQuestion('runner', 'Matryoshka: host which copy?', ids(copies), 1, 1));
      },
    },
    {
      label: 'X[credit], turn 1 hosted copy facedown: break X subroutines.',
      canUse: ({ state, card }) => matryoshkaBlocker(state, card),
      resolve: ctx => {
        const { state, card } = ctx;
        const max = Math.min(breakableBy(state, card).length, availableCredits(state, 'runner', abilityPurpose(card)));
        const options = Array.from({ length: max }, (_, i) => max - i)
          .filter(x => matryoshkaSets(state, card, x).length > 0)
          .map(x => ({ id: String(x), label: `Break ${x} for ${x}[credit]` }));
        matryoshkaFlow.choice(ctx, 'break', choiceQuestion('runner', 'Matryoshka: break how many subroutines?', options));
      },
    },
  ],
  liveValue: (_state, self) => `${faceUpCopies(self).length} faceup hosted copies`,
  ...matryoshkaFlow.script,
};

export const parhelionRunnerProgramsScripts: Record<string, CardScript> = {
  '33070': abaasy,
  '33071': hush,
  '33072': nga,
  '33073': num,
  '33080': tremolo,
  '33081': tunnelVision,
  '33087': fluxCapacitor,
  '33088': nanuq,
  '33089': orca,
  '33090': k2cpTurbine,
  '33091': worldTree,
  '33094': matryoshka,
};
