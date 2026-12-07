import { shuffleRunnerStack, replaceBreach } from '../../../engine/signals';
import { GameState } from '../../../types/state';
import { addLog } from '../../../engine/log';
import { accessOutsideRun, startRun } from '../../../engine/actions/run';
import { dealDamage } from '../../../engine/damage';
import { runnerSeesRd, shuffleRD } from '../../../engine/rdKnowledge';
import { charge, chargeableCards, drawForEffect, identifyMark } from '../../../engine/cardEffects';
import { RunFlag, setRunFlag } from '../../../engine/flags';
import { CardScript, EffectContext } from '../../types';
import { gainCredits, installableRunnerCards, installRunnerHostChoice, resolveSabotage, sabotageQuestion, SabotageData } from '../../effects';
import { cards, cardsQuestion, choice, choiceQuestion, prompts, RunnerHostData } from '../../steps';
import { allServers, ids, runQuestion, runSource, title, type, yesNo } from '../../liberation/runner/helpers';

/** "Run any server": the run question's answer starts that run, with this event's "if successful" and run-end effects. */
const runAnswer = (ctx: EffectContext, serverId: string) => {
  if (serverId === 'no' || ctx.state.activeRun) return;
  startRun(ctx.state, serverId, { source: runSource(ctx), eventCode: ctx.card.cardCode });
};

/** "Charge 1 of your installed cards" (rules 10.10.2): the Runner chooses among those with a power counter. */
const chargeQuestion = (state: GameState, label: string) => {
  const targets = chargeableCards(state);
  return targets.length > 0 ? cardsQuestion('runner', `${label}: charge 1 of your installed cards.`, ids(targets), 1, 1) : null;
};
const chargeChosen = (state: GameState, chosen: string[], label: string) => {
  const card = chargeableCards(state).find(c => c.instanceId === chosen[0]);
  if (card) charge(state, card, label);
};

// Chastushka (Run - Sabotage): Run HQ. If successful, instead of breaching HQ, sabotage 4. (The
// Corp trashes 4 cards of their choice from HQ and/or the top of R&D.)
const chastushkaFlow = prompts({
  sabotage: cards<SabotageData>(({ state }, a, data) => resolveSabotage(state, Number(data.x ?? 4), a.ids)),
});

const chastushka: CardScript = {
  onPlay: ctx => {
    startRun(ctx.state, 'hq', { source: runSource(ctx), eventCode: ctx.card.cardCode });
    replaceBreach(ctx.state, 'none');
  },
  onRunSuccessful: ctx => void chastushkaFlow.askIf(ctx, 'sabotage', sabotageQuestion(ctx.state, 4), { x: 4 }),
  ...chastushkaFlow.script,
};

// Running Hot: As an additional cost to play this event, suffer 1 core damage. Gain
// [click][click][click].
const runningHot: CardScript = {
  onPlay: ({ state }) => {
    // Paying a cost cannot be modified by optional interrupts such as damage prevention (rules 1.16.1a)
    dealDamage(state, 'core', 1, false, { preventionAsked: true });
    if (state.winner) return;
    state.runner.clicks += 3;
    addLog(state, 'runner', 'Runner gained [click][click][click] (Running Hot).');
  },
};

// Steelskin Scarring: Draw 3 cards. When this event is trashed from your grip or stack, you may
// draw 2 cards.
const steelskinFlow = prompts({
  draw: choice(({ state }, a) => {
    if (a.optionId === 'yes') drawForEffect(state, 'runner', 2, 'Steelskin Scarring');
  }),
});

const steelskinScarring: CardScript = {
  onPlay: ({ state }) => drawForEffect(state, 'runner', 3, 'Steelskin Scarring'),
  onTrashedFromHand: ctx => steelskinFlow.choice(ctx, 'draw', choiceQuestion('runner', 'Steelskin Scarring was trashed: draw 2 cards?', yesNo('Draw 2 cards'))),
  ...steelskinFlow.script,
};

// Carpe Diem (Run): Identify your mark. (If you don’t have a mark, a random central server becomes
// your mark for this turn.) Gain 4[credit]. You may run your mark.
const carpeFlow = prompts({
  run: choice((ctx, a) => runAnswer(ctx, a.optionId)),
});

const carpeDiem: CardScript = {
  onPlay: ctx => {
    const mark = identifyMark(ctx.state, 'Carpe Diem');
    gainCredits(ctx.state, 'runner', 4);
    addLog(ctx.state, 'runner', 'Runner gained 4 [credit] (Carpe Diem).');
    carpeFlow.askIf(ctx, 'run', runQuestion(ctx, 'Carpe Diem (you may run your mark)', [mark], true));
  },
  ...carpeFlow.script,
};

// Pinhole Threading (Run): Run any server. If successful, instead of breaching the attacked server,
// access 1 card in the root of another server. If that card is an agenda, you cannot steal or trash
// it during this access.
/** Cards in the root of servers other than the attacked one. */
const otherRoots = (state: GameState) => {
  const run = state.activeRun;
  return Object.values(state.corp.servers).filter(s => s.id !== run?.server).flatMap(s => s.root);
};

const pinholeFlow = prompts({
  run: choice((ctx, a) => {
    runAnswer(ctx, a.optionId);
    replaceBreach(ctx.state, 'none');
  }),
  access: cards(({ state }, a) => {
    const run = state.activeRun;
    const card = otherRoots(state).find(c => c.instanceId === a.ids[0]);
    if (!run || !card) return;
    // Instead of breaching: this one card is accessed; an agenda can't be stolen or trashed during this access
    if (type(card) === 'agenda') setRunFlag(run, RunFlag.cannotStealOrTrash);
    run.breached = true;
    run.accessQueue.push(card.instanceId);
  }),
});

const pinholeThreading: CardScript = {
  onPlay: ctx => void pinholeFlow.askIf(ctx, 'run', runQuestion(ctx, 'Pinhole Threading', allServers(ctx.state))),
  onRunSuccessful: ctx => {
    const roots = otherRoots(ctx.state);
    if (roots.length > 0) pinholeFlow.cards(ctx, 'access', cardsQuestion('runner', 'Pinhole Threading: access 1 card in the root of another server.', ids(roots), 1, 1));
  },
  ...pinholeFlow.script,
};

// Deep Dive: Play only if you made a successful run on HQ, R&D, and Archives this turn. The Corp
// must set aside the top 8 cards of R&D faceup. Access 1 of those cards. You may spend [click] to
// access another 1 of those cards. Then, the Corp shuffles the set-aside cards into R&D.
const ranAll = (state: GameState) => ['hq', 'rd', 'archives'].every(s => state.runsThisTurn.some(r => r.server === s && r.successful));

// The top 8 cards stay on top of R&D, faceup to both players, while the Runner accesses them; R&D is then shuffled.
const deepDiveFlow = prompts({
  first: cards((ctx, a) => {
    const first = a.ids[0];
    if (!first) return void shuffleRD(ctx.state);
    const rest = ctx.state.corp.rd.slice(0, 8).filter(c => c.instanceId !== first);
    if (ctx.state.runner.clicks > 0 && rest.length > 0)
      deepDiveFlow.cards(ctx, 'second', cardsQuestion('runner', 'Deep Dive: you may spend [click] to access another of the set-aside cards.', ids(rest), 0, 1), { first });
    else deepDiveAccess(ctx, [first]);
  }),
  second: cards<{ first: string }>((ctx, a, data) => {
    const picked = [data.first];
    if (a.ids[0] && ctx.state.runner.clicks > 0) {
      ctx.state.runner.clicks -= 1;
      addLog(ctx.state, 'runner', 'Runner spent [click] to access another card (Deep Dive).');
      picked.push(a.ids[0]);
    }
    deepDiveAccess(ctx, picked);
  }),
});

function deepDiveAccess(ctx: EffectContext, picked: string[]): void {
  const { state } = ctx;
  accessOutsideRun(state, picked);
  // The rest go back now; a card still being accessed is moved by its access (stolen or trashed) or stays in R&D
  shuffleRD(state);
}

const deepDive: CardScript = {
  canPlay: ({ state }) => (ranAll(state) ? null : 'Play only if you made a successful run on HQ, R&D and Archives this turn'),
  onPlay: ctx => {
    const { state } = ctx;
    const top = state.corp.rd.slice(0, 8);
    if (top.length === 0) return;
    for (const c of top) runnerSeesRd(state, c);
    addLog(state, 'corp', `Deep Dive: the Corp set aside ${top.map(title).join(', ')} faceup.`);
    deepDiveFlow.cards(ctx, 'first', cardsQuestion('runner', 'Deep Dive: access 1 of the set-aside cards.', ids(top), 1, 1));
  },
  ...deepDiveFlow.script,
};

// Into the Depths (Run): Run any server. If successful, for each time you passed ice this run,
// resolve 1 of the following that you have not yet resolved this run:Gain 4[credit].Search your
// stack for a program. Install it. (Shuffle your stack after searching it.)Charge 1 of your
// installed cards. (Add 1 power counter to a card that already has one.)
type DepthsData = { left: number; done: string };

const depthsModes = [
  { id: 'credits', label: 'Gain 4 [credit]' },
  { id: 'search', label: 'Search your stack for a program and install it' },
  { id: 'charge', label: 'Charge 1 of your installed cards' },
];

const depthsFlow = prompts({
  run: choice((ctx, a) => runAnswer(ctx, a.optionId)),
  mode: choice<DepthsData>((ctx, a, data) => {
    const { state } = ctx;
    const done = `${data.done},${a.optionId}`;
    const next = { left: Number(data.left) - 1, done };
    if (a.optionId === 'credits') {
      gainCredits(state, 'runner', 4);
      addLog(state, 'runner', 'Runner gained 4 [credit] (Into the Depths).');
    } else if (a.optionId === 'search') {
      const programs = installableRunnerCards(state, state.runner.stack.filter(c => type(c) === 'program'));
      if (programs.length > 0) return depthsFlow.runnerInstall(ctx, 'search', { message: 'Into the Depths: search your stack for a program to install.', candidateIds: ids(programs), min: 0, max: 1 }, next);
      shuffleRunnerStack(state);
    } else if (a.optionId === 'charge') {
      if (depthsFlow.askIf(ctx, 'charge', chargeQuestion(state, 'Into the Depths'), next)) return;
    }
    askDepths(ctx, next);
  }),
  search: cards<DepthsData>((ctx, a, data) => {
    if (a.ids.length > 0) depthsFlow.installRunner(ctx, a.ids[0], 'host', 0, a.trashFirst);
    shuffleRunnerStack(ctx.state);
    askDepths(ctx, data);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => void installRunnerHostChoice(ctx.state, source, a.raw)),
  charge: cards<DepthsData>((ctx, a, data) => {
    chargeChosen(ctx.state, a.ids, 'Into the Depths');
    askDepths(ctx, data);
  }),
});

function askDepths(ctx: EffectContext, data: DepthsData): void {
  const done = data.done.split(',');
  const options = depthsModes.filter(m => !done.includes(m.id));
  if (data.left <= 0 || options.length === 0) return;
  depthsFlow.choice(ctx, 'mode', choiceQuestion('runner', `Into the Depths: resolve 1 of these (${data.left} left).`, options), data);
}

const intoTheDepths: CardScript = {
  onPlay: ctx => void depthsFlow.askIf(ctx, 'run', runQuestion(ctx, 'Into the Depths', allServers(ctx.state))),
  onRunSuccessful: ctx => {
    const passed = ctx.state.activeRun?.icePassed ?? 0;
    askDepths(ctx, { left: Math.min(3, passed), done: '' });
  },
  ...depthsFlow.script,
};

// Rigging Up (Mod): Install 1 program or piece of hardware from your grip, paying 3[credit] less.
// You may charge that card if able. (If it has a power counter on it, add another.)
const riggingFlow = prompts({
  install: cards((ctx, a) => {
    const id = a.ids[0];
    if (!id) return;
    const installed = riggingFlow.installRunner(ctx, id, 'host', 3, a.trashFirst);
    if (installed) askRiggingCharge(ctx, id);
  }),
  host: choice<RunnerHostData>((ctx, a, _d, source) => {
    const cardId = String(source.data?.cardId ?? '');
    if (installRunnerHostChoice(ctx.state, source, a.raw)) askRiggingCharge(ctx, cardId);
  }),
  charge: choice<{ cardId: string }>(({ state }, a, data) => {
    const card = chargeableCards(state).find(c => c.instanceId === data.cardId);
    if (a.optionId === 'yes' && card) charge(state, card, 'Rigging Up');
  }),
});

/** "You may charge that card if able" (rules 10.10.3): only if it has a power counter. */
function askRiggingCharge(ctx: EffectContext, cardId: string): void {
  const card = chargeableCards(ctx.state).find(c => c.instanceId === cardId);
  if (card) riggingFlow.choice(ctx, 'charge', choiceQuestion('runner', `Rigging Up: charge ${title(card)}?`, yesNo('Charge it')), { cardId });
}

const riggingUp: CardScript = {
  onPlay: ctx => {
    const options = installableRunnerCards(ctx.state, ctx.state.runner.grip.filter(c => type(c) === 'program' || type(c) === 'hardware'), 3);
    if (options.length > 0) riggingFlow.runnerInstall(ctx, 'install', { message: 'Rigging Up: install 1 program or piece of hardware from your grip, paying 3 [credit] less.', candidateIds: ids(options), min: 1, max: 1 });
  },
  ...riggingFlow.script,
};

export const midnightSunRunnerEventsScripts: Record<string, CardScript> = {
  '33002': chastushka,
  '33003': runningHot,
  '33004': steelskinScarring,
  '33012': carpeDiem,
  '33013': pinholeThreading,
  '33022': deepDive,
  '33023': intoTheDepths,
  '33024': riggingUp,
};
