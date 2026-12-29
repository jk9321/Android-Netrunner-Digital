import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { signalReveal } from '../../../engine/signals';
import { addLog } from '../../../engine/log';
import { dealDamage, giveTags, installedRunnerCards, trashInstalledRunnerCard, uninstallRunnerCard } from '../../../engine/damage';
import { endTheRun } from '../../../engine/runEnd';
import { encounterOtherIce } from '../../../engine/ice';
import { EncounterFlag, encounterFlag, setEncounterFlag } from '../../../engine/flags';
import { loseCredits, noteRevealed } from '../../../engine/cardEffects';
import { noteTrashedFromHand, removeCard, revealInHand } from '../../../engine/helpers';
import { CardScript, Subroutine } from '../../types';
import { answerUnlessPays, gainCredits, installCorpChoice, unlessPaysQuestion } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts, psi, trace } from '../../steps';
import { archivesCards, archivesToHQ, ids, installable, installedCorpCards, placeAdvancement, serverOf, title, type } from '../../liberation/corp/helpers';
import { printedIndex } from '../../parhelion/corp/ice';
import { endTheRunSub } from '../../cardHelpers';

/** At least 3 hosted advancement counters (Akhet, Colossus). */
const charged = (ice: CardInstance) => ice.advancementCounters >= 3;

// Drafter (Sentry): [subroutine] You may add 1 card from Archives to HQ. [subroutine] You may
// install 1 card from Archives or HQ, ignoring all costs.
const drafterFlow = prompts({
  hq: cards(({ state }, a) => {
    if (a.ids[0]) archivesToHQ(state, a.ids[0], 'Drafter');
  }),
  pick: cards((ctx, a) => {
    if (a.ids[0]) drafterFlow.corpInstall(ctx, a.ids[0], 'server', { ignoreCosts: true });
  }),
  server: choice<InstallData>((ctx, a, _d, source) => void installCorpChoice(ctx.state, source, a.raw, { ignoreCosts: true })),
});

const drafter: CardScript = {
  ice: {
    subroutines: [
      {
        label: 'You may add 1 card from Archives to HQ.',
        resolve: ctx => {
          const inArchives = archivesCards(ctx.state);
          if (inArchives.length > 0) drafterFlow.cards(ctx, 'hq', cardsQuestion('corp', 'Drafter: you may add 1 card from Archives to HQ.', ids(inArchives), 0, 1));
        },
      },
      {
        label: 'You may install 1 card from Archives or HQ, ignoring all costs.',
        resolve: ctx => {
          const options = installable(ctx.state, [...archivesCards(ctx.state), ...ctx.state.corp.hq], { ignoreCosts: true });
          if (options.length > 0) drafterFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Drafter: you may install 1 card from Archives or HQ, ignoring all costs.', ids(options), 0, 1));
        },
      },
    ],
  },
  ...drafterFlow.script,
};

// Týr (Sentry - Bioroid - AP - Destroyer): Lose [click]: Break 1 subroutine on this ice. The Corp
// gets +1 allotted [click] for their next turn. Only the Runner can use this ability. [subroutine]
// Do 2 core damage. [subroutine] Trash 1 installed Runner card. Gain 3[credit]. [subroutine] End
// the run.
const tyrFlow = prompts({
  trash: cards(({ state }, a) => {
    const target = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (target) {
      trashInstalledRunnerCard(state, target);
      addLog(state, 'corp', `Týr: Corp trashed ${title(target)}.`);
    }
    gainCredits(state, 'corp', 3);
    addLog(state, 'corp', 'Corp gained 3 [credit] (Týr).');
  }),
});

const tyr: CardScript = {
  ice: {
    onOwnBreak: state => {
      state.corp.bonusClicksNextTurn = (state.corp.bonusClicksNextTurn ?? 0) + 1;
      addLog(state, 'corp', 'Týr: the Corp gets +1 allotted [click] for their next turn.');
    },
    subroutines: [
      { label: 'Do 2 core damage.', resolve: ({ state }) => void dealDamage(state, 'core', 2) },
      {
        label: 'Trash 1 installed Runner card. Gain 3 [credit].',
        resolve: ctx => {
          const targets = installedRunnerCards(ctx.state);
          if (targets.length > 0) return tyrFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Týr: trash 1 installed Runner card.', ids(targets), 1, 1));
          gainCredits(ctx.state, 'corp', 3);
          addLog(ctx.state, 'corp', 'Corp gained 3 [credit] (Týr).');
        },
      },
      endTheRunSub,
    ],
  },
  ...tyrFlow.script,
};

// Engram Flush (Code Gate - Observer): When the Runner encounters this ice, choose a card type. For
// the remainder of the encounter, whenever you reveal the grip with a subroutine on this ice, you
// may trash 1 revealed card of the chosen type. [subroutine] Reveal the grip. [subroutine] Reveal
// the grip.
const ENGRAM_TYPES = ['event', 'hardware', 'program', 'resource'] as const;
const engramChosen = (state: GameState) => ENGRAM_TYPES[encounterFlag(state.activeRun?.encounter, EncounterFlag.engramFlushType) - 1];

const engramFlow = prompts({
  type: choice(({ state }, a) => {
    const i = ENGRAM_TYPES.indexOf(a.optionId as (typeof ENGRAM_TYPES)[number]);
    const encounter = state.activeRun?.encounter;
    if (i < 0 || !encounter) return;
    setEncounterFlag(encounter, EncounterFlag.engramFlushType, i + 1);
    addLog(state, 'corp', `Engram Flush: Corp chose ${a.optionId}.`);
  }),
  trash: cards(({ state }, a) => {
    const card = state.runner.grip.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    removeCard(state.runner.grip, card);
    state.runner.heap.push(card);
    noteTrashedFromHand(state, [card]);
    addLog(state, 'corp', `Corp trashed ${title(card)} from the grip (Engram Flush).`);
  }),
});

const engramReveal: Subroutine = {
  label: 'Reveal the grip.',
  resolve: ctx => {
    const { state } = ctx;
    const grip = [...state.runner.grip];
    revealInHand(state, 'runner', grip);
    addLog(state, 'corp', `Engram Flush: Corp revealed the grip: ${grip.length ? grip.map(title).join(', ') : 'empty'}.`);
    noteRevealed(state, 'corp', grip);
    signalReveal(state, 'runner', grip);
    const chosen = engramChosen(state);
    const targets = grip.filter(c => type(c) === chosen);
    if (targets.length > 0) engramFlow.cards(ctx, 'trash', cardsQuestion('corp', `Engram Flush: you may trash 1 revealed ${chosen}.`, ids(targets), 0, 1));
  },
};

const engramFlush: CardScript = {
  ice: {
    onEncounter: ctx =>
      engramFlow.choice(
        ctx,
        'type',
        choiceQuestion(
          'corp',
          'Engram Flush: choose a card type. Each time its subroutines reveal the grip, you may trash 1 card of that type.',
          ENGRAM_TYPES.map(t => ({ id: t, label: t[0].toUpperCase() + t.slice(1) })),
        ),
      ),
    subroutines: [engramReveal, engramReveal],
  },
  ...engramFlow.script,
};

// Konjin (Mythic - Psi): When the Runner encounters this ice, play a Psi Game. (Players secretly
// bid 0–2[credit]. Then each player reveals and spends their bid.) If the bids differ, you may
// choose another rezzed piece of ice. The Runner encounters that ice. (When that encounter ends, if
// the run has not ended, finish encountering this ice.)
const otherRezzedIce = (state: GameState, self: CardInstance) =>
  Object.values(state.corp.servers).flatMap(s => s.ice).filter(c => c.isRezzed && c.instanceId !== self.instanceId);

const konjinFlow = prompts({
  psi: psi((ctx, match) => {
    if (match || !ctx.state.activeRun) return;
    const others = otherRezzedIce(ctx.state, ctx.card);
    if (others.length > 0) konjinFlow.cards(ctx, 'ice', cardsQuestion('corp', 'Konjin: you may choose another rezzed piece of ice. The Runner encounters it.', ids(others), 0, 1));
  }),
  ice: cards(({ state, card }, a) => {
    const ice = otherRezzedIce(state, card).find(c => c.instanceId === a.ids[0]);
    if (!ice || !state.activeRun) return;
    addLog(state, 'corp', `Konjin: the Runner encounters ${title(ice)}.`);
    encounterOtherIce(state, ice);
  }),
});

const konjin: CardScript = {
  ice: {
    onEncounter: ctx => konjinFlow.psiGame(ctx, 'psi'),
    subroutines: [],
  },
  ...konjinFlow.script,
};

// F2P (Sentry): 2[credit]: Break 1 subroutine on this ice. Only the Runner can use this ability,
// and only if they are not tagged. [subroutine] Add 1 installed Runner card to the grip.
// [subroutine] Give the Runner 1 tag.
const f2pFlow = prompts({
  grip: cards(({ state }, a) => {
    const target = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!target) return;
    uninstallRunnerCard(state, target, 'grip');
    addLog(state, 'corp', `F2P: ${title(target)} was added to the grip.`);
  }),
});

const f2P: CardScript = {
  ice: {
    runnerBreakCost: 2,
    ownBreakBlocked: state => (state.runner.tags > 0 ? 'Only while the Runner is not tagged (F2P)' : null),
    subroutines: [
      {
        label: 'Add 1 installed Runner card to the grip.',
        resolve: ctx => {
          const targets = installedRunnerCards(ctx.state);
          if (targets.length > 0) f2pFlow.cards(ctx, 'grip', cardsQuestion('corp', 'F2P: add 1 installed Runner card to the grip.', ids(targets), 1, 1));
        },
      },
      { label: 'Give the Runner 1 tag.', resolve: ({ state }) => giveTags(state, 1) },
    ],
  },
  ...f2pFlow.script,
};

// Gold Farmer (Barrier): Whenever the Runner breaks a printed subroutine on this ice, they lose
// 1[credit]. [subroutine] End the run unless the Runner pays 3[credit]. [subroutine] End the run
// unless the Runner pays 3[credit].
const goldFarmerFlow = prompts({
  pay: choice((ctx, a) => answerUnlessPays(ctx.state, 3, a.optionId, () => endTheRun(ctx.state), 'Gold Farmer')),
});

const goldFarmerSub: Subroutine = {
  label: 'End the run unless the Runner pays 3 [credit].',
  resolve: ctx => {
    if (!goldFarmerFlow.askIf(ctx, 'pay', unlessPaysQuestion(ctx, 3, 'end the run'))) endTheRun(ctx.state);
  },
};

const GOLD_FARMER_LOSS = 1;
const goldFarmer: CardScript = {
  triggers: {
    subroutines_broken: (ctx, e) => {
      if (e.ice.instanceId !== ctx.card.instanceId) return;
      const printed = printedIndex(ctx.state, ctx.card, 2);
      const n = e.indices.filter(printed).length;
      if (n === 0) return;
      const lost = loseCredits(ctx.state, 'runner', n * GOLD_FARMER_LOSS);
      addLog(ctx.state, 'corp', `The Runner lost ${lost} [credit] (Gold Farmer).`);
    },
  },
  ice: { breakLoses: GOLD_FARMER_LOSS, subroutines: [goldFarmerSub, goldFarmerSub] },
  ...goldFarmerFlow.script,
};

// Akhet (Barrier): You can advance this ice. While there are 3 or more hosted advancement counters,
// this ice gets +3 strength and the Runner cannot break more than 1 of its printed subroutines
// during each encounter. [subroutine] Gain 1[credit]. Place 1 advancement counter on an installed
// card. [subroutine] End the run.
const akhetFlow = prompts({
  place: cards(({ state }, a) => {
    if (a.ids[0]) placeAdvancement(state, a.ids[0], 1, 'Akhet');
  }),
});

const akhet: CardScript = {
  liveValue: (_state, card) => (charged(card) ? '+3 strength, 1 break' : `${card.advancementCounters}/3 counters`),
  ice: {
    strengthModifier: (_state, ice) => (charged(ice) ? 3 : 0),
    breakRestriction: (state, ice, _breaker, indices) => {
      const encounter = state.activeRun?.encounter;
      if (!encounter || !charged(ice)) return null;
      const printed = printedIndex(state, ice, 2);
      const already = encounter.broken.filter((b, i) => b && printed(i)).length;
      return already + indices.filter(printed).length > 1 ? "Only 1 of Akhet's printed subroutines can be broken this encounter" : null;
    },
    subroutines: [
      {
        label: 'Gain 1 [credit]. Place 1 advancement counter on an installed card.',
        resolve: ctx => {
          gainCredits(ctx.state, 'corp', 1);
          addLog(ctx.state, 'corp', 'Corp gained 1 [credit] (Akhet).');
          const targets = installedCorpCards(ctx.state);
          if (targets.length > 0) akhetFlow.cards(ctx, 'place', cardsQuestion('corp', 'Akhet: place 1 advancement counter on an installed card.', ids(targets), 1, 1));
        },
      },
      endTheRunSub,
    ],
  },
  ...akhetFlow.script,
};

// Colossus (Sentry - Destroyer): You can advance this ice. It gets +1 strength for each hosted
// advancement counter. [subroutine] Give the Runner 1 tag. If there are 3 or more hosted
// advancement counters, instead give the Runner 2 tags. [subroutine] Trash 1 installed program. If
// there are 3 or more hosted advancement counters, instead trash 1 installed program and 1
// installed resource.
const colossusFlow = prompts({
  program: cards<{ resource: boolean }>((ctx, a, d) => {
    const { state } = ctx;
    const program = state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (program) {
      trashInstalledRunnerCard(state, program);
      addLog(state, 'corp', `Colossus: Corp trashed ${title(program)}.`);
    }
    if (d.resource) colossusResource(ctx);
  }),
  resource: cards(({ state }, a) => {
    const resource = state.runner.rig.resources.find(c => c.instanceId === a.ids[0]);
    if (!resource) return;
    trashInstalledRunnerCard(state, resource);
    addLog(state, 'corp', `Colossus: Corp trashed ${title(resource)}.`);
  }),
});

function colossusResource(ctx: Parameters<Subroutine['resolve']>[0]): void {
  const resources = ctx.state.runner.rig.resources;
  if (resources.length > 0) colossusFlow.cards(ctx, 'resource', cardsQuestion('corp', 'Colossus: trash 1 installed resource.', ids(resources), 1, 1));
}

const colossus: CardScript = {
  liveValue: (_state, card) => `+${card.advancementCounters} strength`,
  ice: {
    strengthModifier: (_state, ice) => ice.advancementCounters,
    subroutines: [
      {
        label: 'Give the Runner 1 tag (2 tags with 3 or more hosted advancement counters).',
        resolve: ({ state, card }) => giveTags(state, charged(card) ? 2 : 1),
      },
      {
        label: 'Trash 1 installed program (and 1 installed resource with 3 or more hosted advancement counters).',
        resolve: ctx => {
          const resource = charged(ctx.card);
          const programs = ctx.state.runner.rig.programs;
          if (programs.length > 0) return colossusFlow.cards(ctx, 'program', cardsQuestion('corp', 'Colossus: trash 1 installed program.', ids(programs), 1, 1), { resource });
          if (resource) colossusResource(ctx);
        },
      },
    ],
  },
  ...colossusFlow.script,
};

// Winchester (Sentry - Destroyer - Tracer): [subroutine] Trace[4]. If successful, trash 1 installed
// program. [subroutine] Trace[3]. If successful, trash 1 installed piece of hardware. While this
// ice is protecting HQ, it gains “[subroutine] Trace[3]. If successful, end the run.” after its
// other subroutines.
const winchesterFlow = prompts({
  programTrace: trace((ctx, success) => {
    const programs = ctx.state.runner.rig.programs;
    if (success && programs.length > 0) winchesterFlow.cards(ctx, 'program', cardsQuestion('corp', 'Winchester: trash 1 installed program.', ids(programs), 1, 1));
  }),
  hardwareTrace: trace((ctx, success) => {
    const hardware = ctx.state.runner.rig.hardware;
    if (success && hardware.length > 0) winchesterFlow.cards(ctx, 'hardware', cardsQuestion('corp', 'Winchester: trash 1 installed piece of hardware.', ids(hardware), 1, 1));
  }),
  endTrace: trace(({ state }, success) => {
    if (success) endTheRun(state);
  }),
  program: cards(({ state }, a) => winchesterTrash(state, a.ids[0])),
  hardware: cards(({ state }, a) => winchesterTrash(state, a.ids[0])),
});

function winchesterTrash(state: GameState, id: string | undefined): void {
  const target = installedRunnerCards(state).find(c => c.instanceId === id);
  if (!target) return;
  trashInstalledRunnerCard(state, target);
  addLog(state, 'corp', `Winchester: Corp trashed ${cardDef(target).title}.`);
}

const winchesterEndSub: Subroutine = { label: 'Trace[3]. If successful, end the run.', resolve: ctx => winchesterFlow.trace(ctx, 'endTrace', 3) };

const winchester: CardScript = {
  ice: {
    ownGains: (state, ice) => (serverOf(state, ice)?.id === 'hq' ? { subroutine: winchesterEndSub, count: 1, before: false } : null),
    subroutines: [
      { label: 'Trace[4]. If successful, trash 1 installed program.', resolve: ctx => winchesterFlow.trace(ctx, 'programTrace', 4) },
      { label: 'Trace[3]. If successful, trash 1 installed piece of hardware.', resolve: ctx => winchesterFlow.trace(ctx, 'hardwareTrace', 3) },
    ],
  },
  ...winchesterFlow.script,
};

export const uprisingCorpIceScripts: Record<string, CardScript> = {
  '26101': drafter,
  '26102': tyr,
  '26108': engramFlush,
  '26109': konjin,
  '26115': f2P,
  '26116': goldFarmer,
  '26123': akhet,
  '26124': colossus,
  '26125': winchester,
};
