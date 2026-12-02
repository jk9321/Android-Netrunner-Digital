import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { findInstalledCorpCard } from '../../../engine/helpers';
import { dealDamage } from '../../../engine/damage';
import { iceSubroutines } from '../../../engine/ice';
import { iceHushed } from '../../../engine/lostAbilities';
import { availableCredits, bumpRunFlag, RunFlag, spendCredits, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, isSelf, serverOf, title, type, yesNo } from '../../liberation/corp/helpers';

/** Resolves subroutine `index` of `ice` outside its own resolution (Nanisivik Grid, ZATO City Grid); it counts as resolving during the run. */
function resolveSubroutineOf(state: GameState, ice: CardInstance, index: number, source: string): void {
  const sub = iceSubroutines(state, ice)[index];
  if (!sub) return;
  addLog(state, 'corp', `${source} resolves ${title(ice)}'s subroutine: ${sub.label}`);
  if (state.activeRun) bumpRunFlag(state, RunFlag.subroutineResolved);
  sub.resolve({ state, card: ice, side: 'corp' });
}

const subroutineOptions = (state: GameState, ice: CardInstance) => iceSubroutines(state, ice).map((s, i) => ({ id: String(i), label: s.label }));

// Djupstad Grid (Region): Whenever you score an agenda from the root of this server, do 1 core
// damage. Limit 1 region per server.
const djupstadGrid: CardScript = {
  triggers: {
    agenda_scored: (ctx, e) => {
      if (serverOf(ctx.state, ctx.card)?.id === e.serverId) dealDamage(ctx.state, 'core', 1);
    },
  },
};

// Mr. Hendrik (Ambush - Sysop): When the Runner accesses this upgrade while it is installed, you may
// pay 2[credit] to do 1 core damage. If the Runner has any [click] remaining, they may lose all their
// [click] to prevent this damage.
const hendrikFlow = prompts({
  pay: choice((ctx, a) => {
    const { state } = ctx;
    if (a.optionId !== 'yes' || availableCredits(state, 'corp') < 2) return;
    spendCredits(state, 'corp', 2);
    addLog(state, 'corp', 'Corp paid 2 [credit] (Mr. Hendrik).');
    if (state.runner.clicks === 0) return void dealDamage(state, 'core', 1);
    hendrikFlow.choice(ctx, 'prevent', choiceQuestion('runner', 'Mr. Hendrik: lose all your remaining [click] to prevent 1 core damage?', [
      { id: 'lose', label: `Lose all ${state.runner.clicks} [click]` },
      { id: 'no', label: 'Take 1 core damage' },
    ]));
  }),
  prevent: choice(({ state }, a) => {
    if (a.optionId === 'lose' && state.runner.clicks > 0) {
      addLog(state, 'runner', `Runner lost all ${state.runner.clicks} [click] to prevent the damage (Mr. Hendrik).`);
      state.runner.clicks = 0;
      return;
    }
    dealDamage(state, 'core', 1);
  }),
});

const mrHendrik: CardScript = {
  onAccessed: (ctx, where) => {
    if (where !== 'installed' || availableCredits(ctx.state, 'corp') < 2) return;
    hendrikFlow.choice(ctx, 'pay', choiceQuestion('corp', 'Mr. Hendrik: pay 2 [credit] to do 1 core damage?', yesNo('Pay 2 [credit]')));
  },
  ...hendrikFlow.script,
};

// Nanisivik Grid (Region): Whenever the Runner approaches this server, you may turn 1 facedown piece
// of ice in Archives faceup. If you do, resolve 1 subroutine on that ice. Limit 1 region per server.
const facedownIce = (state: GameState) => state.corp.archives.faceDown.filter(c => type(c) === 'ice');

const nanisivikFlow = prompts({
  ice: cards((ctx, a) => {
    const { state } = ctx;
    const ice = facedownIce(state).find(c => c.instanceId === a.ids[0]);
    if (!ice) return;
    state.corp.archives.faceDown.splice(state.corp.archives.faceDown.indexOf(ice), 1);
    state.corp.archives.faceUp.push(ice);
    addLog(state, 'corp', `Corp turned ${title(ice)} in Archives faceup (Nanisivik Grid).`);
    const options = subroutineOptions(state, ice);
    if (options.length === 0) return;
    nanisivikFlow.choice(ctx, 'sub', choiceQuestion('corp', `Nanisivik Grid: resolve which subroutine on ${title(ice)}?`, options), { iceId: ice.instanceId });
  }),
  sub: choice<{ iceId: string }>(({ state }, a, data) => {
    const ice = state.corp.archives.faceUp.find(c => c.instanceId === data.iceId);
    if (ice) resolveSubroutineOf(state, ice, Number(a.optionId), 'Nanisivik Grid');
  }),
});

const nanisivikGrid: CardScript = {
  triggers: {
    approach_server: (ctx, e) => {
      if (serverOf(ctx.state, ctx.card)?.id !== e.server) return;
      const ice = facedownIce(ctx.state);
      // Facedown Archives cards are hidden from the Runner (rules 4.4.6b): asked even when there is none (askEvenIfNone)
      nanisivikFlow.evenIfNone(
        ctx,
        'corp',
        ice.length > 0,
        () => nanisivikFlow.cards(ctx, 'ice', cardsQuestion('corp', 'Nanisivik Grid: you may turn 1 facedown piece of ice in Archives faceup to resolve 1 of its subroutines.', ids(ice), 0, 1)),
        'Nanisivik Grid: no facedown ice in Archives.',
      );
    },
  },
  ...nanisivikFlow.script,
};

// Yakov Erikovich Avdakov (Executive): Whenever a player trashes a card (including this upgrade) from
// the root of this server or protecting it, except during installation, gain 2[credit].
const yakov: CardScript = {
  triggers: {
    corp_card_trashed: (ctx, e) => {
      const { state, card } = ctx;
      // Trashed itself it still reacts (rules 9.1.8g), if it was rezzed; otherwise it must still be in that server
      const here = isSelf(ctx, e.card) ? e.wasRezzed : serverOf(state, card)?.id === e.serverId;
      if (!here) return;
      gainCredits(state, 'corp', 2);
      addLog(state, 'corp', 'Corp gained 2 [credit] (Yakov Erikovich Avdakov).');
    },
  },
};

// ZATO City Grid (Region): Remote server only. Each piece of ice protecting this server gains "When
// the Runner encounters this ice, choose 1 subroutine on it. You may trash this ice to resolve that
// subroutine.". Limit 1 region per server.
const zatoFlow = prompts({
  sub: choice<{ iceId: string }>(({ state }, a, data) => {
    if (a.optionId === 'no') return;
    const ice = findInstalledCorpCard(state, String(data.iceId))?.card;
    if (!ice) return;
    // Read the subroutine first: the ice leaves play when it is trashed
    const sub = iceSubroutines(state, ice)[Number(a.optionId)];
    if (!sub) return;
    trashInstalledCard(state, ice);
    addLog(state, 'corp', `Corp trashed ${title(ice)} to resolve its subroutine: ${sub.label} (ZATO City Grid)`);
    if (state.activeRun) bumpRunFlag(state, RunFlag.subroutineResolved);
    sub.resolve({ state, card: ice, side: 'corp' });
  }),
});

const zatoCityGrid: CardScript = {
  installOnly: 'remote',
  triggers: {
    encounter_ice: (ctx: EffectContext, e) => {
      const { state, card } = ctx;
      const server = serverOf(state, card);
      if (!server || !server.ice.some(c => c.instanceId === e.ice.instanceId)) return;
      if (iceHushed(state, e.ice)) return; // Hush: the ice cannot gain abilities (rules 9.1.9)
      const options = subroutineOptions(state, e.ice);
      if (options.length === 0) return;
      zatoFlow.choice(
        ctx,
        'sub',
        choiceQuestion('corp', `ZATO City Grid: trash ${title(e.ice)} to resolve 1 of its subroutines?`, [...options, { id: 'no', label: "Don't trash it" }]),
        { iceId: e.ice.instanceId },
      );
    },
  },
  ...zatoFlow.script,
};

export const parhelionCorpUpgradesScripts: Record<string, CardScript> = {
  '33102': djupstadGrid,
  '33103': mrHendrik,
  '33111': nanisivikGrid,
  '33126': yakov,
  '33127': zatoCityGrid,
};
