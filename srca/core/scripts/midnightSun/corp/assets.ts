import { CardInstance } from '../../../types/card';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { dealDamage, giveTags } from '../../../engine/damage';
import { isBioroid } from '../../../engine/ice';
import { corpTrashFromHQ, installedIce, noteRevealed, trashInstalledCard } from '../../../engine/cardEffects';
import { removeCard } from '../../../engine/helpers';
import { shuffleRD } from '../../../engine/rdKnowledge';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, prompts } from '../../steps';
import { ids, installedCorpCards, isSelf, placeAdvancement, placeAdvancementQuestion, title, type } from '../../liberation/corp/helpers';

const isInstalled = (state: GameState, card: CardInstance) => Object.values(state.corp.servers).some(s => s.root.includes(card));

/** "When your turn begins" on an installed asset. */
const corpTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'corp' && isInstalled(ctx.state, ctx.card)) fn(ctx);
};

// Refuge Campaign (Advertisement): When your turn begins, gain 2[credit].
const refugeCampaign: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(({ state, card }) => {
      gainCredits(state, 'corp', 2);
      addLog(state, 'corp', `Corp gained 2 [credit] (${title(card)}).`);
    }),
  },
};

// Trieste Model Bioroids (Bioroid): When you rez this asset, choose 1 rezzed piece of bioroid ice.
// Runner card abilities cannot break subroutines on the chosen ice.
const rezzedBioroidIce = (state: GameState) => installedIce(state).filter(c => c.isRezzed && isBioroid(c));

const triesteFlow = prompts({
  ice: cards(({ state, card }, a) => {
    const ice = rezzedBioroidIce(state).find(c => c.instanceId === a.ids[0]);
    if (!ice) return;
    card.chosenCardId = ice.instanceId;
    addLog(state, 'corp', `Trieste Model Bioroids: Runner card abilities cannot break subroutines on ${title(ice)}.`);
  }),
});

const triesteModelBioroids: CardScript = {
  liveValue: (state, card) => {
    const ice = card.chosenCardId ? installedIce(state).find(c => c.instanceId === card.chosenCardId) : undefined;
    return ice ? `Protects ${title(ice)}` : null;
  },
  triggers: {
    rezzed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      delete ctx.card.chosenCardId;
      const bioroids = rezzedBioroidIce(ctx.state);
      if (bioroids.length > 0) triesteFlow.cards(ctx, 'ice', cardsQuestion('corp', 'Trieste Model Bioroids: choose 1 rezzed piece of bioroid ice. Runner card abilities cannot break its subroutines.', ids(bioroids), 1, 1));
    },
  },
  modifiers: {
    unbreakableByRunnerCards: (_state, self, ice) => self.chosenCardId === ice.instanceId,
  },
  ...triesteFlow.script,
};

// Bladderwort (Hostile): When your turn begins, gain 1[credit]. Then, if you have 4[credit] or
// less, do 1 net damage.
const bladderwort: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(({ state }) => {
      gainCredits(state, 'corp', 1);
      addLog(state, 'corp', 'Corp gained 1 [credit] (Bladderwort).');
      if (state.corp.credits <= 4) dealDamage(state, 'net', 1);
    }),
  },
};

// Moon Pool (Facility): Remove this asset from the game: Trash up to 2 cards from HQ. Reveal up to
// 2 facedown cards in Archives and shuffle them into R&D. For each agenda revealed this way, you
// may place 1 advancement counter on an installed card.
const moonPoolFlow = prompts({
  hq: cards((ctx, a) => {
    if (a.ids.length > 0) {
      corpTrashFromHQ(ctx.state, a.ids);
      addLog(ctx.state, 'corp', `Corp trashed ${a.ids.length} card(s) from HQ (Moon Pool).`);
    }
    askMoonPoolReveal(ctx);
  }),
  reveal: cards((ctx, a) => {
    const { state } = ctx;
    const chosen = state.corp.archives.faceDown.filter(c => a.ids.includes(c.instanceId));
    if (chosen.length === 0) return;
    for (const c of chosen) {
      removeCard(state.corp.archives.faceDown, c);
      state.corp.rd.push(c);
    }
    shuffleRD(state);
    addLog(state, 'corp', `Moon Pool: Corp revealed ${chosen.map(title).join(', ')} and shuffled them into R&D.`);
    noteRevealed(state, 'corp', chosen);
    const agendas = chosen.filter(c => type(c) === 'agenda').length;
    if (agendas > 0) moonPoolFlow.askIf(ctx, 'place', placeAdvancementQuestionOptional(ctx, 1, agendas), { left: agendas, total: agendas });
  }),
  place: cards<{ left: number; total: number }>((ctx, a, data) => {
    // Skipping one placement ends them: with identical "you may" placements, skipping now equals skipping the last
    if (!a.ids[0]) return;
    placeAdvancement(ctx.state, a.ids[0], 1, 'Moon Pool');
    const next = data.total - data.left + 2;
    if (data.left > 1) moonPoolFlow.askIf(ctx, 'place', placeAdvancementQuestionOptional(ctx, next, data.total), { left: data.left - 1, total: data.total });
  }),
});

function askMoonPoolReveal(ctx: EffectContext): void {
  const facedown = ctx.state.corp.archives.faceDown;
  if (facedown.length > 0) moonPoolFlow.cards(ctx, 'reveal', cardsQuestion('corp', 'Moon Pool: reveal up to 2 facedown cards in Archives and shuffle them into R&D.', ids(facedown), 0, 2));
}

/** "You may place 1 advancement counter on an installed card" (any installed card, rules 1.6.3), one prompt per agenda revealed. */
function placeAdvancementQuestionOptional(ctx: EffectContext, nth: number, total: number) {
  const q = placeAdvancementQuestion(ctx, 1, false);
  if (!q) return null;
  // With 2 agendas the two prompts would read alike; number them so a second Confirm with nothing picked doesn't look like a repeat
  const count = total > 1 ? ` (${nth} of ${total}; the same card again is allowed)` : '';
  return { ...q, min: 0, message: `Moon Pool: you may place 1 advancement counter on an installed card${count}.` };
}

const moonPool: CardScript = {
  abilities: [
    {
      label: 'Remove this asset from the game: trash up to 2 cards from HQ, then shuffle up to 2 facedown cards from Archives into R&D.',
      removeSelfFromGame: true,
      resolve: ctx => {
        const hq = ctx.state.corp.hq;
        if (hq.length > 0) moonPoolFlow.cards(ctx, 'hq', cardsQuestion('corp', 'Moon Pool: trash up to 2 cards from HQ.', ids(hq), 0, 2));
        else askMoonPoolReveal(ctx);
      },
    },
  ],
  ...moonPoolFlow.script,
};

// Chekist Scion (Ambush): You can advance this asset. When the Runner accesses this asset while it
// is installed, give them 1 tag plus 1 tag for each hosted advancement counter.
const chekistScion: CardScript = {
  liveValue: (_state, card) => `Gives ${1 + card.advancementCounters} tag(s) when accessed`,
  onAccessed: ({ state, card }, where) => {
    if (where !== 'installed') return;
    giveTags(state, 1 + card.advancementCounters);
  },
};

// Drago Ivanov (Executive): You can advance this asset. 2 hosted advancement counters: Give the
// Runner 1 tag. Use this ability only during your turn.
const dragoIvanov: CardScript = {
  abilities: [
    {
      label: '2 hosted advancement counters: give the Runner 1 tag. Use this ability only during your turn.',
      canUse: ({ state, card }) => {
        if (state.activePlayer !== 'corp') return 'Use this ability only during your turn';
        return card.advancementCounters >= 2 ? null : 'Needs 2 hosted advancement counters';
      },
      resolve: ({ state, card }) => {
        card.advancementCounters -= 2;
        addLog(state, 'corp', 'Corp removed 2 advancement counters from Drago Ivanov.');
        giveTags(state, 1);
      },
    },
  ],
};

// Ubiquitous Vig (Advertisement): You can advance this asset. When your turn begins, gain 1[credit]
// for each hosted advancement counter.
const ubiquitousVig: CardScript = {
  liveValue: (_state, card) => `Gains ${card.advancementCounters}[credit] each turn`,
  triggers: {
    turn_begins: corpTurnBegins(({ state, card }) => {
      const n = card.advancementCounters;
      if (n === 0) return;
      gainCredits(state, 'corp', n);
      addLog(state, 'corp', `Corp gained ${n} [credit] (Ubiquitous Vig).`);
    }),
  },
};

// Svyatogor Excavator (Industrial): When your turn begins, you may trash 1 of your other installed
// cards. If you do, gain 3[credit].
const svyatogorFlow = prompts({
  trash: cards(({ state, card }, a) => {
    const target = installedCorpCards(state).find(c => c.instanceId === a.ids[0] && c.instanceId !== card.instanceId);
    if (!target) return;
    const name = target.isRezzed ? title(target) : 'an installed card';
    trashInstalledCard(state, target);
    gainCredits(state, 'corp', 3);
    addLog(state, 'corp', `Corp trashed ${name} and gained 3 [credit] (Svyatogor Excavator).`);
  }),
});

const svyatogorExcavator: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(ctx => {
      const others = installedCorpCards(ctx.state).filter(c => !isSelf(ctx, c));
      if (others.length > 0) svyatogorFlow.cards(ctx, 'trash', cardsQuestion('corp', 'Svyatogor Excavator: you may trash 1 of your other installed cards to gain 3 [credit].', ids(others), 0, 1));
    }),
  },
  ...svyatogorFlow.script,
};

export const midnightSunCorpAssetsScripts: Record<string, CardScript> = {
  '33033': refugeCampaign,
  '33034': triesteModelBioroids,
  '33041': bladderwort,
  '33042': moonPool,
  '33050': chekistScion,
  '33051': dragoIvanov,
  '33052': ubiquitousVig,
  '33059': svyatogorExcavator,
};
