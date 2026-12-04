import { shuffleInPlace } from '../../../rng';
import { addLog } from '../../../engine/log';
import { removeCard } from '../../../engine/helpers';
import { trashInstalledRunnerCard } from '../../../engine/damage';
import { firstThisTurn } from '../../../engine/triggers';
import { bumpTurnFlag, counters, currentMark, drawForEffect, identifyMark, turnFlag } from '../../../engine/cardEffects';
import { EncounterFlag, setEncounterFlag } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts } from '../../steps';
import { hasKeyword, ids, isInstalled, isSelf, place, spendLoad, title } from '../../liberation/runner/helpers';

/** "When your turn begins" for an installed Runner card. */
const runnerTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'runner' && isInstalled(ctx.state, ctx.card)) fn(ctx);
};

// Tsakhia "Bankhar" Gantulga (Connection): When your turn begins, you may choose a server. During
// the first encounter each turn with a piece of ice protecting the chosen server, whenever the Corp
// would resolve a subroutine, instead they resolve "[subroutine] Do 1 net damage.".
// The chosen server is a turn flag; the first encounter with its ice sets an encounter switch that the engine's
// subroutine resolution reads (rules 9.8.9).
const tsakhiaKey = (id: string) => `tsakhia:${id}:`;
const tsakhiaUsedKey = (id: string) => `tsakhia-used:${id}`;
const tsakhiaServer = (ctx: EffectContext) => {
  const prefix = tsakhiaKey(ctx.card.instanceId);
  const key = Object.keys(ctx.state.turnFlags).find(k => k.startsWith(prefix));
  return key ? key.slice(prefix.length) : null;
};

const tsakhiaFlow = prompts({
  server: choice(({ state, card }, a) => {
    if (a.optionId === 'no' || !state.corp.servers[a.optionId]) return;
    state.turnFlags[tsakhiaKey(card.instanceId) + a.optionId] = 1;
    addLog(state, 'runner', `Runner chose ${state.corp.servers[a.optionId].name} (Tsakhia "Bankhar" Gantulga).`);
  }),
});

const tsakhiaBankharGantulga: CardScript = {
  triggers: {
    turn_begins: runnerTurnBegins(ctx =>
      tsakhiaFlow.choice(
        ctx,
        'server',
        choiceQuestion('runner', 'Tsakhia "Bankhar" Gantulga: choose a server?', [
          ...Object.values(ctx.state.corp.servers).map(s => ({ id: s.id, label: s.name })),
          { id: 'no', label: "Don't choose" },
        ]),
      ),
    ),
    encounter_ice: (ctx, e) => {
      const { state, card } = ctx;
      const server = tsakhiaServer(ctx);
      const encounter = state.activeRun?.encounter;
      if (!server || !encounter || !isInstalled(state, card) || turnFlag(state, tsakhiaUsedKey(card.instanceId)) > 0) return;
      if (!state.corp.servers[server]?.ice.some(c => c.instanceId === e.ice.instanceId)) return;
      bumpTurnFlag(state, tsakhiaUsedKey(card.instanceId));
      setEncounterFlag(encounter, EncounterFlag.subroutinesAsNetDamage);
      addLog(state, 'runner', `Tsakhia "Bankhar" Gantulga: ${title(e.ice)}'s subroutines resolve as "Do 1 net damage." this encounter.`);
    },
  },
  liveValue: (state, self) => {
    const server = tsakhiaServer({ state, card: self, side: 'runner' });
    return server ? `Chosen: ${state.corp.servers[server]?.name ?? server}` : 'No server chosen';
  },
  ...tsakhiaFlow.script,
};

// Asmund Pudlat (Connection - Seedy): When you install this resource, search your stack for up to 2
// virus or weapon cards with different names. Host those cards faceup on this resource. (They are
// not installed.) When your turn begins, you may add 1 hosted card to your grip. If there are no
// more hosted cards, trash this resource.
const asmundFlow = prompts({
  search: cards(({ state, card }, a) => {
    const picked = state.runner.stack.filter(c => a.ids.includes(c.instanceId));
    // Different names: a second copy of the same card is left in the stack
    const distinct = picked.filter((c, i) => picked.findIndex(o => title(o) === title(c)) === i);
    for (const c of distinct) removeCard(state.runner.stack, c);
    card.hostedCards = [...(card.hostedCards ?? []), ...distinct];
    shuffleInPlace(state.rng, state.runner.stack);
    addLog(state, 'runner', `Runner hosted ${distinct.map(title).join(' and ') || 'nothing'} on Asmund Pudlat and shuffled their stack.`);
  }),
  take: cards(({ state, card }, a) => {
    const hosted = card.hostedCards?.find(c => c.instanceId === a.ids[0]);
    if (hosted) {
      card.hostedCards = card.hostedCards!.filter(c => c !== hosted);
      state.runner.grip.push(hosted);
      addLog(state, 'runner', `Runner added ${title(hosted)} from Asmund Pudlat to their grip.`, hosted.cardCode);
    }
    asmundEmptyCheck(state, card);
  }),
});

const asmundEmptyCheck = (state: EffectContext['state'], card: EffectContext['card']) => {
  if ((card.hostedCards?.length ?? 0) > 0 || !isInstalled(state, card)) return;
  trashInstalledRunnerCard(state, card);
  addLog(state, 'runner', 'Asmund Pudlat has no more hosted cards and was trashed.');
};

const asmundPudlat: CardScript = {
  triggers: {
    installed: (ctx, e) => {
      if (!isSelf(ctx, e.card)) return;
      const options = ctx.state.runner.stack.filter(c => hasKeyword(c, 'virus') || hasKeyword(c, 'weapon'));
      if (options.length === 0) {
        shuffleInPlace(ctx.state.rng, ctx.state.runner.stack);
        return void addLog(ctx.state, 'runner', 'Asmund Pudlat: no virus or weapon card in the stack.');
      }
      asmundFlow.cards(ctx, 'search', cardsQuestion('runner', 'Asmund Pudlat: search your stack for up to 2 virus or weapon cards with different names.', ids(options), 0, 2));
    },
    turn_begins: runnerTurnBegins(ctx => {
      const hosted = ctx.card.hostedCards ?? [];
      // "If there are no more hosted cards" is checked even if none was taken (an empty Asmund is trashed)
      if (hosted.length === 0) return asmundEmptyCheck(ctx.state, ctx.card);
      asmundFlow.cards(ctx, 'take', cardsQuestion('runner', 'Asmund Pudlat: you may add 1 hosted card to your grip.', ids(hosted), 0, 1));
    }),
  },
  liveValue: (_state, self) => `${self.hostedCards?.length ?? 0} hosted card(s)`,
  ...asmundFlow.script,
};

// Info Bounty (Job): When your turn begins, identify your mark. (If you donʼt have a mark, a random
// central server becomes your mark for this turn.) The first time each turn a run on your mark
// ends, gain 2[credit] if you breached that server during that run.
const infoBounty: CardScript = {
  firstEachTurn: { run_ends: (state, e) => e.server === currentMark(state) },
  triggers: {
    turn_begins: runnerTurnBegins(({ state }) => void identifyMark(state, 'Info Bounty')),
    run_ends: ({ state, card }, e) => {
      if (e.server !== currentMark(state) || !firstThisTurn(state, card) || !e.breachedServer) return;
      gainCredits(state, 'runner', 2);
      addLog(state, 'runner', 'Runner gained 2 [credit] (Info Bounty).');
    },
  },
  liveValue: state => `Mark: ${currentMark(state) ?? 'none'}`,
};

// Dr. Nuka Vrolyck (Connection): When you install this resource, load 2 power counters onto it.
// When it is empty, trash it. [click], hosted power counter: Draw 3 cards.
const drNukaVrolyck: CardScript = {
  triggers: {
    installed: (ctx, e) => void (isSelf(ctx, e.card) && place(ctx.card, 'power', 2)),
  },
  abilities: [
    {
      label: '[click], hosted power counter: Draw 3 cards.',
      clicks: 1,
      canUse: ctx => (counters(ctx.card, 'power') > 0 ? null : 'No hosted power counter'),
      resolve: ctx => {
        spendLoad(ctx.state, ctx.card);
        drawForEffect(ctx.state, 'runner', 3, 'Dr. Nuka Vrolyck');
      },
    },
  ],
  liveValue: (_state, self) => `${counters(self, 'power')} power counters`,
};

export const parhelionRunnerResourcesScripts: Record<string, CardScript> = {
  '33074': tsakhiaBankharGantulga,
  '33082': asmundPudlat,
  '33083': infoBounty,
  '33092': drNukaVrolyck,
};
