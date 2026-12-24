/**
 * Our own game as Datastream would show it to one player: the other half of the bridge's test. Cards come from viewFor,
 * so nothing the player may not see gets onto a page. Its words are those of the site's practice pages where one was seen
 * (scripts/datastream/practice.ts reads the real ones); a card's own question has our script's labels, not theirs.
 *
 * A mirror follows one player through one game: call see() on every state, page() where a page is wanted.
 */
import { cardDef, currentStep, getCardDefinition, getLegalActions, isRunStep, newViewIds, viewFor, encounteredIce, findCardAnywhere, getCardScript, iceStrength, breakerStrength, iceSubroutines, type CardView, type GameAction, type GameState, type SideCode, type ViewIds } from '../../src/core';
import { optionPayable, TurnFlag } from '../../src/core/engine/cardEffects';
import { offeredCandidates } from '../../src/core/engine/helpers';
import type { DeckList } from '../../src/data/decks';
import { findCardByTitle, normalizeTitle } from '../../src/data/deckImport';
import { WORDS, type DsCard, type DsDeck, type DsLogLine, type DsOption, type DsPage, type DsPrompt, type DsRun } from '../../src/datastream/page';

const slug = (code: string) => normalizeTitle(getCardDefinition(code).title);
const theirServer = (id: string) => id.replace('remote-', 'remote');
const turned = <T extends Record<string, string>>(words: T): Record<string, string> => Object.fromEntries(Object.entries(words).map(([theirs, ours]) => [ours, theirs]).reverse());

/** A decklist of ours as the site gives one. */
export function dsDeck(deck: DeckList): DsDeck {
  const id = (title: string) => slug(findCardByTitle(title)!.code);
  return { identity: id(deck.identity), cards: Object.entries(deck.cards).map(([title, count]) => ({ card_id: id(title), count })) };
}

/** Option.verb of each move, where the site has one for it. */
const VERBS: Partial<Record<GameAction['type'], string>> = {
  GAIN_CREDIT: 'credit', DRAW_CARD: 'draw', REMOVE_TAG: 'remove_tag', PURGE_VIRUS: 'purge', ADVANCE_CARD: 'advance', SCORE_AGENDA: 'score', REZ_CARD: 'rez', INITIATE_RUN: 'run',
  PLAY_OPERATION_OR_EVENT: 'play', INSTALL_CARD: 'install', BOOST_BREAKER: 'pump', BREAK_SUBROUTINE: 'break', BIOROID_BREAK: 'break', USE_ABILITY: 'paid', PASS: 'pass', CONTINUE_RUN: 'pass', END_TURN: 'pass', START_TURN: 'pass',
};
const ACTIONS = new Set<GameAction['type']>(['GAIN_CREDIT', 'DRAW_CARD', 'REMOVE_TAG', 'PURGE_VIRUS', 'ADVANCE_CARD', 'INITIATE_RUN', 'PLAY_OPERATION_OR_EVENT', 'INSTALL_CARD', 'TRASH_RESOURCE']);

export class Mirror {
  private ids: ViewIds = newViewIds();
  private readonly log: DsLogLine[] = [];
  private readonly places = new Map<string, { zone: string; n: number }>();
  private last: GameState | null = null;
  private view!: ReturnType<typeof viewFor>['view'];

  /** The moves behind each option of the last page, by option id. */
  readonly behind = new Map<string, GameAction[]>();
  /** Cards already named for a question that takes several, one answer each. */
  picked: string[] = [];

  constructor(readonly side: SideCode) {}

  see(state: GameState): void {
    const seen = viewFor(state, this.side, this.ids, 'mirror');
    this.ids = seen.ids;
    this.view = seen.view;
    this.logged(state);
    this.last = state;
    this.picked = [];
    this.placed();
  }

  private line(line: Omit<DsLogLine, 'seq'>): void {
    this.log.push({ seq: this.log.length + 1, ...line });
  }

  /** The log lines whose fields the contract names, for what changed since the last state. */
  private logged(state: GameState): void {
    const was = this.last;
    const mulligans = (s: GameState) => s.pendingPrompts.some(p => p.kind === 'mulligan');
    const sameTurn = !!was && was.turnNumber === state.turnNumber && was.activePlayer === state.activePlayer;
    if (!mulligans(state) && (!sameTurn || mulligans(was))) this.line({ type: 'turn', side: state.activePlayer });
    const flag = (s: GameState | null, key: string) => s?.turnFlags[key] ?? 0;
    const more = (key: string) => flag(state, key) - (sameTurn ? flag(was, key) : 0);
    const runs = sameTurn ? was.runsThisTurn : [];
    if (state.runsThisTurn.length > runs.length) this.line({ type: 'run', run_start: true, server: theirServer(state.runsThisTurn.at(-1)!.server) });
    if (state.runsThisTurn.filter(r => r.successful).length > runs.filter(r => r.successful).length) this.line({ type: 'success', server: theirServer(state.runsThisTurn.at(-1)!.server) });
    const known = new Set(was?.log.map(l => l.id));
    for (const l of state.log) if (was && !known.has(l.id) && l.event === 'access' && l.cardCode) this.line({ type: 'access', side: 'runner', ...(l.secret?.from !== this.side && { accessed: getCardDefinition(l.cardCode).title }) });
    for (let i = 0; i < more(TurnFlag.agendasStolen); i++) this.line({ type: 'steal', side: 'runner' });
    const points = more(TurnFlag.agendaPointsScored);
    if (points > 0) this.line({ type: 'score', side: 'corp', agenda: { points, title: '' } });
    const archived = was ? [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(c => ![...was.corp.archives.faceUp, ...was.corp.archives.faceDown].some(x => x.instanceId === c.instanceId)) : [];
    for (let i = 0; i < more(TurnFlag.runnerTrashedCorpCards); i++) this.line({ type: 'trash', text: 'It is trashed by the Runner.', trashed: slug((archived[i] ?? archived[0] ?? state.corp.identity).cardCode) });
  }

  /** Every card in sight with its place: a card in a new place gets a new oid. */
  private placed(): void {
    const { corp, runner } = this.view;
    const put = (zone: string, cards: CardView[]) => {
      for (const c of cards) {
        const at = this.places.get(c.instanceId);
        if (at?.zone !== zone) this.places.set(c.instanceId, { zone, n: (at?.n ?? 0) + 1 });
        put('hosted', c.hostedCards ?? []);
      }
    };
    put('id', [corp.identity, runner.identity]);
    put('hand', this.side === 'corp' ? corp.hq.cards : runner.grip.cards);
    put('discard', [...corp.archives.faceUp, ...corp.archives.faceDown.cards, ...runner.heap]);
    put('score', [...corp.scoreArea, ...runner.scoreArea]);
    put('rig', [...runner.rig.programs, ...runner.rig.hardware, ...runner.rig.resources]);
    put('removed', this.view.removedFromGame);
    if (corp.lockdown) put('play', [corp.lockdown]);
    for (const s of Object.values(corp.servers)) put(s.id, [...s.ice, ...s.root]);
  }

  /** The oid of a real card, if this player sees it. */
  oid(instanceId: string): string | undefined {
    const view = this.ids.view[instanceId];
    return view && this.places.has(view) ? this.theirs(view) : undefined;
  }
  private theirs(viewId: string): string {
    return `${viewId}.${this.places.get(viewId)?.n ?? 0}`;
  }

  /** The real card behind an oid. */
  real(oid: string): string | undefined {
    return this.ids.real[oid.slice(0, oid.lastIndexOf('.'))];
  }

  /** The page for the last state seen, or null where Datastream would ask this player nothing. */
  page(): DsPage | null {
    const state = this.last!;
    const { view } = this;
    const prompt = this.prompt(state);
    if (!prompt) return null;
    const hosted: DsCard[] = [];
    const card = (c: CardView, open = !!c.cardCode): DsCard => {
      const counters: Record<string, number> = { ...(c.advancementCounters > 0 && { advancement: c.advancementCounters }) };
      for (const [name, n] of Object.entries(c.tokens)) if (n > 0 && (WORDS.counters as readonly string[]).includes(name)) counters[name] = n;
      const real = findCardAnywhere(state, this.ids.real[c.instanceId]);
      const strength = real && c.cardCode && cardDef(real).strength != null ? (cardDef(real).side_code === 'corp' ? iceStrength(state, real) : breakerStrength(state, real)) : undefined;
      for (const h of c.hostedCards ?? []) hosted.push({ ...card(h), host: this.theirs(c.instanceId) });
      return {
        oid: this.theirs(c.instanceId),
        faceup: open,
        ...(c.isRezzed && { rezzed: true }),
        ...(c.cardCode && { card_id: slug(c.cardCode), title: getCardDefinition(c.cardCode).title }),
        counters,
        ...(c.hostedOnId && { host: this.theirs(c.hostedOnId) }),
        ...(strength !== undefined && { strength }),
      };
    };
    const corpCard = (c: CardView) => card(c, c.isRezzed || !!c.faceUp);
    const cards = (list: CardView[]) => list.map(c => card(c));
    const { corp, runner } = view;
    // A run event is in the play area until its run ends (rules 8.6.5)
    const playing = state.activeRun?.finishesEvent && this.ids.view[state.activeRun.finishesEvent];
    const run = state.activeRun;
    return structuredClone({
      game_id: state.id,
      log: this.log,
      view: {
        you: this.side,
        turn: { number: view.turnNumber, active: view.activePlayer, runs: view.runsThisTurn.length },
        winner: view.winner,
        corp: {
          credits: corp.credits,
          clicks: corp.clicks,
          bad_publicity: corp.badPublicity,
          agenda_points: corp.score,
          hand_size: corp.handSizeLimit,
          hq_count: corp.hq.count,
          rd_count: corp.rd.count,
          identity: [card(corp.identity)],
          score_area: cards(corp.scoreArea),
        },
        runner: {
          credits: runner.credits,
          clicks: runner.clicks,
          tags: runner.tags,
          core_damage: runner.coreDamage,
          agenda_points: runner.score,
          hand_size: runner.handSizeLimit,
          grip_count: runner.grip.count,
          stack_count: runner.stack.count,
          memory: { used: runner.memoryUnitsUsed, limit: runner.memoryUnitsTotal },
          identity: [card(runner.identity)],
          rig: cards([...runner.rig.programs, ...runner.rig.hardware, ...runner.rig.resources]),
          heap: cards(runner.heap.filter(c => c.instanceId !== playing)),
          score_area: cards(runner.scoreArea),
        },
        servers: Object.values(corp.servers).map(s => ({ name: theirServer(s.id), ice: s.ice.map(corpCard), root: s.root.map(corpCard) })),
        archives: [
          ...cards(corp.archives.faceUp),
          ...(this.side === 'corp' ? corp.archives.faceDown.cards.map(c => card(c, false)) : Array.from({ length: corp.archives.faceDown.count }, (_, i) => ({ oid: `down.${i}`, faceup: false }))),
        ],
        play_area: cards([...(corp.lockdown ? [corp.lockdown] : []), ...runner.heap.filter(c => c.instanceId === playing)]),
        removed: cards(view.removedFromGame),
        hand: cards(this.side === 'corp' ? corp.hq.cards : runner.grip.cards),
        hosted,
        run: run && !run.accessOnly ? this.run(state) : null,
        prompt,
      },
    });
  }

  private run(state: GameState): DsRun {
    const run = state.activeRun!;
    const ice = state.corp.servers[run.server].ice;
    const met = encounteredIce(state);
    const prompt = state.pendingPrompts[0];
    // The card being accessed, also while something it does is still asked about ("resume:" in our access queue)
    const open = prompt?.kind === 'access_trash' ? prompt.cardInstanceId : run.accessQueue.find(id => id.startsWith('resume:'))?.slice('resume:'.length);
    const maySee = this.side === 'runner' || (open && !state.corp.rd.some(c => c.instanceId === open));
    const accessed = open && maySee ? findCardAnywhere(state, open) : undefined;
    // Our 'approach_server' is still the Movement Phase in the rules' words (6.9.4)
    const phase = run.phase === 'approach_server' ? 'movement' : run.phase;
    return {
      server: theirServer(run.server),
      position: run.icePosition === null ? null : ice.length - run.icePosition,
      ice_count: ice.length,
      phase: turned(WORDS.phases)[phase] ?? phase,
      ...(run.badPublicityCredits && { bad_publicity_fund: run.badPublicityCredits }),
      ...(met && run.encounter && {
        encounter: {
          ice: this.oid(met.instanceId),
          strength: iceStrength(state, met),
          subs: iceSubroutines(state, met).map((_, i) => ({ broken_by: run.encounter!.broken[i] ? ((run.encounter!.brokenBy?.[i] && this.oid(run.encounter!.brokenBy[i])) ?? 'card') : null, fired: !run.encounter!.broken[i] && i < (run.encounter!.resolvingIndex ?? 0) - 1 })),
        },
      }),
      ...(accessed && { accessing: { oid: this.oid(accessed.instanceId) ?? `access.${this.log.length}`, faceup: true, card_id: slug(accessed.cardCode), title: cardDef(accessed).title } }),
    };
  }

  private prompt(state: GameState): DsPrompt | null {
    const asked = state.pendingPrompts[0];
    const id = `q${this.log.length}`;
    const { kinds } = WORDS;
    if (asked) {
      if (asked.side !== this.side) return null;
      const choice = (label: string, about?: string, verb?: string): DsOption => {
        const card = about ? findCardAnywhere(state, about) : undefined;
        const oid = about && this.oid(about);
        // Where the page shows a card, it is named by its place; one found in a deck only by its name
        return { id: '', label, category: 'choice', ...(verb && { verb }), ...(oid && { card_oid: oid }), ...(card && { card_id: slug(card.cardCode), card_title: cardDef(card).title }) };
      };
      const name = (c: string) => cardDef(findCardAnywhere(state, c)!).title;
      this.behind.clear();
      const base = { type: 'RESOLVE_PROMPT' as const, player: this.side, promptId: asked.id };
      type Choice = Extract<GameAction, { type: 'RESOLVE_PROMPT' }>['choice'];
      const asker = asked.kind === 'effect_choice' || asked.kind === 'effect_cards' ? asked.source.cardCode : undefined;
      const made = (kind: string, options: [DsOption, Choice | null][]): DsPrompt => ({
        id,
        kind,
        ...(asker && { asked_by: { title: getCardDefinition(asker).title } }),
        options: options.map(([o, answer], i) => {
          this.behind.set(`o${i}`, answer ? [{ ...base, choice: answer }] : []);
          return { ...o, id: `o${i}` };
        }),
      });
      /** One card at a time: the answer is made once enough are named. */
      const cards = (kind: 'discard' | 'effect_cards', from: string[], min: number, max: number, verb = ''): DsPrompt => {
        const so = (more: string[]): Choice => ({ kind, cardInstanceIds: [...this.picked, ...more] });
        return made(kind === 'discard' ? kinds.discard : 'choose_cards', [
          ...from.filter(c => !this.picked.includes(c)).map((c): [DsOption, Choice | null] => [choice(verb + name(c), c, kind === 'discard' ? 'discard' : 'card'), this.picked.length + 1 === max ? so([c]) : null]),
          ...(this.picked.length >= min && kind !== 'discard' ? [[choice('Done', undefined, 'done'), so([])] as [DsOption, Choice]] : []),
        ]);
      };
      switch (asked.kind) {
        case 'mulligan':
          return made(kinds.mulligan, [
            [choice('Keep this hand', undefined, 'keep'), { kind: 'mulligan', mulligan: false }],
            [choice('Mulligan', undefined, 'mulligan'), { kind: 'mulligan', mulligan: true }],
          ]);
        case 'discard':
          return cards('discard', (this.side === 'corp' ? state.corp.hq : state.runner.grip).map(c => c.instanceId), asked.count, asked.count, 'Discard ');
        case 'access_trash':
          return made(kinds.access, [
            ...(asked.trashCost !== null ? [[choice(`Pay ${asked.trashCost}c to trash ${name(asked.cardInstanceId)}`, undefined, 'trash'), { kind: 'access_trash', trash: true }] as [DsOption, Choice]] : []),
            ...(asked.alternatives ?? []).map((x): [DsOption, Choice] => [choice(x.label, x.id, 'paid'), { kind: 'access_trash', trash: false, alternativeId: x.id }]),
            [{ ...choice('No action', undefined, 'pass'), category: 'pass' }, { kind: 'access_trash', trash: false }],
          ]);
        case 'access_order': {
          const order = made(
            kinds.accessOrder,
            asked.options.map((x): [DsOption, Choice] => [
              x.id.startsWith('root:') ? { ...choice('Access this card'), card_oid: this.oid(x.id.slice('root:'.length)) } : choice(x.label),
              { kind: 'access_order', optionId: x.id },
            ])
          );
          return { ...order, context: { server: asked.options.find(x => !x.id.startsWith('root:'))?.id } };
        }
        case 'effect_choice':
          return made('optional', asked.options.filter(x => optionPayable(state, asked.side, x)).map((x): [DsOption, Choice] => [choice(x.label), { kind: 'effect_choice', optionId: x.id }]));
        case 'effect_cards':
          return cards('effect_cards', offeredCandidates(state, asked.candidateIds, asked.source.data), asked.min, asked.max);
      }
    }
    const step = currentStep(state);
    const actions = getLegalActions(state, this.side);
    this.behind.clear();
    if (!step || actions.length === 0) return null;
    const own = this.side === state.activePlayer;
    const isAction = own && !state.activeRun && (step === 'corp_action' || step === 'runner_action');
    const groups = new Map<string, { option: DsOption; moves: GameAction[] }>();
    for (const a of actions) {
      const option = this.option(state, a);
      if (!option) continue;
      const group = groups.get(JSON.stringify(option)) ?? { option, moves: [] };
      group.moves.push(a);
      groups.set(JSON.stringify(option), group);
    }
    // A turn's actions are offered in the window before them, which can also be passed
    if (isAction && actions.some(a => ACTIONS.has(a.type))) groups.set('pass', { option: { id: '', label: 'Pass priority (choose an action afterwards)', category: 'pass', verb: 'pass' }, moves: [] });
    const options = [...groups.values()].map(({ option, moves }, i) => {
      const id = option.category === 'pass' ? 'pass' : `o${i}`;
      this.behind.set(id, moves);
      return { ...option, id };
    });
    const words = turned(isRunStep(step) ? WORDS.runWindows : WORDS.turnWindows);
    return {
      id,
      kind: kinds.window,
      options,
      context: { at: words[step === 'approach_server' ? 'move_inward' : step] },
    };
  }

  /** The option of a move, with the verb the site gives it. */
  private option(state: GameState, a: GameAction): DsOption | null {
    const option = this.worded(state, a);
    const verb = VERBS[a.type];
    return option && { ...option, ...(verb && { verb }), ...(ACTIONS.has(a.type) && { action: true }) };
  }

  private worded(state: GameState, a: GameAction): DsOption | null {
    const title = (id: string) => cardDef(findCardAnywhere(state, id)!).title;
    const target = (server: string): DsOption['target'] => (server.startsWith('remote-') ? { kind: 'remote', server: Number(server.slice('remote-'.length)) } : { kind: server as 'hq' });
    const o = (category: DsOption['category'], label: string, about?: string, more: Partial<DsOption> = {}): DsOption => ({ id: '', label, category, ...(about && { card_oid: this.oid(about) }), ...more });
    switch (a.type) {
      case 'GAIN_CREDIT':
        return o('basic', 'Gain 1 credit');
      case 'DRAW_CARD':
        return o('basic', 'Draw 1 card');
      case 'REMOVE_TAG':
        return o('basic', 'Remove 1 tag (2c)');
      case 'TRASH_RESOURCE':
        return o('basic', `Trash ${title(a.cardInstanceId)}`, a.cardInstanceId);
      case 'PURGE_VIRUS':
        return o('board', 'Purge virus counters');
      case 'ADVANCE_CARD':
        return o('board', `Advance ${title(a.cardInstanceId)}`, a.cardInstanceId);
      case 'SCORE_AGENDA':
        return o('board', `Score ${title(a.cardInstanceId)}`, a.cardInstanceId);
      case 'REZ_CARD':
        return o('board', `Rez ${title(a.cardInstanceId)}`, a.cardInstanceId);
      case 'INITIATE_RUN':
        return o('run', `Run ${a.targetServerId}`, undefined, { target: target(a.targetServerId) });
      case 'PLAY_OPERATION_OR_EVENT':
        return o('card', `Play ${title(a.cardInstanceId)}`, a.cardInstanceId);
      case 'INSTALL_CARD':
        // Where it is hosted and what it replaces are asked next (choose_host)
        return o('card', `Install ${title(a.cardInstanceId)}${a.faceUp ? ' faceup' : ''}`, a.cardInstanceId, a.asNewRemote ? { target: { kind: 'new_remote' } } : a.targetServerId ? { target: target(a.targetServerId) } : {});
      case 'BOOST_BREAKER':
        return o('ability', `${title(a.breakerInstanceId)}: 1c for +1 strength`, a.breakerInstanceId);
      case 'BREAK_SUBROUTINE':
        return this.breaks(state, a.breakerInstanceId, a.subroutineIndices[0]);
      case 'BIOROID_BREAK':
        return this.breaks(state, encounteredIce(state)!.instanceId, a.subroutineIndex);
      case 'USE_ABILITY': {
        const card = findCardAnywhere(state, a.cardInstanceId)!;
        return o('ability', `${cardDef(card).title}: ${getCardScript(card.cardCode)!.abilities![a.abilityIndex].label}`, a.cardInstanceId);
      }
      case 'PASS':
      case 'CONTINUE_RUN':
        return o('pass', 'Pass');
      case 'END_TURN':
        return o('pass', 'End your turn');
      case 'START_TURN':
        return o('pass', 'Start your turn');
      default:
        return null; // jacking out is its own question, after the window
    }
  }

  private breaks(state: GameState, by: string, index: number): DsOption {
    const sub = iceSubroutines(state, encounteredIce(state)!)[index];
    return { id: '', label: `${cardDef(findCardAnywhere(state, by)!).title}: 1c to break ${sub.label}`, category: 'ability', card_oid: this.oid(by) };
  }
}
