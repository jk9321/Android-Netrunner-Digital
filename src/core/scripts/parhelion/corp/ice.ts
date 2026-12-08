import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { dealDamage, giveTags, installedRunnerCards, trashInstalledRunnerCard } from '../../../engine/damage';
import { endTheRun } from '../../../engine/runEnd';
import { grantedBefore } from '../../../engine/ice';
import { completeRez } from '../../../engine/actions/corp';
import { availableCredits, corpTrashFromHQ, derez, drawForEffect, installedIce, loseCredits, spendCredits, trashInstalledCard } from '../../../engine/cardEffects';
import { cannotBreakKey, encounterFlag, EncounterFlag, RunFlag, runFlagOf, setEncounterFlag, setRunFlag } from '../../../engine/flags';
import { CardScript, Subroutine } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { hasKeyword, ids, installedCorpCards, title, yesNo } from '../../liberation/corp/helpers';

const endTheRunSub: Subroutine = { label: 'End the run.', resolve: ({ state }) => endTheRun(state) };

const isHarmonic = (card: CardInstance) => hasKeyword(card, 'harmonic');
const rezzedHarmonicIce = (state: GameState) => installedIce(state).filter(c => c.isRezzed && isHarmonic(c));

/** Printed subroutine indices of `ice` in the current encounter (after any it gained before them, rules 9.8.3a). */
export function printedIndex(state: GameState, ice: CardInstance, printedCount: number): (i: number) => boolean {
  const first = grantedBefore(state, ice);
  return i => i >= first && i < first + printedCount;
}

// Bloop (Sentry - AP - Destroyer - Harmonic): As an additional cost to rez this ice, derez another
// piece of harmonic ice. [subroutine] Do 1 core damage. [subroutine] Trash 1 installed program.
// [subroutine] Trash 1 installed program.
const otherRezzedHarmonic = (state: GameState, self: CardInstance) => rezzedHarmonicIce(state).filter(c => c.instanceId !== self.instanceId);

const bloopFlow = prompts({
  rez_cost: choice<{ cost: number }>(({ state, card }, a, data) => {
    const other = otherRezzedHarmonic(state, card).find(c => c.instanceId === a.optionId);
    if (!other) return;
    spendCredits(state, 'corp', Number(data.cost ?? 0), { kind: 'rez', card });
    derez(state, other);
    addLog(state, 'corp', `Corp derezzed ${title(other)} to rez Bloop.`, undefined, 'rez');
    completeRez(state, card);
  }),
  trash: cards(({ state }, a) => {
    const program = state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(state, program);
    addLog(state, 'corp', `Bloop trashed ${title(program)}.`);
  }),
});

const bloopTrashProgram: Subroutine = {
  label: 'Trash 1 installed program.',
  resolve: ctx => {
    const programs = ctx.state.runner.rig.programs;
    if (programs.length > 0) bloopFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Bloop: trash 1 installed program.', ids(programs), 1, 1));
  },
};

const bloop: CardScript = {
  rezBlocker: (state, card, cost) => {
    if (otherRezzedHarmonic(state, card).length === 0) return 'Derez another piece of harmonic ice to rez Bloop (additional cost)';
    return availableCredits(state, 'corp', { kind: 'rez', card }) >= cost ? null : 'Not enough credits to rez';
  },
  payRez: (ctx, cost) =>
    bloopFlow.choice(
      ctx,
      'rez_cost',
      choiceQuestion('corp', 'Bloop: derez which other piece of harmonic ice?', otherRezzedHarmonic(ctx.state, ctx.card).map(c => ({ id: c.instanceId, label: `Derez ${title(c)}` }))),
      { cost },
    ),
  ice: {
    subroutines: [{ label: 'Do 1 core damage.', resolve: ({ state }) => void dealDamage(state, 'core', 1) }, bloopTrashProgram, bloopTrashProgram],
  },
  ...bloopFlow.script,
};

// Pulse (Code Gate - Harmonic): When you rez this ice during a run against this server, the Runner
// loses [click]. [subroutine] The Runner loses 1[credit] for each rezzed piece of harmonic ice.
// [subroutine] End the run unless the Runner spends [click].
const pulseFlow = prompts({
  click: choice(({ state }, a) => {
    if (a.optionId === 'click' && state.runner.clicks > 0) {
      state.runner.clicks -= 1;
      addLog(state, 'runner', 'Runner spent [click] (Pulse).');
    } else endTheRun(state);
  }),
});

const pulse: CardScript = {
  liveValue: state => `The Runner would lose ${rezzedHarmonicIce(state).length}[credit]`,
  ice: {
    onRezDuringRunOnServer: ({ state }) => {
      if (state.runner.clicks > 0) state.runner.clicks -= 1;
      addLog(state, 'corp', 'The Runner lost [click] (Pulse).');
    },
    subroutines: [
      {
        label: 'The Runner loses 1 [credit] for each rezzed piece of harmonic ice.',
        resolve: ({ state }) => {
          const lost = loseCredits(state, 'runner', rezzedHarmonicIce(state).length);
          addLog(state, 'corp', `The Runner lost ${lost} [credit] (Pulse).`);
        },
      },
      {
        label: 'End the run unless the Runner spends [click].',
        resolve: ctx => {
          if (ctx.state.runner.clicks === 0) return endTheRun(ctx.state);
          pulseFlow.choice(ctx, 'click', choiceQuestion('runner', 'Pulse: spend [click], or the run ends?', [
            { id: 'click', label: 'Spend [click]', needs: { clicks: 1 } },
            { id: 'end', label: 'End the run' },
          ]));
        },
      },
    ],
  },
  ...pulseFlow.script,
};

// Hafrún (Barrier - Code Gate): When you rez this ice during a run against this server, you may
// trash 1 card from HQ. If you do, choose 1 installed Runner card. That cardʼs abilities cannot
// break subroutines for the remainder of that run. [subroutine] End the run.
const hafrunFlow = prompts({
  hq: cards((ctx, a) => {
    if (a.ids.length === 0) return;
    corpTrashFromHQ(ctx.state, a.ids);
    addLog(ctx.state, 'corp', 'Corp trashed 1 card from HQ (Hafrún).');
    const targets = installedRunnerCards(ctx.state);
    if (targets.length > 0) hafrunFlow.cards(ctx, 'target', cardsQuestion('corp', 'Hafrún: choose 1 installed Runner card. Its abilities cannot break subroutines for the rest of this run.', ids(targets), 1, 1));
  }),
  target: cards(({ state }, a) => {
    const card = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!card || !state.activeRun) return;
    setRunFlag(state.activeRun, cannotBreakKey(card.instanceId));
    addLog(state, 'corp', `Hafrún: ${title(card)} cannot break subroutines for the rest of this run.`);
  }),
});

const hafrun: CardScript = {
  ice: {
    onRezDuringRunOnServer: ctx => {
      const hq = ctx.state.corp.hq;
      if (hq.length > 0) hafrunFlow.cards(ctx, 'hq', cardsQuestion('corp', 'Hafrún: you may trash 1 card from HQ.', ids(hq), 0, 1));
    },
    subroutines: [endTheRunSub],
  },
  ...hafrunFlow.script,
};

// Vampyronassa (Code Gate - AP): [subroutine] The Runner loses 2[credit]. [subroutine] Gain
// 2[credit]. [subroutine] Do 2 net damage. [subroutine] You may draw 1 or 2 cards.
const vampyFlow = prompts({
  draw: choice(({ state }, a) => {
    const n = Number(a.optionId);
    if (n > 0) drawForEffect(state, 'corp', n, 'Vampyronassa');
  }),
});

const vampyronassa: CardScript = {
  ice: {
    subroutines: [
      {
        label: 'The Runner loses 2 [credit].',
        resolve: ({ state }) => {
          const lost = loseCredits(state, 'runner', 2);
          addLog(state, 'corp', `The Runner lost ${lost} [credit] (Vampyronassa).`);
        },
      },
      {
        label: 'Gain 2 [credit].',
        resolve: ({ state }) => {
          gainCredits(state, 'corp', 2);
          addLog(state, 'corp', 'Corp gained 2 [credit] (Vampyronassa).');
        },
      },
      { label: 'Do 2 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 2) },
      {
        label: 'You may draw 1 or 2 cards.',
        resolve: ctx =>
          vampyFlow.choice(ctx, 'draw', choiceQuestion('corp', 'Vampyronassa: draw how many cards?', [
            { id: '2', label: 'Draw 2 cards' },
            { id: '1', label: 'Draw 1 card' },
            { id: '0', label: "Don't draw" },
          ])),
      },
    ],
  },
  ...vampyFlow.script,
};

// Klevetnik (Barrier): When you rez this ice during a run against this server, you may have the
// Runner gain 2[credit]. If you do, choose 1 installed resource. That resource loses all abilities
// until your next turn ends. [subroutine] End the run.
const klevetnikFlow = prompts({
  gift: choice((ctx, a) => {
    if (a.optionId !== 'yes') return;
    gainCredits(ctx.state, 'runner', 2);
    addLog(ctx.state, 'corp', 'The Runner gained 2 [credit] (Klevetnik).');
    const resources = ctx.state.runner.rig.resources;
    if (resources.length > 0) klevetnikFlow.cards(ctx, 'target', cardsQuestion('corp', 'Klevetnik: choose 1 installed resource. It loses all abilities until the end of your next turn.', ids(resources), 1, 1));
  }),
  target: cards(({ state }, a) => {
    const resource = state.runner.rig.resources.find(c => c.instanceId === a.ids[0]);
    if (!resource) return;
    // "Until your next turn ends" (rules 9.1.9): the Corp's next turn is the next turn number (engine/lostAbilities.ts)
    resource.losesAbilitiesThroughCorpTurn = state.turnNumber + 1;
    addLog(state, 'corp', `Klevetnik: ${title(resource)} loses all abilities until the end of the Corp's next turn.`);
  }),
});

const klevetnik: CardScript = {
  ice: {
    onRezDuringRunOnServer: ctx => klevetnikFlow.choice(ctx, 'gift', choiceQuestion('corp', 'Klevetnik: have the Runner gain 2 [credit] to blank 1 of their resources?', yesNo('The Runner gains 2 [credit]'))),
    subroutines: [endTheRunSub],
  },
  ...klevetnikFlow.script,
};

// Unsmiling Tsarevna (Sentry - AP): When you rez this ice during a run against this server, you may
// have the Runner gain 2[credit]. If you do, during each encounter with this ice for the remainder
// of that run, the Runner cannot break more than 1 of its printed subroutines. [subroutine] Give
// the Runner 1 tag. [subroutine] Do 2 net damage. [subroutine] You may draw 2 cards.
const tsarevnaKey = (ice: CardInstance) => `${RunFlag.breakOnePrintedPrefix}${ice.instanceId}`;

const tsarevnaFlow = prompts({
  gift: choice(({ state, card }, a) => {
    if (a.optionId !== 'yes' || !state.activeRun) return;
    gainCredits(state, 'runner', 2);
    setRunFlag(state.activeRun, tsarevnaKey(card));
    addLog(state, 'corp', 'The Runner gained 2 [credit]: they cannot break more than 1 of Unsmiling Tsarevna\'s printed subroutines this run.');
  }),
  draw: choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'corp', 2, 'Unsmiling Tsarevna');
  }),
});

const unsmilingTsarevna: CardScript = {
  ice: {
    onRezDuringRunOnServer: ctx =>
      tsarevnaFlow.choice(ctx, 'gift', choiceQuestion('corp', 'Unsmiling Tsarevna: have the Runner gain 2 [credit] so they can break at most 1 of its printed subroutines this run?', yesNo('The Runner gains 2 [credit]'))),
    breakRestriction: (state, ice, _breaker, indices) => {
      const encounter = state.activeRun?.encounter;
      if (!encounter || !runFlagOf(state.activeRun, tsarevnaKey(ice))) return null;
      const printed = printedIndex(state, ice, 3);
      const already = encounter.broken.filter((b, i) => b && printed(i)).length;
      return already + indices.filter(printed).length > 1 ? 'Only 1 of Unsmiling Tsarevna\'s printed subroutines can be broken this encounter' : null;
    },
    subroutines: [
      { label: 'Give the Runner 1 tag.', resolve: ({ state }) => giveTags(state, 1) },
      { label: 'Do 2 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 2) },
      { label: 'You may draw 2 cards.', resolve: ctx => tsarevnaFlow.choice(ctx, 'draw', choiceQuestion('corp', 'Unsmiling Tsarevna: draw 2 cards?', yesNo('Draw 2 cards'))) },
    ],
  },
  ...tsarevnaFlow.script,
};

// Anvil (Code Gate): When the Runner encounters this ice, you may trash 1 of your other installed
// cards. If you do, the Runner cannot break this iceʼs printed subroutines for the remainder of
// this encounter. [subroutine] Gain 1[credit]. The Runner loses 1[credit]. [subroutine] The Runner
// trashes 1 of their installed cards.
const anvilFlow = prompts({
  trash: cards(({ state, card }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0] && c.instanceId !== card.instanceId);
    const encounter = state.activeRun?.encounter;
    if (!target || !encounter) return;
    const name = target.isRezzed ? title(target) : 'an installed card';
    trashInstalledCard(state, target);
    setEncounterFlag(encounter, EncounterFlag.printedUnbreakable);
    addLog(state, 'corp', `Corp trashed ${name}: Anvil's printed subroutines cannot be broken this encounter.`);
  }),
  own: cards(({ state }, a) => {
    const card = installedRunnerCards(state).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    trashInstalledRunnerCard(state, card);
    addLog(state, 'runner', `Runner trashed ${title(card)} (Anvil).`);
  }),
});

const anvil: CardScript = {
  ice: {
    onEncounter: ctx => {
      const others = installedCorpCards(ctx.state).filter(c => c.instanceId !== ctx.card.instanceId);
      if (others.length > 0) anvilFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Anvil: you may trash 1 of your other installed cards so its printed subroutines cannot be broken this encounter.', ids(others), 0, 1));
    },
    breakRestriction: (state, ice, _breaker, indices) => {
      const encounter = state.activeRun?.encounter;
      if (!encounter || !encounterFlag(encounter, EncounterFlag.printedUnbreakable)) return null;
      const printed = printedIndex(state, ice, 2);
      return indices.some(printed) ? 'Anvil\'s printed subroutines cannot be broken this encounter' : null;
    },
    subroutines: [
      {
        label: 'Gain 1 [credit]. The Runner loses 1 [credit].',
        resolve: ({ state }) => {
          gainCredits(state, 'corp', 1);
          loseCredits(state, 'runner', 1);
          addLog(state, 'corp', 'Corp gained 1 [credit] and the Runner lost 1 [credit] (Anvil).');
        },
      },
      {
        label: 'The Runner trashes 1 of their installed cards.',
        resolve: ctx => {
          const mine = installedRunnerCards(ctx.state);
          if (mine.length > 0) anvilFlow.cards(ctx, 'own', cardsQuestion('runner', 'Anvil: trash 1 of your installed cards.', ids(mine), 1, 1));
        },
      },
    ],
  },
  ...anvilFlow.script,
};

export const parhelionCorpIceScripts: Record<string, CardScript> = {
  '33098': bloop,
  '33099': pulse,
  '33108': hafrun,
  '33109': vampyronassa,
  '33116': klevetnik,
  '33117': unsmilingTsarevna,
  '33124': anvil,
};
