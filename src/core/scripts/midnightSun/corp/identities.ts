import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { cardDef } from '../../../cards';
import { firstThisTurn } from '../../../engine/triggers';
import { onceKey, useOncePerTurn } from '../../../engine/cardEffects';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { setAside, fromSetAside } from '../../../engine/helpers';
import { CardScript } from '../../types';
import { takeFromRD } from '../../effects';
import { cards, cardsQuestion, choice, InstallData, prompts } from '../../steps';
import { ids, installAmongQuestion, installAndRez, installAndRezOptions, placeAdvancement, placeAdvancementQuestion, type } from '../../liberation/corp/helpers';

// Pravdivost Consulting: Political Solutions (Division): The first time each turn the Runner makes
// a successful run, you may place 1 advancement counter on an installed card you can advance.
const pravdivostFlow = prompts({
  place: cards(({ state }, a) => {
    if (a.ids[0]) placeAdvancement(state, a.ids[0], 1, 'Pravdivost Consulting');
  }),
});

const pravdivostConsultingPoliticalSolutions: CardScript = {
  firstEachTurn: { successful_run: () => true },
  triggers: {
    successful_run: ctx => {
      if (!firstThisTurn(ctx.state, ctx.card)) return;
      const q = placeAdvancementQuestion(ctx, 1);
      if (q) pravdivostFlow.cards(ctx, 'place', { ...q, min: 0, message: 'Pravdivost Consulting: you may place 1 advancement counter on an installed card you can advance.' });
    },
  },
  ...pravdivostFlow.script,
};

// Ob Superheavy Logistics: Extract. Export. Excel. (Corp): Once per turn → When you trash a rezzed
// card, except during installation, you may search R&D for 1 card with a printed rez cost exactly
// 1[credit] less than the trashed card's printed rez cost. Install and rez the card you found,
// ignoring credit costs.
/** A card Ob can find: printed rez cost exactly 1 less than the trashed card's (operations and agendas have none). */
const printedRezCost = (card: CardInstance) => (type(card) === 'operation' || type(card) === 'agenda' ? null : cardDef(card).cost ?? null);
const obFinds = (state: GameState, cost: number) => state.corp.rd.filter(c => printedRezCost(c) === cost);

const obFlow = prompts({
  search: cards<{ cost: number }>((ctx, a, data) => {
    const { state } = ctx;
    const card = a.ids.length && obFinds(state, data.cost).some(c => c.instanceId === a.ids[0]) ? takeFromRD(state, a.ids[0]) : undefined;
    if (!card) return shuffleRD(state);
    // The found card is set aside (rules 8.7.2), then installed as though from R&D; if it can't go anywhere it goes back
    setAside(state, card, 'rd');
    const asked = obFlow.askIf(ctx, 'server', installAmongQuestion(state, card.instanceId, installAndRezOptions(state, card, 0, true)), { cardId: card.instanceId, install: true });
    if (!asked) obReturn(state, card.instanceId);
  }),
  server: choice<InstallData>(({ state }, a, data) => {
    installAndRez(state, data.cardId, a.optionId, 0, true);
    obReturn(state, data.cardId);
  }),
});

function obReturn(state: GameState, id: string): void {
  const card = state.setAside?.find(c => c.instanceId === id);
  if (!card) return;
  fromSetAside(state, card);
  state.corp.rd.push(card);
  shuffleRD(state);
}

const obSuperheavyLogisticsExtractExportExcel: CardScript = {
  oncePerTurnSlots: 1,
  triggers: {
    corp_card_trashed: (ctx, e) => {
      if (e.byRunner || !e.wasRezzed) return;
      const printed = printedRezCost(e.card);
      if (printed === null || printed < 1) return;
      if (!useOncePerTurn(ctx.state, onceKey(ctx.card))) return;
      obFlow.cards(
        ctx,
        'search',
        cardsQuestion('corp', `Ob Superheavy Logistics: you may search R&D for 1 card with a printed rez cost of ${printed - 1} [credit] to install and rez, ignoring credit costs.`, ids(obFinds(ctx.state, printed - 1)), 0, 1),
        { cost: printed - 1 },
      );
    },
  },
  ...obFlow.script,
};

export const midnightSunCorpIdentitiesScripts: Record<string, CardScript> = {
  '33048': pravdivostConsultingPoliticalSolutions,
  '33057': obSuperheavyLogisticsExtractExportExcel,
};
