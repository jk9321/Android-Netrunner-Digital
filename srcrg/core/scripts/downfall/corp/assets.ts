import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { signalReveal } from '../../../engine/signals';
import { addLog } from '../../../engine/log';
import { dealDamage } from '../../../engine/damage';
import { runnerSeesRd } from '../../../engine/rdKnowledge';
import { firstThisTurn } from '../../../engine/triggers';
import { addCounters, availableCredits, counters, drawForEffect, noteRevealed, removeBadPublicity } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { choice, choiceQuestion, prompts } from '../../steps';
import { isSelf, serverOf, title, yesNo } from '../../liberation/corp/helpers';

const isInstalled = (state: GameState, card: CardInstance) => !!serverOf(state, card);

/** "When your turn begins" on an installed card. */
export const corpTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'corp' && isInstalled(ctx.state, ctx.card)) fn(ctx);
};

/** "When the Runner trashes this asset, you may ..." (a rezzed asset: rules 9.1.8g). */
function onRunnerTrash(label: string, effect: (ctx: EffectContext) => void) {
  const flow = prompts({
    take: choice((ctx, a) => {
      if (a.optionId === 'yes') effect(ctx);
    }),
  });
  const trigger = (ctx: EffectContext, e: { card: CardInstance; wasRezzed: boolean }) => {
    if (isSelf(ctx, e.card) && e.wasRezzed) flow.choice(ctx, 'take', choiceQuestion('corp', `${title(ctx.card)} was trashed: ${label}?`, yesNo(label)));
  };
  return { trigger, script: flow.script };
}

// Calvin B4L3Y (Bioroid): Once per turn → [click]: Draw 2 cards. When the Runner trashes this
// asset, you may draw 2 cards.
const calvinTrash = onRunnerTrash('Draw 2 cards', ({ state }) => drawForEffect(state, 'corp', 2, 'Calvin B4L3Y'));
const calvinB4L3Y: CardScript = {
  abilities: [{ label: 'Draw 2 cards', clicks: 1, oncePerTurn: true, resolve: ({ state }) => drawForEffect(state, 'corp', 2, 'Calvin B4L3Y') }],
  triggers: { runner_trashed_corp_card: calvinTrash.trigger },
  ...calvinTrash.script,
};

// Nanoetching Matrix (Industrial): Once per turn → [click]: Gain 2[credit]. When the Runner trashes
// this asset, you may gain 2[credit].
const nanoGain = ({ state }: EffectContext) => {
  gainCredits(state, 'corp', 2);
  addLog(state, 'corp', 'Corp gained 2 [credit] (Nanoetching Matrix).');
};
const nanoTrash = onRunnerTrash('Gain 2 [credit]', nanoGain);
const nanoetchingMatrix: CardScript = {
  abilities: [{ label: 'Gain 2 [credit]', clicks: 1, oncePerTurn: true, resolve: nanoGain }],
  triggers: { runner_trashed_corp_card: nanoTrash.trigger },
  ...nanoTrash.script,
};

// Public Health Portal (Facility): When your turn begins, reveal the top card of R&D and gain
// 2[credit].
const publicHealthPortal: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(({ state }) => {
      const top = state.corp.rd[0];
      if (top) {
        runnerSeesRd(state, top);
        addLog(state, 'corp', `Public Health Portal: Corp revealed ${title(top)} from the top of R&D.`);
        noteRevealed(state, 'corp', [top]);
        signalReveal(state, 'corp', [top]);
      }
      gainCredits(state, 'corp', 2);
      addLog(state, 'corp', 'Corp gained 2 [credit] (Public Health Portal).');
    }),
  },
};

// Storgotic Resonator (Hostile): The first time each turn you trash a card that matches the faction
// of the Runnerʼs identity (from any location), place 1 power counter on this asset. [click],
// hosted power counter: Do 1 net damage.
const matchesRunnerFaction = (state: GameState, card: CardInstance) => cardDef(card).faction_code === cardDef(state.runner.identity).faction_code;

const storgoticResonator: CardScript = {
  liveValue: (_state, card) => `${counters(card, 'power')} power counter(s)`,
  firstEachTurn: { runner_card_trashed: (state, e) => e.byCorp && matchesRunnerFaction(state, e.card) },
  triggers: {
    runner_card_trashed: (ctx, e) => {
      if (!e.byCorp || !matchesRunnerFaction(ctx.state, e.card) || !firstThisTurn(ctx.state, ctx.card)) return;
      addCounters(ctx.card, 'power', 1);
      addLog(ctx.state, 'corp', 'Storgotic Resonator: 1 power counter placed on it.');
    },
  },
  abilities: [{ label: 'Do 1 net damage', clicks: 1, counters: { type: 'power', count: 1 }, resolve: ({ state }) => void dealDamage(state, 'net', 1) }],
};

// Daily Quest: Rez only during your action phase. Whenever the Runner makes a successful run on
// this server, they gain 2[credit]. When your turn begins, if the Runner did not make a successful
// run on this server during their last turn, gain 3[credit].
const dailyQuest: CardScript = {
  // rezBlocker replaces the engine's credit check, so it checks the cost too (rules 1.16.1)
  rezBlocker: (state, card, cost) => {
    if (state.activePlayer !== 'corp' || state.activeRun || state.turnStep) return 'Rez Daily Quest only during your action phase';
    return availableCredits(state, 'corp', { kind: 'rez', card }) < cost ? 'Not enough credits to rez' : null;
  },
  triggers: {
    successful_run: (ctx, e) => {
      if (serverOf(ctx.state, ctx.card)?.id !== e.server) return;
      gainCredits(ctx.state, 'runner', 2);
      addLog(ctx.state, 'runner', 'Runner gained 2 [credit] (Daily Quest).');
    },
    turn_begins: corpTurnBegins(({ state, card }) => {
      const server = serverOf(state, card)?.id;
      if (state.runnerLastTurnRuns.some(r => r.successful && r.server === server)) return;
      gainCredits(state, 'corp', 3);
      addLog(state, 'corp', 'Corp gained 3 [credit] (Daily Quest).');
    }),
  },
};

// Tiered Subscription (Advertisement): The first time each turn a run begins, gain 1[credit].
const tieredSubscription: CardScript = {
  firstEachTurn: { run_begins: () => true },
  triggers: {
    run_begins: ctx => {
      if (!firstThisTurn(ctx.state, ctx.card)) return;
      gainCredits(ctx.state, 'corp', 1);
      addLog(ctx.state, 'corp', 'Corp gained 1 [credit] (Tiered Subscription).');
    },
  },
};

// Roughneck Repair Squad (Industrial): [click][click][click]: Gain 6[credit]. You may remove 1 bad
// publicity.
const roughneckFlow = prompts({
  bp: choice(({ state }, a) => {
    if (a.optionId === 'yes' && removeBadPublicity(state, 1) > 0) addLog(state, 'corp', 'Corp removed 1 bad publicity (Roughneck Repair Squad).');
  }),
});
const roughneckRepairSquad: CardScript = {
  abilities: [
    {
      label: 'Gain 6 [credit]; you may remove 1 bad publicity',
      clicks: 3,
      resolve: ctx => {
        gainCredits(ctx.state, 'corp', 6);
        addLog(ctx.state, 'corp', 'Corp gained 6 [credit] (Roughneck Repair Squad).');
        if (ctx.state.corp.badPublicity > 0) roughneckFlow.choice(ctx, 'bp', choiceQuestion('corp', 'Roughneck Repair Squad: remove 1 bad publicity?', yesNo('Remove 1 bad publicity')));
      },
    },
  ],
  ...roughneckFlow.script,
};

// CSR Campaign (Advertisement): When your turn begins, you may draw 1 card.
const csrFlow = prompts({
  draw: choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'corp', 1, 'CSR Campaign');
  }),
});
const csrCampaign: CardScript = {
  triggers: { turn_begins: corpTurnBegins(ctx => csrFlow.choice(ctx, 'draw', choiceQuestion('corp', 'CSR Campaign: draw 1 card?', yesNo('Draw 1 card')))) },
  ...csrFlow.script,
};

export const downfallCorpAssetsScripts: Record<string, CardScript> = {
  '26033': calvinB4L3Y,
  '26034': nanoetchingMatrix,
  '26042': publicHealthPortal,
  '26043': storgoticResonator,
  '26048': dailyQuest,
  '26049': tieredSubscription,
  '26057': roughneckRepairSquad,
  '26064': csrCampaign,
};
