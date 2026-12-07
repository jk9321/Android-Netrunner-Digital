import { addLog } from '../../../engine/log';
import { dealDamage, PREVENT_DAMAGE_STEP, PreventDamageData } from '../../../engine/damage';
import { addCounters, availableCredits, counters, drawForEffect, spendCredits } from '../../../engine/cardEffects';
import { removeCard } from '../../../engine/helpers';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installCorpChoice } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, InstallData, prompts } from '../../steps';
import { ids, installable, placeAdvancement, serverOf, type, yesNo } from '../../liberation/corp/helpers';
import { corpTurnBegins } from '../../downfall/corp/assets';

// Bass CH1R180G4 (Bioroid): [click], [trash]: Gain [click][click].
const bassCH1R180G4: CardScript = {
  abilities: [
    {
      label: 'Gain [click][click]',
      clicks: 1,
      trashSelf: true,
      resolve: ({ state }) => {
        state.corp.clicks += 2;
        addLog(state, 'corp', 'Corp gained [click][click] (Bass CH1R180G4).');
      },
    },
  ],
};

// Cerebral Overwriter (Ambush): You can advance this asset. When the Runner accesses this asset
// while it is installed, you may pay 3[credit] to do X core damage. X is equal to the number of
// hosted advancement counters.
const overwriterFlow = prompts({
  pay: choice<{ x: number }>(({ state }, a, data) => {
    if (a.optionId !== 'yes' || availableCredits(state, 'corp') < 3) return;
    spendCredits(state, 'corp', 3);
    addLog(state, 'corp', `Corp paid 3 [credit] to do ${data.x} core damage (Cerebral Overwriter).`);
    dealDamage(state, 'core', data.x);
  }),
});
const cerebralOverwriter: CardScript = {
  onAccessed: ctx => {
    const x = ctx.card.advancementCounters;
    if (!serverOf(ctx.state, ctx.card) || x === 0 || availableCredits(ctx.state, 'corp') < 3) return;
    overwriterFlow.choice(ctx, 'pay', choiceQuestion('corp', `Cerebral Overwriter: pay 3 [credit] to do ${x} core damage?`, yesNo(`Pay 3 [credit]: ${x} core damage`)), { x });
  },
  ...overwriterFlow.script,
};

// Vaporframe Fabricator (Industrial): Once per turn → [click]: Install 1 card from HQ, ignoring all
// costs. When the Runner trashes this asset, you may install 1 card from HQ, ignoring all costs.
// You cannot install that card in the root of this server.
type VaporData = { notRootOf: string };
const vaporOptions = (ctx: EffectContext, notRootOf: string) => installable(ctx.state, ctx.state.corp.hq, { ignoreCosts: true, notRootOf });
const vaporFlow = prompts({
  take: choice<VaporData>((ctx, a, data) => {
    if (a.optionId === 'yes') askVapor(ctx, data.notRootOf);
  }),
  pick: cards<VaporData>((ctx, a, data) => {
    if (a.ids[0]) vaporFlow.corpInstall(ctx, a.ids[0], 'server', { ignoreCosts: true, notRootOf: data.notRootOf }, { notRootOf: data.notRootOf });
  }),
  server: choice<InstallData & VaporData>((ctx, a, data, source) => void installCorpChoice(ctx.state, source, a.raw, { ignoreCosts: true, notRootOf: data.notRootOf })),
});
function askVapor(ctx: EffectContext, notRootOf: string): void {
  const options = vaporOptions(ctx, notRootOf);
  if (options.length > 0) vaporFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Vaporframe Fabricator: install 1 card from HQ, ignoring all costs (not in the root of its server).', ids(options), 1, 1), { notRootOf });
}
const vaporframeFabricator: CardScript = {
  abilities: [
    {
      label: 'Install 1 card from HQ, ignoring all costs',
      clicks: 1,
      oncePerTurn: true,
      canUse: ctx => (vaporOptions(ctx, serverOf(ctx.state, ctx.card)?.id ?? '').length > 0 ? null : 'No card in HQ can be installed'),
      resolve: ctx => askVapor(ctx, serverOf(ctx.state, ctx.card)?.id ?? ''),
    },
  ],
  triggers: {
    // A rezzed asset's "when the Runner trashes this" (rules 9.1.8g)
    runner_trashed_corp_card: (ctx, e) => {
      if (e.card.instanceId !== ctx.card.instanceId || !e.wasRezzed) return;
      const notRootOf = e.serverId ?? '';
      if (vaporOptions(ctx, notRootOf).length > 0)
        vaporFlow.choice(ctx, 'take', choiceQuestion('corp', 'Vaporframe Fabricator was trashed: install 1 card from HQ, ignoring all costs?', yesNo('Install 1 card from HQ')), { notRootOf });
    },
  },
  ...vaporFlow.script,
};

// Prāna Condenser: [interrupt] → Whenever you would do 1 or more net damage, you may prevent 1 net
// damage. If you do, place 1 power counter on this asset and gain 3[credit]. [click][click],
// [trash]: Do 1 net damage for each hosted power counter.
const pranaFlow = prompts({
  [PREVENT_DAMAGE_STEP]: choice<PreventDamageData>(({ state, card }, a, d) => {
    const n = Math.min(Number(a.optionId), 1, d.amount);
    if (n > 0) {
      addCounters(card, 'power', 1);
      gainCredits(state, 'corp', 3);
      addLog(state, 'corp', 'Corp prevented 1 net damage, placed 1 power counter on Prāna Condenser and gained 3 [credit].');
    }
    dealDamage(state, d.damageType, d.amount - n, d.byCorp, { preventionAsked: true, then: d.then || undefined, source: d.sourceId && d.sourceCode ? { instanceId: d.sourceId, cardCode: d.sourceCode } : null });
  }),
});
const pranaCondenser: CardScript = {
  liveValue: (_state, card) => `${counters(card, 'power')} power counter(s)`,
  canPreventDamage: (_state, _self, damageType, amount) => (damageType === 'net' && amount > 0 ? 1 : 0),
  abilities: [
    {
      label: 'Do 1 net damage for each hosted power counter',
      clicks: 2,
      trashSelf: true,
      resolve: ({ state, card }) => {
        const n = counters(card, 'power');
        if (n > 0) dealDamage(state, 'net', n, true, { preventionAsked: true });
      },
    },
  ],
  ...pranaFlow.script,
};

// Wall to Wall (Advertisement): When your turn begins, if you have any other rezzed assets, resolve
// 1 of the following; otherwise, resolve up to 3 in any order:Draw 1 card.Gain 1[credit].Place 1
// advancement counter on an installed piece of ice.Add this asset to HQ.
const WALL = [
  { id: 'draw', label: 'Draw 1 card' },
  { id: 'credit', label: 'Gain 1 [credit]' },
  { id: 'ice', label: 'Place 1 advancement counter on an installed piece of ice' },
  { id: 'hq', label: 'Add Wall to Wall to HQ' },
];
type WallData = { done: string[]; max: number };
const installedIceIds = (ctx: EffectContext) => Object.values(ctx.state.corp.servers).flatMap(s => s.ice).map(c => c.instanceId);
const wallFlow = prompts({
  pick: choice<WallData>((ctx, a, data) => {
    if (a.optionId === 'stop') return;
    const done = [...data.done, a.optionId];
    const { state, card } = ctx;
    if (a.optionId === 'draw') drawForEffect(state, 'corp', 1, 'Wall to Wall');
    else if (a.optionId === 'credit') {
      gainCredits(state, 'corp', 1);
      addLog(state, 'corp', 'Corp gained 1 [credit] (Wall to Wall).');
    } else if (a.optionId === 'ice') {
      return wallFlow.cards(ctx, 'ice', cardsQuestion('corp', 'Wall to Wall: place 1 advancement counter on an installed piece of ice.', installedIceIds(ctx), 1, 1), { done, max: data.max });
    } else if (a.optionId === 'hq') {
      const server = serverOf(state, card);
      if (server && removeCard(server.root, card)) {
        card.isRezzed = false;
        state.corp.hq.push(card);
        addLog(state, 'corp', 'Corp added Wall to Wall to HQ.');
      }
    }
    wallNext(ctx, done, data.max);
  }),
  ice: cards<WallData>((ctx, a, data) => {
    if (a.ids[0]) placeAdvancement(ctx.state, a.ids[0], 1, 'Wall to Wall');
    wallNext(ctx, data.done, data.max);
  }),
});
function wallNext(ctx: EffectContext, done: string[], max: number): void {
  if (done.length >= max || done.includes('hq')) return;
  const options = WALL.filter(o => !done.includes(o.id) && (o.id !== 'ice' || installedIceIds(ctx).length > 0));
  if (options.length === 0) return;
  wallFlow.choice(ctx, 'pick', choiceQuestion('corp', `Wall to Wall: resolve ${max === 1 ? '1' : `up to ${max - done.length} more`} of these.`, [...options, ...(done.length > 0 || max > 1 ? [{ id: 'stop', label: 'Stop' }] : [])]), { done, max });
}
const wallToWall: CardScript = {
  triggers: {
    turn_begins: corpTurnBegins(ctx => {
      const others = Object.values(ctx.state.corp.servers).some(s => s.root.some(c => c !== ctx.card && c.isRezzed && type(c) === 'asset'));
      wallNext(ctx, [], others ? 1 : 3);
    }),
  },
  ...wallFlow.script,
};

export const uprisingCorpAssetsScripts: Record<string, CardScript> = {
  '26098': bassCH1R180G4,
  '26099': cerebralOverwriter,
  '26100': vaporframeFabricator,
  '26107': pranaCondenser,
  '26122': wallToWall,
};
