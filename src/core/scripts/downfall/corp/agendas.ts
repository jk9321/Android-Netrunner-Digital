import { CardInstance } from '../../../types/card';
import { addLog } from '../../../engine/log';
import { jackOutByEffect } from '../../../engine/runEnd';
import { dealDamage, trashInstalledRunnerCard } from '../../../engine/damage';
import { removeCard, turnKey } from '../../../engine/helpers';
import { addCounters, agendaPoints, counters, forfeitAgenda, gainFromCard, upgradeAllowedIn } from '../../../engine/cardEffects';
import { CardScript, EffectContext } from '../../types';
import { cards, cardsQuestion, choice, InstallData, prompts } from '../../steps';
import {
  ids,
  installAmongQuestion,
  installAndRez,
  installAndRezOptions,
  installedCorpCards,
  isSelf,
  placeAdvancement,
  placeAdvancementQuestion,
  swapInstalledWithHQ,
  title,
  type,
  yesNo,
} from '../../liberation/corp/helpers';

const onScore = (fn: (ctx: EffectContext, advanced: number) => void) => (ctx: EffectContext, e: { card: CardInstance; advancementCounters: number }) =>
  isSelf(ctx, e.card) && fn(ctx, e.advancementCounters);

// Architect Deployment Test (Research): When you score this agenda, look at the top 5 cards of R&D.
// You may install and rez 1 of those cards, ignoring all costs.
const architectFlow = prompts({
  pick: cards((ctx, a) => {
    const card = ctx.state.corp.rd.slice(0, 5).find(c => c.instanceId === a.ids[0]);
    if (!card) return;
    architectFlow.askIf(ctx, 'server', installAmongQuestion(ctx.state, card.instanceId, installAndRezOptions(ctx.state, card, 0, true)), { cardId: card.instanceId, install: true });
  }),
  server: choice<InstallData>(({ state }, a, data) => installAndRez(state, data.cardId, a.optionId, 0, true)),
});

const architectDeploymentTest: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      const top = ctx.state.corp.rd.slice(0, 5);
      addLog(ctx.state, 'corp', `Architect Deployment Test: Corp looked at the top ${top.length} cards of R&D.`);
      const installable = top.filter(c => type(c) !== 'operation' && installAndRezOptions(ctx.state, c, 0, true).length > 0);
      if (installable.length > 0)
        architectFlow.cards(ctx, 'pick', cardsQuestion('corp', 'Architect Deployment Test: you may install and rez 1 of these cards, ignoring all costs.', ids(installable), 0, 1));
    }),
  },
  ...architectFlow.script,
};

// Project Yagi-Uda (Research): When you score this agenda, place 1 agenda counter on it for each
// hosted advancement counter past 3. Hosted agenda counter: Swap 1 card from HQ with 1 card in the
// root of or protecting the attacked server. The Runner may jack out. Use this ability only during
// a run.
/** Installed cards of the attacked server, with the HQ cards each could be swapped with (rules 8.8.2: only into a location the card may occupy). */
function yagiSwaps(ctx: EffectContext): { installed: CardInstance; incoming: CardInstance[] }[] {
  const run = ctx.state.activeRun;
  const server = run && !run.accessOnly ? ctx.state.corp.servers[run.server] : undefined;
  if (!server) return [];
  const iceIn = ctx.state.corp.hq.filter(c => type(c) === 'ice');
  const rootIn = (out: CardInstance) =>
    ctx.state.corp.hq.filter(c => {
      const t = type(c);
      if (t === 'upgrade') return upgradeAllowedIn(ctx.state, c, server.id, out);
      if (t !== 'asset' && t !== 'agenda') return false;
      // Rules 8.8.2: a remote's root holds at most 1 agenda or asset, central roots hold neither
      if (!server.isRemote) return false;
      return server.root.every(r => r === out || type(r) === 'upgrade');
    });
  return [...server.ice.map(installed => ({ installed, incoming: iceIn })), ...server.root.map(installed => ({ installed, incoming: rootIn(installed) }))].filter(
    s => s.incoming.length > 0,
  );
}

const yagiFlow = prompts({
  out: cards((ctx, a) => {
    const swap = yagiSwaps(ctx).find(s => s.installed.instanceId === a.ids[0]);
    if (swap) yagiFlow.cards(ctx, 'in', cardsQuestion('corp', `Project Yagi-Uda: swap which card from HQ with it?`, ids(swap.incoming), 1, 1), { outId: swap.installed.instanceId });
  }),
  in: cards<{ outId: string }>((ctx, a, data) => {
    const swap = yagiSwaps(ctx).find(s => s.installed.instanceId === data.outId);
    const incoming = swap?.incoming.find(c => c.instanceId === a.ids[0]);
    if (!swap || !incoming) return;
    swapInstalledWithHQ(ctx.state, swap.installed, incoming);
    addLog(ctx.state, 'corp', 'Project Yagi-Uda: Corp swapped a card from HQ with a card in the attacked server. The Runner may jack out.');
    yagiFlow.choice(ctx, 'jack', { side: 'runner', message: 'Project Yagi-Uda: you may jack out.', options: yesNo('Jack out', 'Continue the run') });
  }),
  jack: choice(({ state }, a) => {
    if (a.optionId === 'yes') jackOutByEffect(state, 'Project Yagi-Uda');
  }),
});

const projectYagiUda: CardScript = {
  liveValue: (_state, card) => `${counters(card, 'agenda')} agenda counter(s)`,
  triggers: {
    agenda_scored: onScore((ctx, advanced) => {
      const n = Math.max(0, advanced - 3);
      if (n === 0) return;
      addCounters(ctx.card, 'agenda', n);
      addLog(ctx.state, 'corp', `Project Yagi-Uda: ${n} agenda counter(s) placed on it.`);
    }),
  },
  abilities: [
    {
      label: 'Hosted agenda counter: swap 1 card from HQ with 1 card in the root of or protecting the attacked server',
      counters: { type: 'agenda', count: 1 },
      canUse: ctx => (!ctx.state.activeRun || ctx.state.activeRun.accessOnly ? 'Use this ability only during a run' : null),
      resolve: ctx => {
        const swaps = yagiSwaps(ctx);
        if (swaps.length > 0)
          yagiFlow.cards(ctx, 'out', cardsQuestion('corp', 'Project Yagi-Uda: swap which card in the attacked server?', swaps.map(s => s.installed.instanceId), 1, 1));
      },
    },
  ],
  ...yagiFlow.script,
};

// Sting! (Ambush): When a player scores or steals this agenda, do X net damage. X is equal to 1
// plus the number of copies of Sting! in the other playerʼs score area.
const STING = '26041';
const stingDamage = (ctx: EffectContext, scoredByCorp: boolean) => {
  const other = scoredByCorp ? ctx.state.runner.scoreArea : ctx.state.corp.scoreArea;
  const x = 1 + other.filter(c => c.cardCode === STING).length;
  addLog(ctx.state, 'corp', `Sting!: ${x} net damage.`);
  dealDamage(ctx.state, 'net', x);
};

const sting: CardScript = {
  liveValue: state => `Scored: ${1 + state.runner.scoreArea.filter(c => c.cardCode === STING).length} net damage; stolen: ${1 + state.corp.scoreArea.filter(c => c.cardCode === STING).length}`,
  triggers: {
    agenda_scored: onScore(ctx => stingDamage(ctx, true)),
    agenda_stolen: (ctx, e) => isSelf(ctx, e.card) && stingDamage(ctx, false),
  },
};

// Remastered Edition (Expansion): When you score this agenda, place 1 agenda counter on it. Hosted
// agenda counter: Place 1 advancement counter on an installed card.
const remasteredFlow = prompts({
  place: cards(({ state }, a) => {
    if (a.ids[0]) placeAdvancement(state, a.ids[0], 1, 'Remastered Edition');
  }),
});

const remasteredEdition: CardScript = {
  triggers: {
    agenda_scored: onScore(ctx => {
      addCounters(ctx.card, 'agenda', 1);
      addLog(ctx.state, 'corp', 'Remastered Edition: 1 agenda counter placed on it.');
    }),
  },
  abilities: [
    {
      label: 'Hosted agenda counter: place 1 advancement counter on an installed card',
      counters: { type: 'agenda', count: 1 },
      canUse: ctx => (installedCorpCards(ctx.state).length > 0 ? null : 'No installed card'),
      // "Place 1 advancement counter on an installed card": any installed card (rules 1.13.4), not only advanceable ones
      resolve: ctx => void remasteredFlow.askIf(ctx, 'place', placeAdvancementQuestion(ctx, 1, false)),
    },
  ],
  ...remasteredFlow.script,
};

// Divested Trust: Whenever the Runner steals another agenda, you may forfeit this agenda to gain
// 5[credit] and add the stolen agenda to HQ.
const divestedFlow = prompts({
  forfeit: choice<{ stolenId: string }>(({ state, card }, a, data) => {
    if (a.optionId !== 'yes' || !state.corp.scoreArea.includes(card)) return;
    forfeitAgenda(state, card);
    gainFromCard(state, 'corp', 5, card);
    const stolen = state.runner.scoreArea.find(c => c.instanceId === data.stolenId);
    if (stolen) {
      removeCard(state.runner.scoreArea, stolen);
      state.runner.score -= agendaPoints(stolen);
      delete stolen.asAgendaPoints;
      stolen.isRezzed = false;
      state.corp.hq.push(stolen);
    }
    addLog(state, 'corp', `Corp forfeited Divested Trust to gain 5 [credit]${stolen ? ` and added ${title(stolen)} to HQ` : ''}.`);
  }),
});

const divestedTrust: CardScript = {
  triggers: {
    agenda_stolen: (ctx, e) => {
      if (isSelf(ctx, e.card) || !ctx.state.corp.scoreArea.includes(ctx.card)) return;
      divestedFlow.choice(ctx, 'forfeit', { side: 'corp', message: `Divested Trust: forfeit it to gain 5 [credit] and add ${title(e.card)} to HQ?`, options: yesNo('Forfeit Divested Trust') }, { stolenId: e.card.instanceId });
    },
  },
  ...divestedFlow.script,
};

// SDS Drone Deployment (Security): As an additional cost to steal this agenda, the Runner must
// trash 1 installed program. When you score this agenda, trash 1 installed program.
const sdsFlow = prompts({
  trash: cards(({ state }, a) => {
    const program = state.runner.rig.programs.find(c => c.instanceId === a.ids[0]);
    if (!program) return;
    trashInstalledRunnerCard(state, program);
    addLog(state, 'corp', `SDS Drone Deployment: Corp trashed ${title(program)}.`);
  }),
});

const sdsDroneDeployment: CardScript = {
  stealCost: (_state, self, agenda) => (agenda.instanceId === self.instanceId ? { programs: 1 } : null),
  triggers: {
    agenda_scored: onScore(ctx => {
      const programs = ctx.state.runner.rig.programs;
      if (programs.length > 0) sdsFlow.cards(ctx, 'trash', cardsQuestion('corp', 'SDS Drone Deployment: trash 1 installed program.', ids(programs), 1, 1));
    }),
  },
  ...sdsFlow.script,
};

// Vulnerability Audit (Research): You cannot score this agenda if it was installed this turn.
const vulnerabilityAudit: CardScript = {
  onCorpInstalled: ({ state, card }) => {
    card.cannotScoreTurn = turnKey(state);
  },
};

export const downfallCorpAgendasScripts: Record<string, CardScript> = {
  '26032': architectDeploymentTest,
  '26040': projectYagiUda,
  '26041': sting,
  '26047': remasteredEdition,
  '26055': divestedTrust,
  '26056': sdsDroneDeployment,
  '26063': vulnerabilityAudit,
};
