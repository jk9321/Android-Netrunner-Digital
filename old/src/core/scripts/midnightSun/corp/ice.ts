import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { dealDamage, giveTags, trashInstalledRunnerCard } from '../../../engine/damage';
import { iceSubtypes } from '../../../engine/ice';
import { addCounters, availableCredits, corpTrashFromHQ, counters, derez, installedIce, loseCredits, spendCredits, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, RezCounters, Subroutine } from '../../types';
import { gainCredits, takeFromRD } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, installedCorpCards, isSelf, placeAdvancement, placeAdvancementQuestion, title, type, yesNo } from '../../liberation/corp/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { BIOROID_PAID_LOCKED } from '../../../engine/flags';
import { isHarmonic, rezzedHarmonicIce } from '../../cardHelpers';
import { endTheRunSub } from '../../cardHelpers';

// Echo (Barrier - Harmonic): Whenever you rez a piece of harmonic ice, place 1 power counter on
// this ice. This ice gains "[subroutine] End the run." for each hosted power counter.
/** Echo's counter for a harmonic ice rezzed, its own rez included (rule 8.1.2e: a card is rezzed at the end of its rez). */
const ECHO_COUNTERS: RezCounters = { kind: 'power', count: 1 };

const echo: CardScript = {
  liveValue: (_state, card) => `${counters(card, 'power')} "End the run." subroutine(s)`,
  triggers: {
    rezzed: (ctx, e) => {
      if (!ctx.card.isRezzed || !isHarmonic(e.card)) return;
      addCounters(ctx.card, 'power', ECHO_COUNTERS.count);
      addLog(ctx.state, 'corp', `Echo: ${ECHO_COUNTERS.count} power counter placed on it.`);
    },
  },
  ice: {
    countersOnRez: () => ECHO_COUNTERS,
    ownGains: (_state, ice) => ({ subroutine: endTheRunSub, count: counters(ice, 'power'), before: false }),
    subroutines: [],
  },
};

// Hákarl 1.0 (Barrier - Bioroid - AP): When you rez this ice during a run against this server, you
// may derez another installed card. If you do, the Runner cannot use paid abilities printed on
// bioroid ice for the remainder of this turn. Lose [click]: Break 1 subroutine on this ice. Only
// the Runner can use this ability. [subroutine] Do 1 core damage. [subroutine] End the run.
const hakarlFlow = prompts({
  derez: cards(({ state, card }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0] && c.instanceId !== card.instanceId && c.isRezzed);
    if (!target) return;
    derez(state, target);
    state.turnFlags[BIOROID_PAID_LOCKED] = 1;
    addLog(state, 'corp', `Hákarl 1.0: Corp derezzed ${title(target)}. The Runner cannot use paid abilities on bioroid ice this turn.`);
  }),
});

const hakarl10: CardScript = {
  ice: {
    onRezDuringRunOnServer: ctx => {
      const others = installedCorpCards(ctx.state).filter(c => c.isRezzed && !isSelf(ctx, c));
      if (others.length > 0) hakarlFlow.cards(ctx, 'derez', cardsQuestion('corp', 'Hákarl 1.0: you may derez another installed card. If you do, the Runner cannot use paid abilities on bioroid ice this turn.', ids(others), 0, 1));
    },
    subroutines: [{ label: 'Do 1 core damage.', resolve: ({ state }) => void dealDamage(state, 'core', 1) }, endTheRunSub],
  },
  ...hakarlFlow.script,
};

// Wave (Code Gate - Harmonic): When you rez this ice during a run against this server, you may
// search R&D for a piece of ice and reveal it. (Shuffle R&D after searching it.) Add that ice to
// HQ. [subroutine] Gain 1[credit] for each rezzed piece of harmonic ice.
const waveFlow = prompts({
  search: cards(({ state }, a) => {
    const card = a.ids.length ? takeFromRD(state, a.ids[0]) : undefined;
    if (!card) return shuffleRD(state);
    state.corp.hq.push(card);
    addLog(state, 'corp', `Wave: Corp added ${title(card)} to HQ.`);
  }),
});

const wave: CardScript = {
  liveValue: state => `Gains ${rezzedHarmonicIce(state).length}[credit]`,
  ice: {
    onRezDuringRunOnServer: ctx =>
      waveFlow.cards(ctx, 'search', cardsQuestion('corp', 'Wave: you may search R&D for a piece of ice, reveal it and add it to HQ.', ids(ctx.state.corp.rd.filter(c => type(c) === 'ice')), 0, 1)),
    subroutines: [
      {
        label: 'Gain 1 [credit] for each rezzed piece of harmonic ice.',
        resolve: ({ state }) => {
          const n = rezzedHarmonicIce(state).length;
          gainCredits(state, 'corp', n);
          addLog(state, 'corp', `Corp gained ${n} [credit] (Wave).`);
        },
      },
    ],
  },
  ...waveFlow.script,
};

// Anemone (Sentry - AP): When you rez this ice during a run against this server, you may trash 1
// card from HQ to do 2 net damage. [subroutine] Do 1 net damage.
const anemoneFlow = prompts({
  hq: cards(({ state }, a) => {
    if (a.ids.length === 0) return;
    corpTrashFromHQ(state, a.ids);
    addLog(state, 'corp', 'Corp trashed 1 card from HQ (Anemone).');
    dealDamage(state, 'net', 2);
  }),
});

const anemone: CardScript = {
  ice: {
    onRezDuringRunOnServer: ctx => {
      const hq = ctx.state.corp.hq;
      if (hq.length > 0) anemoneFlow.cards(ctx, 'hq', cardsQuestion('corp', 'Anemone: you may trash 1 card from HQ to do 2 net damage.', ids(hq), 0, 1));
    },
    subroutines: [{ label: 'Do 1 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 1) }],
  },
  ...anemoneFlow.script,
};

// Bathynomus (Sentry - AP): While this ice is protecting Archives, it gets +3 strength.
// [subroutine] Do 3 net damage.
const bathynomus: CardScript = {
  ice: {
    strengthModifier: (state, ice) => (state.corp.servers.archives?.ice.some(c => c.instanceId === ice.instanceId) ? 3 : 0),
    subroutines: [{ label: 'Do 3 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 3) }],
  },
};

// Ivik (Barrier - AP): The rez cost of this ice is lowered by 1[credit] for each rezzed piece of
// code gate ice. [subroutine] Do 2 net damage. [subroutine] End the run.
const rezzedCodeGates = (state: GameState) => installedIce(state).filter(c => c.isRezzed && iceSubtypes(c, state).includes('code gate')).length;

const ivik: CardScript = {
  liveValue: state => `Rez cost ${rezzedCodeGates(state)}[credit] lower`,
  ownRezCostModifier: state => -rezzedCodeGates(state),
  ice: {
    subroutines: [{ label: 'Do 2 net damage.', resolve: ({ state }) => void dealDamage(state, 'net', 2) }, endTheRunSub],
  },
};

// Mestnichestvo (Code Gate): You can advance this ice. When the Runner encounters this ice, you may
// remove 1 hosted advancement counter. If you do, the Runner loses 3[credit]. [subroutine] The
// Runner loses 3[credit]. [subroutine] End the run.
const runnerLoses3: Subroutine = {
  label: 'The Runner loses 3 [credit].',
  resolve: ({ state }) => {
    const lost = loseCredits(state, 'runner', 3);
    addLog(state, 'corp', `The Runner lost ${lost} [credit] (Mestnichestvo).`);
  },
};

const mestnichestvoFlow = prompts({
  use: choice((ctx, a) => {
    if (a.optionId !== 'yes' || ctx.card.advancementCounters === 0) return;
    ctx.card.advancementCounters -= 1;
    addLog(ctx.state, 'corp', 'Corp removed 1 advancement counter from Mestnichestvo.');
    runnerLoses3.resolve(ctx);
  }),
});

const mestnichestvo: CardScript = {
  ice: {
    onEncounter: ctx => {
      if (ctx.card.advancementCounters > 0)
        mestnichestvoFlow.choice(ctx, 'use', choiceQuestion('corp', 'Mestnichestvo: remove 1 hosted advancement counter to make the Runner lose 3 [credit]?', yesNo('Remove 1 counter: the Runner loses 3 [credit]')));
    },
    subroutines: [runnerLoses3, endTheRunSub],
  },
  ...mestnichestvoFlow.script,
};

// Vasilisa (Sentry - Observer): When the Runner encounters this ice, you may pay 1[credit]. If you
// do, place 1 advancement counter on an installed card you can advance. [subroutine] Give the
// Runner 1 tag.
const vasilisaFlow = prompts({
  pay: choice((ctx, a) => {
    if (a.optionId !== 'yes' || availableCredits(ctx.state, 'corp') < 1) return;
    spendCredits(ctx.state, 'corp', 1);
    addLog(ctx.state, 'corp', 'Corp paid 1 [credit] (Vasilisa).');
    vasilisaFlow.askIf(ctx, 'place', placeAdvancementQuestion(ctx, 1));
  }),
  place: cards(({ state }, a) => {
    if (a.ids[0]) placeAdvancement(state, a.ids[0], 1, 'Vasilisa');
  }),
});

const vasilisa: CardScript = {
  ice: {
    onEncounter: ctx => {
      if (availableCredits(ctx.state, 'corp') >= 1 && placeAdvancementQuestion(ctx, 1))
        vasilisaFlow.choice(ctx, 'pay', choiceQuestion('corp', 'Vasilisa: pay 1 [credit] to place 1 advancement counter on an installed card you can advance?', yesNo('Pay 1 [credit]')));
    },
    subroutines: [{ label: 'Give the Runner 1 tag.', resolve: ({ state }) => giveTags(state, 1) }],
  },
  ...vasilisaFlow.script,
};

// Envelopment (Barrier): When you rez this ice, place 4 power counters on it. When your turn
// begins, remove 1 hosted power counter. This ice gains "[subroutine] End the run." before its
// other subroutines for each hosted power counter. [subroutine] Trash this ice.
const ENVELOPMENT_COUNTERS: RezCounters = { kind: 'power', count: 4 };

const envelopment: CardScript = {
  liveValue: (_state, card) => `${counters(card, 'power')} "End the run." subroutine(s) before "Trash this ice."`,
  triggers: {
    rezzed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      addCounters(ctx.card, 'power', ENVELOPMENT_COUNTERS.count);
      addLog(ctx.state, 'corp', `Envelopment: ${ENVELOPMENT_COUNTERS.count} power counters placed on it.`);
    },
    turn_begins: (ctx, e) => {
      if (e.side !== 'corp' || !ctx.card.isRezzed || counters(ctx.card, 'power') === 0) return;
      addCounters(ctx.card, 'power', -1);
      addLog(ctx.state, 'corp', 'Envelopment: 1 power counter removed.');
    },
  },
  ice: {
    countersOnRez: () => ENVELOPMENT_COUNTERS,
    ownGains: (_state, ice) => ({ subroutine: endTheRunSub, count: counters(ice, 'power'), before: true }),
    subroutines: [
      {
        label: 'Trash this ice.',
        resolve: ({ state, card }) => {
          trashInstalledCard(state, card);
          addLog(state, 'corp', 'Envelopment trashed itself.');
        },
      },
    ],
  },
};

// Maskirovka (Barrier): [subroutine] Gain 2[credit]. [subroutine] End the run.
const maskirovka: CardScript = {
  ice: {
    subroutines: [
      {
        label: 'Gain 2 [credit].',
        resolve: ({ state }) => {
          gainCredits(state, 'corp', 2);
          addLog(state, 'corp', 'Corp gained 2 [credit] (Maskirovka).');
        },
      },
      endTheRunSub,
    ],
  },
};

// Stavka (Sentry - Destroyer): When you rez this ice, you may trash 1 of your other installed
// cards. If you do, this ice gets +5 strength for the remainder of the run. [subroutine] Trash 1
// installed program. [subroutine] Trash 1 installed program.
const stavkaFlow = prompts({
  trash: cards(({ state, card }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0] && c.instanceId !== card.instanceId);
    if (!target) return;
    const name = target.isRezzed ? title(target) : 'an installed card';
    trashInstalledCard(state, target);
    const run = state.activeRun;
    if (run) {
      run.iceRunStrength ??= {};
      run.iceRunStrength[card.instanceId] = (run.iceRunStrength[card.instanceId] ?? 0) + 5;
    }
    addLog(state, 'corp', `Corp trashed ${name}: Stavka gets +5 strength for the rest of the run.`);
  }),
  program: cards(({ state }, a) => {
    const program = state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(state, program);
    addLog(state, 'corp', `Stavka trashed ${title(program)}.`);
  }),
});

const stavkaTrashProgram: Subroutine = {
  label: 'Trash 1 installed program.',
  resolve: ctx => {
    const programs = ctx.state.runner.rig.programs;
    if (programs.length > 0) stavkaFlow.cards(ctx, 'program', cardsQuestion('corp', 'Stavka: trash 1 installed program.', ids(programs), 1, 1));
  },
};

const stavka: CardScript = {
  triggers: {
    rezzed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      const others = installedCorpCards(ctx.state).filter(c => !isSelf(ctx, c));
      if (others.length > 0) stavkaFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Stavka: you may trash 1 of your other installed cards. If you do, Stavka gets +5 strength for the rest of the run.', ids(others), 0, 1));
    },
  },
  ice: { subroutines: [stavkaTrashProgram, stavkaTrashProgram] },
  ...stavkaFlow.script,
};

export const midnightSunCorpIceScripts: Record<string, CardScript> = {
  '33035': echo,
  '33036': hakarl10,
  '33037': wave,
  '33043': anemone,
  '33044': bathynomus,
  '33045': ivik,
  '33053': mestnichestvo,
  '33054': vasilisa,
  '33060': envelopment,
  '33061': maskirovka,
  '33062': stavka,
};
