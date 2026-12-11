import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { endTheRun } from '../../../engine/runEnd';
import { encounterOtherIce } from '../../../engine/ice';
import { findInstalledCorpCard, locateCorpCard, noteArchived, removeCard } from '../../../engine/helpers';
import { firstThisTurn } from '../../../engine/triggers';
import { drawForEffect, trashInstalledCard } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { answerUnlessPays, gainCredits, unlessPaysQuestion } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { ids, serverOf, title, yesNo } from '../../liberation/corp/helpers';
import { corpTurnBegins } from '../../downfall/corp/assets';

const ownServer = (ctx: EffectContext) => serverOf(ctx.state, ctx.card);

// Tranquility Home Grid (Region): Remote server only. The first time each turn you install a card
// in the root of this server, gain 2[credit] or draw 1 card. Limit 1 region per server.
// "The first time" counts every install in that server's root this turn, Tranquility rezzed or not, installed yet or
// not (rules 9.3.2b, 9.6.5b): one count per server (the bucket). Its own install into the root is not counted.
const TRANQUILITY = '26105';
const rootServerOf = (state: GameState, card: CardInstance): string | undefined => {
  const at = findInstalledCorpCard(state, card.instanceId);
  return at?.location === 'root' ? at.server.id : undefined;
};

const tranquilityFlow = prompts({
  pick: choice(({ state, card }, a) => {
    if (a.optionId === 'draw') return void drawForEffect(state, 'corp', 1, 'Tranquility Home Grid');
    gainCredits(state, 'corp', 2, card);
    addLog(state, 'corp', 'Corp gained 2 [credit] (Tranquility Home Grid).');
  }),
});

const tranquilityHomeGrid: CardScript = {
  installOnly: 'remote',
  firstEachTurn: { installed: (state, e) => (e.card.cardCode === TRANQUILITY ? false : (rootServerOf(state, e.card) ?? false)) },
  triggers: {
    installed: (ctx, e) => {
      const server = ownServer(ctx);
      if (!server?.root.includes(e.card) || e.card.instanceId === ctx.card.instanceId) return;
      if (!firstThisTurn(ctx.state, ctx.card, server.id)) return;
      tranquilityFlow.choice(
        ctx,
        'pick',
        choiceQuestion('corp', 'Tranquility Home Grid: gain 2 [credit] or draw 1 card.', [
          { id: 'credits', label: 'Gain 2 [credit]' },
          { id: 'draw', label: 'Draw 1 card' },
        ]),
      );
    },
  },
  ...tranquilityFlow.script,
};

// La Costa Grid (Region - Seedy): Remote server only. When your turn begins, place 1 advancement
// counter on a card in the root of this server. Limit 1 region per server.
const laCostaFlow = prompts({
  place: cards((ctx, a) => {
    const card = ownServer(ctx)?.root.find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    card.advancementCounters += 1;
    addLog(ctx.state, 'corp', `La Costa Grid: Corp placed 1 advancement counter on a card in ${ownServer(ctx)!.name}.`);
  }),
});

const laCostaGrid: CardScript = {
  installOnly: 'remote',
  triggers: {
    turn_begins: corpTurnBegins(ctx => {
      const root = ownServer(ctx)?.root ?? [];
      if (root.length > 0) laCostaFlow.cards(ctx, 'place', cardsQuestion('corp', 'La Costa Grid: place 1 advancement counter on a card in the root of this server.', ids(root), 1, 1));
    }),
  },
  ...laCostaFlow.script,
};

// Ganked! (Ambush): While the Runner is accessing this upgrade in R&D, they must reveal it. When
// the Runner accesses this upgrade, you may trash it to choose a rezzed piece of ice protecting
// this server. The Runner encounters that ice.
/** "This server": the one it is installed in, or the central server whose zone holds it. */
function gankedServer(state: GameState, card: CardInstance): string | undefined {
  const installed = serverOf(state, card)?.id;
  if (installed) return installed;
  const { hq, rd } = state.corp;
  return hq.includes(card) ? 'hq' : rd.includes(card) ? 'rd' : 'archives';
}
const gankedIce = (state: GameState, card: CardInstance) => (state.corp.servers[gankedServer(state, card) ?? '']?.ice ?? []).filter(c => c.isRezzed);

const gankedFlow = prompts({
  trash: choice((ctx, a) => {
    const { state, card } = ctx;
    const targets = gankedIce(state, card);
    if (a.optionId !== 'yes' || targets.length === 0 || !state.activeRun) return;
    const server = gankedServer(state, card) ?? '';
    if (serverOf(state, card)) trashInstalledCard(state, card);
    else {
      const found = locateCorpCard(state, card.instanceId);
      if (!found || found.inArchives) return;
      removeCard(found.zone, card);
      state.corp.archives.faceUp.push(card);
      noteArchived(state);
    }
    addLog(state, 'corp', 'Corp trashed Ganked!.');
    gankedFlow.cards(ctx, 'ice', cardsQuestion('corp', 'Ganked!: choose a rezzed piece of ice protecting this server. The Runner encounters it.', ids(targets), 1, 1), { server });
  }),
  ice: cards<{ server: string }>(({ state }, a, d) => {
    const ice = (state.corp.servers[d.server]?.ice ?? []).find(c => c.instanceId === a.ids[0] && c.isRezzed);
    if (!ice || !state.activeRun) return;
    addLog(state, 'corp', `Ganked!: the Runner encounters ${title(ice)}.`);
    encounterOtherIce(state, ice);
  }),
});

const ganked: CardScript = {
  revealedOnRdAccess: true,
  onAccessed: ctx => {
    if (!ctx.state.activeRun || gankedIce(ctx.state, ctx.card).length === 0) return;
    gankedFlow.choice(ctx, 'trash', choiceQuestion('corp', 'Ganked!: trash it to make the Runner encounter a rezzed piece of ice protecting this server?', yesNo('Trash Ganked!')));
  },
  ...gankedFlow.script,
};

// Cayambe Grid (Region): When your turn begins, place 1 advancement counter on a piece of ice
// protecting this server. Whenever the Runner approaches this server, end the run unless they pay
// 2[credit] for each advanced piece of ice protecting this server. Limit 1 region per server.
const cayambeCost = (ctx: EffectContext) => 2 * (ownServer(ctx)?.ice.filter(c => c.advancementCounters > 0).length ?? 0);

const cayambeFlow = prompts({
  place: cards((ctx, a) => {
    const ice = ownServer(ctx)?.ice.find(c => c.instanceId === a.ids[0]);
    if (!ice) return;
    ice.advancementCounters += 1;
    addLog(ctx.state, 'corp', `Cayambe Grid: Corp placed 1 advancement counter on ${ice.isRezzed ? title(ice) : 'a piece of ice'}.`);
  }),
  pay: choice<{ cost: number }>((ctx, a, d) => answerUnlessPays(ctx.state, d.cost, a.optionId, () => endTheRun(ctx.state), 'Cayambe Grid')),
});

const cayambeGrid: CardScript = {
  liveValue: (state, card) => `${2 * (serverOf(state, card)?.ice.filter(c => c.advancementCounters > 0).length ?? 0)} [credit] toll`,
  triggers: {
    turn_begins: corpTurnBegins(ctx => {
      const ice = ownServer(ctx)?.ice ?? [];
      if (ice.length > 0) cayambeFlow.cards(ctx, 'place', cardsQuestion('corp', 'Cayambe Grid: place 1 advancement counter on a piece of ice protecting this server.', ids(ice), 1, 1));
    }),
    approach_server: (ctx, e) => {
      const run = ctx.state.activeRun;
      if (!run || run.accessOnly || ownServer(ctx)?.id !== e.server) return;
      const cost = cayambeCost(ctx);
      if (cost === 0) return;
      if (!cayambeFlow.askIf(ctx, 'pay', unlessPaysQuestion(ctx, cost, 'end the run'), { cost })) endTheRun(ctx.state);
    },
  },
  ...cayambeFlow.script,
};

export const uprisingCorpUpgradesScripts: Record<string, CardScript> = {
  '26105': tranquilityHomeGrid,
  '26112': laCostaGrid,
  '26119': ganked,
  '26127': cayambeGrid,
};
