import { shuffleRunnerStack } from '../../../engine/signals';
import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { nextInt } from '../../../rng';
import { addLog } from '../../../engine/log';
import { findCardAnywhere, findInstalledCorpCard, illegal, removeCard } from '../../../engine/helpers';
import { answerBoostDiscard, BOOST_DISCARD_STEP } from '../../../engine/actions/breaking';
import { trashInstalledRunnerCard, uninstallRunnerCard } from '../../../engine/damage';
import { combinationsOf } from '../../../engine/actions/install';
import { activeIceScript } from '../../../engine/lostAbilities';
import {
  abilityPurpose,
  availableCredits,
  corpTrashFromHQ,
  counters,
  drawForEffect,
  installedIce,
  removeCounters,
  removeFromGame,
  runFlag,
  spendCredits,
  threatLevel,
  turnFlag,
  TurnFlag,
  useOncePerTurn,
} from '../../../engine/cardEffects';
import { addBreakerStrength, breakBlocker, breakerStrength, encounteredIce, iceStrength, iceSubroutines, iceSubtypes, markSubroutinesBroken } from '../../../engine/ice';
import { CardScript, EffectContext } from '../../types';
import { effectTrashableFirst, gainCredits, installableRunnerCards, installRunnerHostChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { returnInstalledToHQ } from '../corp/helpers';
import { bypassIfStill, hasKeyword, ids, isInstalled, isSelf, onceKey, place, runnerTurn, spendLoad, spikeKey, title, type, yesNo } from './helpers';
import { EncounterFlag, encounterFlag, setEncounterFlag } from '../../../engine/flags';

/** True while the Runner is encountering ice and can still break (before subroutines fire). */
function inBreakWindow(state: GameState): boolean {
  const encounter = state.activeRun?.encounter;
  return Boolean(encounter && encounter.resolvingIndex === null && state.activeRun?.phase === 'encounter_ice' && !encounter.onEncounterPending);
}

/** The ice a trojan program is hosted on. */
const hostIce = (state: GameState, program: CardInstance) => (program.hostedOnId ? installedIce(state).find(i => i.instanceId === program.hostedOnId) : undefined);

/** Is this ice hosting an installed trojan program? */
const hostsTrojan = (state: GameState, ice: CardInstance) => state.runner.rig.programs.some(p => p.hostedOnId === ice.instanceId && hasKeyword(p, 'trojan'));

// Audrey v2 (AI - Virus): Whenever you trash a card you are accessing, place 1 virus counter on
// this program. Interface -> Hosted virus counter: Break up to 2 subroutines. Trash 1 card from
// your grip: +3 strength.
const audreyFlow = prompts({
  // The engine's "trash a card from your grip: +3 strength" prompt (BOOST_DISCARD_STEP), answered here
  [BOOST_DISCARD_STEP]: cards(({ state, card }, a) => {
    if (a.ids.length > 0) answerBoostDiscard(state, card, a.ids[0]);
  }),
});

export const audrey: CardScript = {
  breaker: { breaks: 'any', breakMax: 2, breakCost: () => 0, breakCounter: 'virus', boostCost: 0, boostAmount: () => 3, boostDiscard: true },
  triggers: { trashed_on_access: ctx => place(ctx.card, 'virus', 1) },
  ...audreyFlow.script,
};

// Banner (Fracter - Weapon): Interface -> 2 credits: Subroutines on the barrier you are
// encountering cannot end the run for the remainder of this encounter.
export const banner: CardScript = {
  abilities: [
    {
      label: 'Subroutines on this barrier cannot end the run this encounter.',
      credits: 2,
      canUse: ({ state, card }) => {
        const ice = encounteredIce(state);
        if (!ice || !inBreakWindow(state)) return 'Only while encountering ice, before subroutines fire';
        if (!iceSubtypes(ice, state).includes('barrier')) return 'Banner can only interface with barriers';
        if (encounterFlag(state.activeRun?.encounter, EncounterFlag.cannotEndRun) > 0) return 'Already used this encounter';
        return breakerStrength(state, card) >= iceStrength(state, ice) ? null : `Banner needs strength ${iceStrength(state, ice)}`;
      },
      resolve: ({ state }) => {
        const encounter = state.activeRun?.encounter;
        if (!encounter) return;
        setEncounterFlag(encounter, EncounterFlag.cannotEndRun);
        addLog(state, 'runner', 'Subroutines on this barrier cannot end the run this encounter (Banner).');
      },
    },
  ],
};

// Monkeywrench (Trojan): Install only on a piece of ice. Host ice gets -2 strength. Each other
// piece of ice protecting this server gets -1 strength.
export const monkeywrench: CardScript = {
  installsOnIce: true,
  modifiers: {
    iceStrength: (state, self, ice) => {
      const host = hostIce(state, self);
      if (!host) return 0;
      if (host.instanceId === ice.instanceId) return -2;
      const server = Object.values(state.corp.servers).find(s => s.ice.includes(host));
      return server?.ice.includes(ice) ? -1 : 0;
    },
  },
};

// Curupira (Fracter): Whenever you encounter a barrier, you may spend 3 hosted power counters to
// bypass it. Whenever this program fully breaks a piece of ice, place 1 power counter on it.
// Interface -> 1 credit: Break 1 barrier subroutine. 1 credit: +1 strength.
const brokeAllWith = (state: GameState, breaker: CardInstance) => {
  const encounter = state.activeRun?.encounter;
  return !!encounter && Object.values(encounter.brokenBy ?? {}).every(id => id === breaker.instanceId) && encounter.broken.every(Boolean);
};

const curupiraFlow = prompts({
  bypass: choice<{ iceId: string }>(({ state, card }, a, data) => {
    if (a.optionId !== 'yes' || counters(card, 'power') < 3) return;
    removeCounters(card, 'power', 3);
    bypassIfStill(state, data.iceId);
  }),
});

export const curupira: CardScript = {
  breaker: { breaks: 'barrier', breakMax: 1, breakCost: () => 1, boostCost: 1, boostAmount: () => 1 },
  triggers: {
    encounter_ice: (ctx, e) => {
      if (!iceSubtypes(e.ice, ctx.state).includes('barrier') || counters(ctx.card, 'power') < 3) return;
      curupiraFlow.ask(ctx, 'bypass', choiceQuestion('runner', `Curupira: spend 3 power counters to bypass ${title(e.ice)}?`, yesNo('Bypass')), { iceId: e.ice.instanceId });
    },
    ice_fully_broken: ctx => {
      if (brokeAllWith(ctx.state, ctx.card)) place(ctx.card, 'power', 1);
    },
  },
  ...curupiraFlow.script,
};

// Laser Pointer (Weapon): Whenever you encounter a piece of AP, destroyer, or observer ice, you may
// trash this program to bypass that ice.
const laserFlow = prompts({
  bypass: choice<{ iceId: string }>(({ state, card }, a, data) => {
    if (a.optionId !== 'yes' || !isInstalled(state, card)) return;
    trashInstalledRunnerCard(state, card);
    bypassIfStill(state, data.iceId);
  }),
});

const laserPointer: CardScript = {
  triggers: {
    encounter_ice: (ctx, e) => {
      if (!['ap', 'destroyer', 'observer'].some(k => hasKeyword(e.ice, k))) return;
      laserFlow.ask(ctx, 'bypass', choiceQuestion('runner', `Laser Pointer: trash it to bypass ${title(e.ice)}?`, yesNo('Trash and bypass')), { iceId: e.ice.instanceId });
    },
  },
  ...laserFlow.script,
};

// Saci (Trojan): Install only on a piece of ice. Whenever host ice is rezzed or derezzed, gain 3 credits.
const saciGain = (ctx: EffectContext, ice: CardInstance) => {
  if (ctx.card.hostedOnId !== ice.instanceId) return;
  gainCredits(ctx.state, 'runner', 3);
  addLog(ctx.state, 'runner', 'Runner gained 3 [credit] (Saci).');
};

export const saci: CardScript = {
  installsOnIce: true,
  triggers: { rezzed: (ctx, e) => saciGain(ctx, e.card), derezzed: (ctx, e) => saciGain(ctx, e.card) },
};

// Shibboleth (Decoder): Threat 4 -> This program gets -2 strength. Interface -> 1 credit: Break 1
// code gate subroutine. 2 credits: +2 strength.
export const shibboleth: CardScript = {
  breaker: {
    breaks: 'code gate',
    breakMax: 1,
    breakCost: () => 1,
    boostCost: 2,
    boostAmount: () => 2,
    strengthModifier: state => (threatLevel(state) >= 4 ? -2 : 0),
  },
};

// Living Mural (Killer - Trojan): Install only on a piece of ice. Threat 4 -> When you install this
// program, it gets +3 strength for the remainder of the turn. Interface -> 1 credit: Break 1
// subroutine on a sentry protecting this server. 1 credit: +2 strength.
const muralKey = (card: CardInstance) => `mural:${card.instanceId}`;

const livingMural: CardScript = {
  installsOnIce: true,
  breaker: {
    breaks: 'sentry',
    breakMax: 1,
    breakCost: () => 1,
    boostCost: 1,
    boostAmount: () => 2,
    strengthModifier: (state, card) => (turnFlag(state, muralKey(card)) > 0 ? 3 : 0),
    canInterface: (state, breaker, ice) => {
      const host = hostIce(state, breaker);
      const server = host && Object.values(state.corp.servers).find(s => s.ice.includes(host));
      return server?.ice.includes(ice) ? null : 'Living Mural only breaks sentries protecting its host\'s server';
    },
  },
  triggers: {
    installed: (ctx, e) => {
      if (isSelf(ctx, e.card) && threatLevel(ctx.state) >= 4) ctx.state.turnFlags[muralKey(ctx.card)] = 1;
    },
  },
};

// Pichação (Trojan): Install only on a piece of ice. Whenever you pass host ice, you may gain
// [click]. If this is not the first time you gained [click] during a run this turn, add this program to your grip.
const PICHACAO_CLICKS = 'pichacao:clicks-in-runs';

const pichacaoFlow = prompts({
  click: choice(({ state, card }, a) => {
    if (a.optionId !== 'yes') return;
    state.runner.clicks += 1;
    const times = (state.turnFlags[PICHACAO_CLICKS] = (state.turnFlags[PICHACAO_CLICKS] ?? 0) + 1);
    addLog(state, 'runner', 'Runner gained [click] (Pichação).');
    if (times > 1 && isInstalled(state, card)) {
      uninstallRunnerCard(state, card, 'grip');
      addLog(state, 'runner', 'Pichação was added to the grip.');
    }
  }),
});

export const pichacao: CardScript = {
  installsOnIce: true,
  triggers: {
    ice_passed: (ctx, e) => {
      if (ctx.card.hostedOnId === e.ice.instanceId) pichacaoFlow.ask(ctx, 'click', choiceQuestion('runner', 'Pichação: gain [click]?', yesNo('Gain [click]')));
    },
  },
  ...pichacaoFlow.script,
};

// Slap Vandal (AI - Trojan): Install only on a piece of ice. Interface -> 1 credit: Break 1
// subroutine on host ice. Use this ability only once per encounter.
const SLAP_KEY = 'slap-vandal';

const slapVandal: CardScript = {
  installsOnIce: true,
  breaker: {
    breaks: 'any',
    breakMax: 1,
    breakCost: () => 1,
    boostCost: Infinity,
    boostAmount: () => 0,
    canInterface: (state, breaker, ice) => {
      if (breaker.hostedOnId !== ice.instanceId) return 'Slap Vandal only breaks subroutines on its host ice';
      return (state.activeRun?.encounter?.flags?.[`${SLAP_KEY}:${breaker.instanceId}`] ?? 0) > 0 ? 'Use Slap Vandal only once per encounter' : null;
    },
    onBreakUsed: (state, breaker) => {
      const encounter = state.activeRun?.encounter;
      if (encounter) encounter.flags = { ...(encounter.flags ?? {}), [`${SLAP_KEY}:${breaker.instanceId}`]: 1 };
    },
  },
};

// Umbrella (Decoder - Weapon): This program can only interface with ice hosting a trojan program.
// Interface -> 2 credits: Break up to 3 code gate subroutines. If at least 1 subroutine was broken
// this way, each player may draw 1 card.
const umbrellaFlow = prompts({
  'draw-runner': choice((ctx, a) => {
    const { state } = ctx;
    if (a.optionId === 'yes') drawForEffect(state, 'runner', 1, 'Umbrella');
    if (state.corp.rd.length > 0) umbrellaFlow.ask(ctx, 'draw-corp', choiceQuestion('corp', 'Umbrella: draw 1 card?', yesNo('Draw 1 card')));
  }),
  'draw-corp': choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'corp', 1, 'Umbrella');
  }),
});

export const umbrella: CardScript = {
  breaker: {
    breaks: 'code gate',
    breakMax: 3,
    breakCost: () => 2,
    boostCost: Infinity,
    boostAmount: () => 0,
    canInterface: (state, _breaker, ice) => (hostsTrojan(state, ice) ? null : 'Umbrella can only interface with ice hosting a trojan'),
    onBreakUsed: (state, breaker) => {
      // Each player may draw: the Runner is asked, then the Corp (not offered with R&D empty, where drawing would lose the game)
      const ctx = { state, card: breaker, side: 'runner' as const };
      umbrellaFlow.ask(ctx, 'draw-runner', choiceQuestion('runner', 'Umbrella: draw 1 card?', yesNo('Draw 1 card')));
    },
  },
  ...umbrellaFlow.script,
};

// Boi-tatá (Killer): If you trashed any of your installed cards this turn, paid abilities on this
// program cost 1 credit less to use. Interface -> 2 credits: Break up to 2 sentry subroutines.
// 3 credits: +3 strength.
const boiDiscount = (state: GameState) => (turnFlag(state, TurnFlag.runnerTrashedOwnInstalled) > 0 ? 1 : 0);

const boiTata: CardScript = {
  breaker: { breaks: 'sentry', breakMax: 2, breakCost: state => 2 - boiDiscount(state), boostCost: state => 3 - boiDiscount(state), boostAmount: () => 3 },
};

// Heliamphora (Virus): [interrupt] -> Whenever you would access a card in Archives, you may host it
// faceup on this program instead. Use this ability only once each time you breach Archives. When the
// Corp purges virus counters, they trash 2 cards from HQ at random. Trash this program.
const heliamphoraFlow = prompts({
  host: cards(({ state, card }, a) => {
    const target = state.corp.archives.faceUp.find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    removeCard(state.corp.archives.faceUp, target);
    card.hostedCards = [...(card.hostedCards ?? []), target];
    const breach = state.activeRun?.breach;
    if (breach) breach.chosen.push(target.instanceId);
    addLog(state, 'runner', `Runner hosted ${title(target)} on Heliamphora instead of accessing it.`);
  }),
});

const heliamphora: CardScript = {
  triggers: {
    breach_begins: (ctx, e) => {
      const { state } = ctx;
      if (e.server !== 'archives' || state.activeRun?.accessOnly) return;
      const cards = state.corp.archives.faceUp;
      if (cards.length > 0) heliamphoraFlow.ask(ctx, 'host', cardsQuestion('runner', 'Heliamphora: you may host 1 card from Archives on it instead of accessing it.', ids(cards), 0, 1));
    },
    virus_purged: ({ state, card }) => {
      const ids: string[] = [];
      const pool = [...state.corp.hq];
      for (let i = 0; i < 2 && pool.length > 0; i++) ids.push(pool.splice(nextInt(state.rng, pool.length), 1)[0].instanceId);
      const trashed = corpTrashFromHQ(state, ids, true);
      addLog(state, 'corp', `Corp trashed ${trashed.map(title).join(', ') || 'no cards'} from HQ at random (Heliamphora).`);
      if (isInstalled(state, card)) trashInstalledRunnerCard(state, card);
    },
  },
  ...heliamphoraFlow.script,
};

// Cupellation: Limit 1 hosted card. Access -> 1 credit: Host the non-agenda card you are accessing
// faceup on this program. Whenever you breach HQ, if this program has a hosted Corp card, you may pay
// 1 credit and trash this program to access 2 additional cards.
const cupellationFlow = prompts({
  breach: choice(({ state, card }, a) => {
    if (a.optionId !== 'yes' || !state.activeRun || !isInstalled(state, card)) return;
    // Two copies both ask on the same breach; the second may no longer be affordable: no cost paid, no effect (rules 1.16.1)
    if (availableCredits(state, 'runner', abilityPurpose(card)) < 1) {
      addLog(state, 'runner', 'Cupellation: the Runner cannot pay 1 [credit] now.');
      return;
    }
    spendCredits(state, 'runner', 1, abilityPurpose(card));
    trashInstalledRunnerCard(state, card);
    state.activeRun.extraAccesses += 2;
    addLog(state, 'runner', 'Runner trashed Cupellation to access 2 additional cards.');
  }),
});

export const cupellation: CardScript = {
  accessAbility: {
    label: 'pay 1 [credit] to host this card on Cupellation',
    canUse: ({ state, card }, accessed) => type(accessed) !== 'agenda' && (card.hostedCards ?? []).length === 0 && availableCredits(state, 'runner', abilityPurpose(card)) >= 1,
    use: ({ state, card }, accessed) => {
      spendCredits(state, 'runner', 1, abilityPurpose(card));
      const found = findInstalledCorpCard(state, accessed.instanceId);
      if (found) {
        returnInstalledToHQ(state, accessed);
        removeCard(state.corp.hq, accessed);
      } else {
        removeCard(state.corp.hq, accessed) || removeCard(state.corp.rd, accessed) || removeCard(state.corp.archives.faceUp, accessed) || removeCard(state.corp.archives.faceDown, accessed);
      }
      card.hostedCards = [...(card.hostedCards ?? []), accessed];
      addLog(state, 'runner', `Runner paid 1 [credit] to host ${title(accessed)} on Cupellation.`);
      const run = state.activeRun;
      if (run) run.accessQueue = run.accessQueue.filter(id => id !== accessed.instanceId);
    },
  },
  triggers: {
    breach_server: (ctx, e) => {
      const { state, card } = ctx;
      if (e.server !== 'hq' || !(card.hostedCards ?? []).some(c => cardDef(c).side_code === 'corp') || availableCredits(state, 'runner', abilityPurpose(card)) < 1) return;
      cupellationFlow.ask(ctx, 'breach', choiceQuestion('runner', 'Cupellation: pay 1 [credit] and trash it to access 2 additional cards?', yesNo('Pay and trash')));
    },
  },
  ...cupellationFlow.script,
};

// Malandragem: When you install this program, load 2 power counters onto it. When it is empty,
// remove it from the game. Once per turn -> When you encounter a piece of ice, if its strength is 3
// or less, you may remove 1 hosted power counter to bypass it. Threat 4 -> Whenever you encounter a
// piece of ice, you may remove this program from the game to bypass it.
const malandragemFlow = prompts({
  bypass: choice<{ iceId: string }>(({ state, card }, a, data) => {
    if (a.optionId === 'no' || !isInstalled(state, card)) return;
    if (a.optionId === 'counter') {
      if (!useOncePerTurn(state, onceKey(card))) return;
      spendLoad(state, card, 1, 'remove');
    } else removeFromGame(state, card);
    bypassIfStill(state, data.iceId);
  }),
});

export const malandragem: CardScript = {
  triggers: {
    installed: (ctx, e) => isSelf(ctx, e.card) && place(ctx.card, 'power', 2),
    encounter_ice: (ctx, e) => {
      const { state } = ctx;
      const options = [
        ...(turnFlag(state, onceKey(ctx.card)) === 0 && iceStrength(state, e.ice) <= 3 && counters(ctx.card, 'power') > 0 ? [{ id: 'counter', label: 'Remove 1 power counter and bypass' }] : []),
        ...(threatLevel(state) >= 4 ? [{ id: 'remove', label: 'Remove Malandragem from the game and bypass' }] : []),
      ];
      if (options.length > 0) {
        malandragemFlow.ask(ctx, 'bypass', choiceQuestion('runner', `Malandragem: bypass ${title(e.ice)}?`, [...options, { id: 'no', label: 'No' }]), { iceId: e.ice.instanceId });
      }
    },
  },
  ...malandragemFlow.script,
};

// Physarum Entangler (Virus - Trojan): Install only on a piece of ice. Whenever you encounter host
// ice, if it is not a barrier, you may pay 1 credit for each subroutine it has. If you do, bypass
// that ice. When the Corp purges virus counters, trash this program.
const physarumFlow = prompts({
  bypass: choice<{ iceId: string; cost: number }>(({ state, card }, a, data) => {
    const cost = Number(data.cost ?? 0);
    if (a.optionId !== 'yes' || availableCredits(state, 'runner', abilityPurpose(card)) < cost) return;
    spendCredits(state, 'runner', cost, abilityPurpose(card));
    addLog(state, 'runner', `Runner paid ${cost} [credit] to bypass the ice (Physarum Entangler).`);
    bypassIfStill(state, data.iceId);
  }),
});

export const physarum: CardScript = {
  installsOnIce: true,
  triggers: {
    encounter_ice: (ctx, e) => {
      const { state, card } = ctx;
      if (card.hostedOnId !== e.ice.instanceId || iceSubtypes(e.ice, state).includes('barrier')) return;
      const cost = iceSubroutines(state, e.ice).length;
      if (availableCredits(state, 'runner', abilityPurpose(card)) < cost) return;
      physarumFlow.ask(ctx, 'bypass', choiceQuestion('runner', `Physarum Entangler: pay ${cost} [credit] to bypass ${title(e.ice)}?`, yesNo(`Pay ${cost} [credit] and bypass`)), {
        iceId: e.ice.instanceId,
        cost,
      });
    },
    virus_purged: ({ state, card }) => {
      if (isInstalled(state, card)) trashInstalledRunnerCard(state, card);
    },
  },
  ...physarumFlow.script,
};

// Coalescence: When you install this program, place 2 power counters on it. Hosted power counter:
// Gain 2 credits. Use this ability only during your turn.
export const coalescence: CardScript = {
  triggers: { installed: (ctx, e) => isSelf(ctx, e.card) && place(ctx.card, 'power', 2) },
  abilities: [
    {
      label: 'Gain 2 [credit].',
      counters: { type: 'power', count: 1 },
      canUse: ({ state }) => (runnerTurn(state) ? null : 'Only during your turn'),
      resolve: ({ state }) => {
        gainCredits(state, 'runner', 2);
        addLog(state, 'runner', 'Runner gained 2 [credit] (Coalescence).');
      },
    },
  ],
};

// Lobisomem (Decoder - Fracter): When you install this program and whenever it fully breaks a code
// gate, place 1 power counter on it. Interface -> 1 credit: Break 1 code gate subroutine. Interface ->
// X credits, hosted power counter: Break X barrier subroutines. 1 credit: +2 strength.
const unbrokenIndices = (state: GameState) => (state.activeRun?.encounter?.broken ?? []).flatMap((b, i) => (b ? [] : [i]));

/** The sets of X unbroken subroutines Lobisomem may break together (the ice's own limits on the whole set, rules 1.2.2). */
function lobisomemSets(state: GameState, self: CardInstance, x: number): number[][] {
  const ice = encounteredIce(state);
  if (!ice || breakBlocker(state, ice, self) || availableCredits(state, 'runner', abilityPurpose(self)) < x) return [];
  const restrict = activeIceScript(state, ice)?.breakRestriction;
  return [...combinationsOf(unbrokenIndices(state), x)].filter(set => !restrict?.(state, ice, self, set));
}

function lobisomemBreak(state: GameState, self: CardInstance, chosen: number[]): void {
  spendCredits(state, 'runner', chosen.length, abilityPurpose(self));
  addLog(state, 'runner', `Runner paid ${chosen.length} [credit] to break ${chosen.length} subroutine(s) with Lobisomem.`);
  markSubroutinesBroken(state, chosen, self);
}

// X (rules 1.15.1b: a number is chosen as the ability resolves), then which X subroutines: they are the Runner's
// targets (rules 1.15.1, Cleaver's example; 9.8.6: unbroken ones only). Asked only when there is a choice. Every
// subroutine of the encountered barrier is a barrier subroutine (canUse checks the subtype).
const lobisomemFlow = prompts({
  x: choice((ctx, a) => {
    const sets = lobisomemSets(ctx.state, ctx.card, Number(a.optionId));
    if (sets.length === 0) return;
    if (sets.length === 1) return lobisomemBreak(ctx.state, ctx.card, sets[0]);
    const subs = iceSubroutines(ctx.state, encounteredIce(ctx.state)!);
    const label = (set: number[]) => set.map(i => `${i + 1}: ${subs[i]?.label ?? ''}`).join('; ');
    const x = sets[0].length;
    lobisomemFlow.choice(ctx, 'targets', choiceQuestion('runner', `Lobisomem: break which ${x} subroutine${x > 1 ? 's' : ''}?`, sets.map(set => ({ id: set.join(','), label: label(set) }))));
  }),
  targets: choice(({ state, card }, a) => {
    const chosen = a.optionId.split(',').map(Number);
    if (!lobisomemSets(state, card, chosen.length).some(set => set.join(',') === a.optionId)) return;
    lobisomemBreak(state, card, chosen);
  }),
});

export const lobisomem: CardScript = {
  breaker: { breaks: 'code gate', breakMax: 1, breakCost: () => 1, boostCost: 1, boostAmount: () => 2 },
  triggers: {
    installed: (ctx, e) => isSelf(ctx, e.card) && place(ctx.card, 'power', 1),
    ice_fully_broken: (ctx, e) => {
      if (iceSubtypes(e.ice, ctx.state).includes('code gate') && brokeAllWith(ctx.state, ctx.card)) place(ctx.card, 'power', 1);
    },
  },
  abilities: [
    {
      label: 'X [credit], hosted power counter: break X barrier subroutines.',
      counters: { type: 'power', count: 1 },
      canUse: ({ state, card }) => {
        const ice = encounteredIce(state);
        if (!ice || !inBreakWindow(state)) return 'Only while encountering ice, before subroutines fire';
        if (!iceSubtypes(ice, state).includes('barrier')) return 'Only on barriers';
        const blocked = breakBlocker(state, ice, card); // Hafrún: "cannot break subroutines" covers every ability of the card
        if (blocked) return blocked;
        if (breakerStrength(state, card) < iceStrength(state, ice)) return `Lobisomem needs strength ${iceStrength(state, ice)}`;
        if (unbrokenIndices(state).length === 0) return 'No subroutine left to break';
        return availableCredits(state, 'runner', abilityPurpose(card)) >= 1 ? null : 'Not enough credits';
      },
      resolve: ctx => {
        const { state } = ctx;
        const max = Math.min(unbrokenIndices(state).length, availableCredits(state, 'runner', abilityPurpose(ctx.card)));
        const options = Array.from({ length: max }, (_, i) => max - i)
          .filter(x => lobisomemSets(state, ctx.card, x).length > 0)
          .map(x => ({ id: String(x), label: `Pay ${x} [credit]: break ${x}` }));
        lobisomemFlow.ask(ctx, 'x', choiceQuestion('runner', 'Lobisomem: break how many barrier subroutines?', options));
      },
    },
  ],
  ...lobisomemFlow.script,
};

// Muse (Daemon): When you install this program, search your stack, heap, or grip for 1 non-daemon
// program. If that program is a trojan, install it on a piece of ice. Otherwise, install it on this
// program. (A program on Muse is trashed with it, rules 1.13.) The hosted program still uses its own
// memory (NSG ruling: its memory cost isn't ignored; rules 3.9.3), and Muse can't be trashed to make
// room for it unless it is a trojan going on ice (NSG ruling).
const museTargets = (state: GameState) =>
  [...state.runner.stack, ...state.runner.heap, ...state.runner.grip].filter(c => type(c) === 'program' && !hasKeyword(c, 'daemon'));

const museFlow = prompts({
  install: cards<{ hostId: string }>((ctx, a, data) => {
    const { state } = ctx;
    const id = a.ids[0];
    if (id) {
      const card = findCardAnywhere(state, id);
      const trashIds = a.trashFirst;
      if (card && trashIds.some(t => !effectTrashableFirst(state, card, data).some(c => c.instanceId === t))) {
        illegal(`Can't trash those programs to install ${title(card)} on Muse`);
      }
      // Searched for without a reveal: the Corp learns the card only once it is installed (rules 4.2.2, 4.3.2)
      if (card) addLog(state, 'runner', `Runner found ${title(card)} (Muse).`, card.cardCode, undefined, { from: 'corp', publicMessage: 'Runner searched for a program (Muse).' });
      // Its hostId goes with the install, so the make-room check knows Muse can't be trashed for this program
      const installed = museFlow.installRunner(ctx, id, 'host', 0, trashIds, { hostId: data.hostId });
      const muse = ctx.card;
      if (installed && card && state.runner.rig.programs.includes(muse) && state.runner.rig.programs.includes(card)) {
        card.hostedOnId = muse.instanceId;
        muse.hostedCardIds.push(card.instanceId);
      }
    }
    shuffleRunnerStack(state);
  }),
  host: choice<RunnerHostData & { hostId: string }>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
});

export const muse: CardScript = {
  triggers: {
    installed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      const hostId = ctx.card.instanceId;
      const options = installableRunnerCards(ctx.state, museTargets(ctx.state), 0, hostId);
      if (options.length > 0) {
        museFlow.runnerInstall(ctx, 'install', { message: 'Muse: search your stack, heap or grip for 1 non-daemon program to install.', candidateIds: ids(options), min: 0, max: 1 }, { hostId });
      }
      else shuffleRunnerStack(ctx.state);
    },
  },
  ...museFlow.script,
};

const pressureSpike: CardScript = {
  breaker: { breaks: 'barrier', breakMax: 1, breakCost: () => 1, boostCost: 2, boostAmount: () => 3 },
  abilities: [
    {
      label: '+9 strength (threat 4, once per run).',
      credits: 2,
      canUse: ({ state, card }) => {
        if (threatLevel(state) < 4) return 'The threat level must be 4 or greater';
        if (!inBreakWindow(state)) return 'Only while encountering ice, before subroutines fire';
        return runFlag(state, spikeKey(card)) > 0 ? 'Once per run' : null;
      },
      resolve: ({ state, card }) => {
        const run = state.activeRun;
        if (!run) return;
        run.runFlags = { ...(run.runFlags ?? {}), [spikeKey(card)]: 1 };
        addBreakerStrength(state, card, 9);
      },
    },
  ],
};

export const liberationRunnerProgramsScripts: Record<string, CardScript> = {
  '34004': audrey,
  '34005': banner,
  '34006': monkeywrench,
  '34015': curupira,
  '34016': laserPointer,
  '34017': saci,
  '34018': shibboleth,
  '34024': livingMural,
  '34025': pichacao,
  '34026': slapVandal,
  '34027': umbrella,
  '34071': boiTata,
  '34072': heliamphora,
  '34080': cupellation,
  '34081': malandragem,
  '34082': physarum,
  '34089': coalescence,
  '34090': lobisomem,
  '34091': muse,
  '34092': pressureSpike,
};
