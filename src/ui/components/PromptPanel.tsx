import React, { useEffect, useRef, useState } from 'react';
import { CardInstance, GameState, Prompt, PromptChoice, SideCode, activePrompt, availableCredits, cardDef, encounteredIce, findCardAnywhere, iceStrength, iceSubroutines, locateCorpCard, namesRepeat, trashableFirst, effectTrashableFirst } from '../../core';
import { useSeat } from '../seat';
import { TrashFirstPicker, TrashSplitSegment } from './TrashFirstPicker';
import { CardView } from './CardView';
import { Check, ExternalLink, PanelRight, RefreshCw, Trash2, X } from 'lucide-react';
import { CardNameText } from './CardNameText';
import { PsiChip, TraceRoute } from './ChallengeFx';
import { TRACE_FLIP_STEP, isPsiStep, isTraceStep, linkValue } from '../../core/scripts/effects';
import { useChallengeFx } from '../tableFx';
import { Credits, MuIcon, SubroutineIcon } from './CreditIcon';
import { FloatingPanel } from './FloatingPanel';
import { cardPositionLabel, isInstalledCard } from '../cardLabels';
import { runCreditPools } from '../liveValues';
import {
  type BoardCardTarget,
  type BoardServerTarget,
  clearBoardTargets,
  hoverPromptServer,
  hoverPromptTarget,
  selectPromptTargets,
  setBoardTargets,
} from '../promptHighlight';

interface SubroutineBreakPromptInfo {
  subs: ReturnType<typeof iceSubroutines>;
  broken: boolean[];
  optionIdByKey: Map<string, string>;
  breakableIndices: Set<number>;
  minPick: number;
  maxPick: number;
  fullBreakOptionId: string | null;
}

/**
 * Recognizes Runner prompts asking which subroutine(s) on the encountered ice to break
 * (Boomerang, Poison Vial, Endurance, Botulus, Matryoshka, Lobisomem) so PromptPanel can
 * render the actual subroutine checklist instead of opaque "Subroutines 1 and 2" buttons.
 */
function parseSubroutineBreakPrompt(state: GameState, prompt: Prompt | undefined): SubroutineBreakPromptInfo | null {
  if (!prompt || prompt.kind !== 'effect_choice' || prompt.side !== 'runner') return null;
  if (isTraceStep(prompt.source.step) || isPsiStep(prompt.source.step)) return null;
  if (!/break which\b.*\bsubroutine/i.test(prompt.message)) return null;
  const encounter = state.activeRun?.phase === 'encounter_ice' ? state.activeRun.encounter : null;
  const ice = encounter ? encounteredIce(state) : null;
  if (!encounter || !ice || prompt.options.length === 0) return null;
  const subs = iceSubroutines(state, ice);
  if (subs.length === 0) return null;

  const optionIdByKey = new Map<string, string>();
  const breakableIndices = new Set<number>();
  let minPick = Infinity;
  let maxPick = 0;

  for (const opt of prompt.options) {
    if (!/^\d+(,\d+)*$/.test(opt.id)) return null;
    const nums = opt.id.split(',').map(Number);
    const unique = new Set(nums);
    if (unique.size !== nums.length) return null;
    for (const idx of nums) {
      if (idx < 0 || idx >= subs.length || encounter.broken[idx]) return null;
      breakableIndices.add(idx);
    }
    const sorted = [...nums].sort((a, b) => a - b);
    optionIdByKey.set(sorted.join(','), opt.id);
    if (sorted.length < minPick) minPick = sorted.length;
    if (sorted.length > maxPick) maxPick = sorted.length;
  }

  if (breakableIndices.size === 0 || maxPick === 0) return null;
  const allBreakableKey = [...breakableIndices].sort((a, b) => a - b).join(',');
  const fullBreakOptionId = optionIdByKey.get(allBreakableKey) ?? null;

  return {
    subs,
    broken: encounter.broken,
    optionIdByKey,
    breakableIndices,
    minPick,
    maxPick,
    fullBreakOptionId,
  };
}

/** An installed Corp card that is neither rezzed nor faceup: only the Corp may look at it (rules 4.6.3). */
function isFacedownCorpCard(state: GameState, card: CardInstance): boolean {
  if (card.isRezzed || card.faceUp || cardDef(card).side_code !== 'corp') return false;
  return Object.values(state.corp.servers).some(s => s.ice.includes(card) || s.root.includes(card));
}

/**
 * Whether a pending prompt targets the tabletop board or an active run decision
 * (belongs docked in the desktop sidebar) vs. card piles or hands (pops out).
 */
export function isPromptDockable(state: GameState, prompt: Prompt | undefined): boolean {
  if (!prompt) return false;
  if (prompt.kind === 'mulligan' || prompt.kind === 'discard') return false;
  if (prompt.kind === 'effect_cards') {
    if (prompt.candidateIds.length === 0) return false;
    return prompt.candidateIds.every(id => {
      const card = findCardAnywhere(state, id);
      return !!card && isInstalledCard(state, card);
    });
  }
  return true;
}

export interface PromptPanelProps {
  state: GameState;
  onAnswer: (choice: PromptChoice) => void;
  onInspectCard?: (card: CardInstance) => void;
  /** False when the decision belongs to the side not at the screen: show a waiting note instead. */
  canAnswer?: boolean;
  /**
   * Set when the choice is the first thing an ability or event does, before the
   * action is applied (Red Team's server): backs out as if it was never used.
   */
  onCancel?: () => void;
  /**
   * The side the game waits on for a decision this screen can't see (the
   * opponent's prompt is not in the viewer's view): shows the waiting note.
   */
  waitingFor?: SideCode | null;
  /** When true, render docked inside the desktop right sidebar instead of floating over the board. */
  docked?: boolean;
  /** Toggle between docked sidebar mode and floating window mode (only passed for dockable prompts on desktop). */
  onToggleDock?: () => void;
  /** Active run metadata shown as a slim context banner when a prompt docks over an active run. */
  runContext?: { serverName: string; phase: string };
  /** Extra layout classes applied to the docked container (e.g., sidebar flex ordering). */
  className?: string;
  /** Omit duplicate run-context and title header bars when embedded inside MobilePromptSheet. */
  embeddedInSheet?: boolean;
}

/**
 * Shows the decision the game is waiting on, to the side it belongs to.
 * Board and run prompts dock in the desktop sidebar with a Pop-out toggle;
 * hand/pile prompts float over the board without dimming it.
 */
export const PromptPanel: React.FC<PromptPanelProps> = ({
  state,
  onAnswer,
  onInspectCard,
  canAnswer = true,
  onCancel,
  waitingFor = null,
  docked = false,
  onToggleDock,
  runContext,
  className = '',
  embeddedInSheet = false,
}) => {
  const prompt = activePrompt(state);
  const seat = useSeat();
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedSubIndices, setSelectedSubIndices] = useState<number[]>([]);
  // An effect installing a card: the option (server) whose cards to trash first (rules 8.5.6)
  const [trashingFor, setTrashingFor] = useState<{ promptId: string; optionId: string } | null>(null);
  const [targetOwner] = useState(() => ({}));
  // A trace's spend option under the pointer, previewed on the route (rules 10.8.6)
  const [traceSpend, setTraceSpend] = useState(0);
  const challenge = useChallengeFx();
  const promptId = prompt?.id;
  useEffect(() => setTraceSpend(0), [promptId]);

  const isCorp = prompt?.side === 'corp';
  const subBreakPrompt = parseSubroutineBreakPrompt(state, prompt);
  // An effect installing a card may first trash cards already installed (rules 8.5.6): Corp effects
  // asking where to install (option: a server), Runner effects picking a card (option: the picked card)
  const installs = !!prompt && (prompt.kind === 'effect_choice' || prompt.kind === 'effect_cards') && !!prompt.source.data?.install;
  const installCardFor = (optionId: string): CardInstance | undefined => {
    if (!prompt || !installs) return undefined;
    if (prompt.kind === 'effect_cards') return findCardAnywhere(state, optionId);
    return isCorp || optionId === 'install' ? findCardAnywhere(state, String(prompt.source.data?.cardId)) : undefined;
  };
  const trashableFor = (optionId: string): CardInstance[] => {
    if (!prompt) return [];
    const card = installCardFor(optionId);
    if (!card) return [];
    return isCorp ? (optionId === 'new' ? [] : trashableFirst(state, card, optionId)) : effectTrashableFirst(state, card, 'source' in prompt ? prompt.source.data : undefined);
  };
  const trashingChoice = (optionId: string, trash: string[]): PromptChoice =>
    prompt?.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: [optionId], trashFirst: trash } : { kind: 'effect_choice', optionId, trashFirst: trash };
  const trashing = !!prompt && installs && trashingFor?.promptId === prompt.id ? trashingFor.optionId : null;
  const maxSelected = prompt?.kind === 'discard' ? prompt.count : prompt?.kind === 'effect_cards' ? prompt.max : Infinity;
  // A choice of cards "with different names" (rules 2.1.5): a copy of a name already picked can't be added
  const nameTaken = (sel: string[], id: string) =>
    prompt?.kind === 'effect_cards' && !!prompt.differentNames && !sel.includes(id) && namesRepeat(state, [...sel, id]);
  const toggle = (id: string) =>
    setSelected(sel =>
      sel.includes(id)
        ? sel.filter(s => s !== id)
        : nameTaken(sel, id)
          ? sel
          : sel.length < maxSelected
          ? [...sel, id]
          : maxSelected === 1
            ? [id]
            : sel,
    );
  const answer = (choice: PromptChoice) => {
    setSelected([]);
    setSelectedSubIndices([]);
    onAnswer(choice);
  };

  const answerRef = useRef(answer);
  answerRef.current = answer;
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const trashableForRef = useRef(trashableFor);
  trashableForRef.current = trashableFor;
  const trashingChoiceRef = useRef(trashingChoice);
  trashingChoiceRef.current = trashingChoice;

  // Mark the picked cards on the table too, and drop every mark once the prompt closes
  useEffect(() => selectPromptTargets(selected), [selected]);
  useEffect(() => {
    setSelected([]);
    setSelectedSubIndices([]);
    setTrashingFor(null);
    return () => {
      hoverPromptTarget(null);
      hoverPromptServer(null);
      selectPromptTargets([]);
    };
  }, [prompt?.id]);

  // Publish clickable board cards & servers for the active prompt (unless TrashFirstPicker holds them)
  useEffect(() => {
    if (!prompt || !canAnswer || trashing) {
      clearBoardTargets(targetOwner);
      return;
    }
    const cards = new Map<string, BoardCardTarget>();
    const servers = new Map<string, BoardServerTarget>();
    // The deciding side's own hand is on the table too: its cards answer to clicks like installed ones
    const ownHand = prompt.side === 'corp' ? state.corp.hq : state.runner.grip;
    const inOwnHand = (id: string) => ownHand.some(c => c.instanceId === id);

    if (prompt.kind === 'access_order') {
      for (const opt of prompt.options) {
        if (opt.id.startsWith('root:')) {
          const cardId = opt.id.slice('root:'.length);
          if (findCardAnywhere(state, cardId)) {
            cards.set(cardId, {
              onClick: () => {
                hoverPromptTarget(null);
                hoverPromptServer(null);
                answerRef.current({ kind: 'access_order', optionId: opt.id });
              },
            });
          }
        } else if (state.corp.servers[opt.id]) {
          servers.set(opt.id, {
            title: `Click to access ${state.corp.servers[opt.id].name} next`,
            onClick: () => {
              hoverPromptTarget(null);
              hoverPromptServer(null);
              answerRef.current({ kind: 'access_order', optionId: opt.id });
            },
          });
        }
      }
    } else if (prompt.kind === 'effect_choice') {
      for (const opt of prompt.options) {
        const card = findCardAnywhere(state, opt.id);
        const server = state.corp.servers[opt.id];
        const cardInstalled = card ? isInstalledCard(state, card) : false;
        const canNormal = seat.can({
          type: 'RESOLVE_PROMPT',
          player: prompt.side,
          promptId: prompt.id,
          choice: { kind: 'effect_choice', optionId: opt.id },
        });
        const trashables = installs ? trashableForRef.current(opt.id) : [];
        const canWithTrash =
          trashables.length > 0 &&
          seat.can({
            type: 'RESOLVE_PROMPT',
            player: prompt.side,
            promptId: prompt.id,
            choice: trashingChoiceRef.current(opt.id, trashables.map(c => c.instanceId)),
          });
        const autoTrash = !canNormal && canWithTrash;
        if (!canNormal && !autoTrash) continue;

        const pickOption = () => {
          hoverPromptTarget(null);
          hoverPromptServer(null);
          if (autoTrash) {
            setTrashingFor({ promptId: prompt.id, optionId: opt.id });
            return;
          }
          answerRef.current({ kind: 'effect_choice', optionId: opt.id });
        };
        if (card && (cardInstalled || inOwnHand(opt.id))) {
          cards.set(opt.id, { onClick: pickOption });
        } else if (server) {
          servers.set(server.id, { title: opt.label, onClick: pickOption });
        }
      }
    } else if (prompt.kind === 'effect_cards') {
      for (const id of prompt.candidateIds) {
        const card = findCardAnywhere(state, id);
        if (card && (isInstalledCard(state, card) || inOwnHand(id))) {
          cards.set(id, {
            onClick: () => toggleRef.current(id),
          });
        }
      }
    } else if (prompt.kind === 'discard') {
      for (const card of ownHand) cards.set(card.instanceId, { onClick: () => toggleRef.current(card.instanceId) });
    }

    if (cards.size === 0 && servers.size === 0) {
      clearBoardTargets(targetOwner);
    } else {
      setBoardTargets(targetOwner, { cards, servers });
    }
  }, [targetOwner, prompt, canAnswer, trashing, installs, state, seat]);

  useEffect(() => () => clearBoardTargets(targetOwner), [targetOwner]);

  if (!prompt && !waitingFor) return null;
  if (!prompt || !canAnswer) {
    const side = waitingFor ?? prompt?.side;
    return (
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 bg-[#090d15]/95 border border-slate-700 rounded-[2px] px-4 py-2 text-xs font-mono text-slate-300 shadow-xl">
        Waiting on the {side === 'corp' ? 'Corp' : 'Runner'} to decide…
      </div>
    );
  }

  const trashOptions = !installs
    ? []
    : (prompt.kind === 'effect_choice' ? prompt.options.map(o => o.id) : selected.length === 1 ? selected : []).filter(id => trashableFor(id).length > 0);
  const hand = isCorp ? state.corp.hq : state.runner.grip;
  const accent = isCorp
    ? docked
      ? 'border-sky-400/45 shadow-sky-950/50'
      : 'border-cyan-500 shadow-cyan-950/60'
    : 'border-pink-500 shadow-pink-950/60';
  const isFull = selected.length >= maxSelected && maxSelected !== 1;

  const button = isCorp
    ? `${docked ? 'px-3 py-1.5' : 'px-4 py-2'} text-xs font-semibold font-corp rounded-[7px] border flex items-center gap-1.5 transition-all disabled:opacity-40 active:translate-y-[1px]`
    : `${docked ? 'px-3 py-1.5' : 'px-4 py-2'} text-xs font-bold rounded-[2px] border border-b-2 flex items-center gap-1.5 transition-all disabled:opacity-40 active:translate-y-[1px] active:border-b-[1px]`;

  const titleLabel = (
    <div
      className={`text-xs ${
        isCorp ? 'font-corp font-semibold text-sky-300' : 'font-bold uppercase tracking-wider text-pink-400'
      }`}
    >
      {isCorp ? 'Corp Decision' : 'Runner decision'}
    </div>
  );

  const effectCardsFooter = prompt.kind === 'effect_cards' && !trashing ? (() => {
    const inRange = selected.length >= prompt.min && selected.length <= prompt.max;
    const canNormal =
      inRange &&
      seat.can({ type: 'RESOLVE_PROMPT', player: prompt.side, promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: selected } });
    const hasTrashable = selected.length === 1 && trashOptions.includes(selected[0]);
    const canWithTrash =
      hasTrashable &&
      seat.can({
        type: 'RESOLVE_PROMPT',
        player: prompt.side,
        promptId: prompt.id,
        choice: trashingChoice(selected[0], trashableFor(selected[0]).map(c => c.instanceId)),
      });
    const autoTrash = !canNormal && canWithTrash;
    const canTrashSplit = canNormal && hasTrashable;
    // A pick the engine won't take (even trashing first) says why, instead of a Confirm that fails
    const blocked =
      inRange && selected.length > 0 && !canNormal && !autoTrash
        ? seat.reason({ type: 'RESOLVE_PROMPT', player: prompt.side, promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: selected } })
        : null;
    const confirmBtn = (
      <button
        className={`${button} bg-emerald-700 hover:bg-emerald-600 border-emerald-500 text-white ${canTrashSplit ? 'rounded-r-none' : ''}`}
        disabled={!canNormal && !autoTrash}
        onClick={() => {
          if (autoTrash) {
            setTrashingFor({ promptId: prompt.id, optionId: selected[0] });
            return;
          }
          answer({ kind: 'effect_cards', cardInstanceIds: selected });
        }}
      >
        <Check className="w-3.5 h-3.5" /> Confirm{autoTrash ? (isCorp ? ' — trash first…' : ' — free MU…') : ''}
      </button>
    );
    return {
      status: (
        <span className="text-xs text-slate-400">
          Selected {selected.length} ({prompt.min === prompt.max ? prompt.min : `${prompt.min}-${prompt.max}`})
          {isFull && <span className="text-amber-300"> · limit reached, deselect a card to change</span>}
          {blocked && <span className="text-amber-300" data-testid="prompt-cards-blocked"> · {blocked}{prompt.min === 0 ? ', deselect it to choose none' : ''}</span>}
        </span>
      ),
      confirm: !canTrashSplit ? confirmBtn : (
        <div className="inline-flex items-stretch">
          {confirmBtn}
          <TrashSplitSegment
            corpTheme={isCorp}
            title="Trash installed programs first, to free memory for this one"
            onClick={() => setTrashingFor({ promptId: prompt.id, optionId: selected[0] })}
            testId={`prompt-trash-first-${selected[0]}`}
            className="border-emerald-500"
          />
        </div>
      ),
    };
  })() : null;

  const accessTrashData = prompt.kind === 'access_trash' ? (() => {
    const card = locateCorpCard(state, prompt.cardInstanceId)?.card;
    const canPay = card ? availableCredits(state, 'runner', { kind: 'trash', card }) : state.runner.credits;
    const canTrash = seat.can({
      type: 'RESOLVE_PROMPT',
      player: 'runner',
      promptId: prompt.id,
      choice: { kind: 'access_trash', trash: true },
    });
    const justLooking = prompt.trashCost === null && (prompt.alternatives ?? []).length === 0;
    const actions = justLooking ? (
      <button className={`${button} bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200`} onClick={() => answer({ kind: 'access_trash', trash: false })}>
        Continue
      </button>
    ) : (
      <>
        <button className={`${button} bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200`} onClick={() => answer({ kind: 'access_trash', trash: false })}>
          <X className="w-3.5 h-3.5" /> {card && cardDef(card).type_code === 'agenda' ? 'Steal it' : 'Leave it'}
        </button>
        {(prompt.alternatives ?? []).map(alt => (
          <button
            key={alt.id}
            className={`${button} bg-purple-800 hover:bg-purple-700 border-purple-500 text-white`}
            onClick={() => answer({ kind: 'access_trash', trash: false, alternativeId: alt.id })}
          >
            <Trash2 className="w-3.5 h-3.5" /> {alt.label}
          </button>
        ))}
        {prompt.trashCost !== null && (
          <button
            className={`${button} bg-red-700 hover:bg-red-600 border-red-500 text-white`}
            disabled={!canTrash}
            title={canTrash ? undefined : 'Not enough credits to pay the trash cost'}
            onClick={() => {
              hoverPromptTarget(null);
              answer({ kind: 'access_trash', trash: true });
            }}
            onMouseEnter={() => card && hoverPromptTarget({ id: card.instanceId, label: null })}
            onMouseLeave={() => hoverPromptTarget(null)}
          >
            <Trash2 className="w-3.5 h-3.5" /> Trash (<Credits amount={prompt.trashCost ?? 0} />)
          </button>
        )}
      </>
    );
    return { card, trashCost: prompt.trashCost, canPay, justLooking, actions };
  })() : null;

  const cancelButton = onCancel && !trashing ? (
    <button
      data-testid="prompt-cancel"
      title="Back out: the action is not used and nothing is spent"
      className={`${button} bg-slate-900 hover:bg-slate-800 border-slate-600 text-slate-300`}
      onClick={() => {
        setSelected([]);
        onCancel();
      }}
    >
      <X className="w-3.5 h-3.5" /> Cancel
    </button>
  ) : null;

  const hasBoardTargets = (() => {
    if (trashing) return false;
    const ownHand = prompt.side === 'corp' ? state.corp.hq : state.runner.grip;
    const inOwnHand = (id: string) => ownHand.some(c => c.instanceId === id);
    if (prompt.kind === 'discard') return ownHand.length > 0;
    if (prompt.kind === 'access_order') {
      return prompt.options.some(opt =>
        opt.id.startsWith('root:')
          ? !!findCardAnywhere(state, opt.id.slice('root:'.length))
          : !!state.corp.servers[opt.id],
      );
    }
    if (prompt.kind === 'effect_cards') {
      return prompt.candidateIds.some(id => {
        const c = findCardAnywhere(state, id);
        return !!c && (isInstalledCard(state, c) || inOwnHand(id));
      });
    }
    if (prompt.kind === 'effect_choice') {
      return prompt.options.some(opt => {
        if (state.corp.servers[opt.id]) return true;
        const c = findCardAnywhere(state, opt.id);
        return !!c && (isInstalledCard(state, c) || inOwnHand(opt.id));
      });
    }
    return false;
  })();

  const cardSize = docked ? 'sm' : 'fit';
  const psiStep = prompt.kind === 'effect_choice' && isPsiStep(prompt.source.step);
  const traceStep = prompt.kind === 'effect_choice' && isTraceStep(prompt.source.step) && !prompt.source.step.startsWith(TRACE_FLIP_STEP);
  const promptContent = (
    <>
      <div className={docked ? 'space-y-0.5' : 'mb-4 space-y-1'}>
        <h3 className="text-sm text-slate-100 font-bold leading-snug">
          <CardNameText text={prompt.message} />
        </h3>
        {hasBoardTargets && (
          <p className="text-[11px] text-slate-400 font-mono" data-testid="board-target-hint">
            Click a highlighted target on the board, or choose below
          </p>
        )}
      </div>

      {prompt.kind === 'mulligan' && (
        <>
          <div className={`flex ${docked ? 'gap-2' : 'gap-3'} overflow-x-auto py-2 mb-4`}>
            {hand.map(card => (
              <CardView key={card.instanceId} card={card} size={cardSize} notInstalled typeIcons onInspect={onInspectCard} />
            ))}
          </div>
          <div className="flex gap-2 justify-end">
            <button className={`${button} bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200`} onClick={() => answer({ kind: 'mulligan', mulligan: true })}>
              <RefreshCw className="w-3.5 h-3.5" /> Mulligan
            </button>
            <button className={`${button} bg-emerald-700 hover:bg-emerald-600 border-emerald-500 text-white`} onClick={() => answer({ kind: 'mulligan', mulligan: false })}>
              <Check className="w-3.5 h-3.5" /> Keep hand
            </button>
          </div>
        </>
      )}

      {prompt.kind === 'discard' && (
        <>
          <div className={`flex ${docked ? 'gap-2' : 'gap-3'} overflow-x-auto py-2 mb-4`}>
            {hand.map(card => (
              <CardView
                key={card.instanceId}
                card={card}
                size={cardSize}
                notInstalled
                typeIcons
                isSelectable={!isFull || selected.includes(card.instanceId)}
                isSelected={selected.includes(card.instanceId)}
                onClick={() => toggle(card.instanceId)}
                onInspect={onInspectCard}
              />
            ))}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">
              Selected {selected.length} / {prompt.count}
              {isFull && <span className="text-amber-300"> · limit reached, deselect a card to change</span>}
            </span>
            <button
              className={`${button} bg-red-700 hover:bg-red-600 border-red-500 text-white`}
              disabled={selected.length !== prompt.count}
              onClick={() => answer({ kind: 'discard', cardInstanceIds: selected })}
            >
              <Trash2 className="w-3.5 h-3.5" /> Discard selected
            </button>
          </div>
        </>
      )}

      {prompt.kind === 'access_order' && (
        <div className={`flex gap-2 flex-wrap ${docked ? 'justify-start' : 'justify-end'}`}>
          {prompt.options.map(option => (
            <button
              key={option.id}
              className={`${button} bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100 max-w-full text-left`}
              onClick={() => answer({ kind: 'access_order', optionId: option.id })}
            >
              <CardNameText text={option.label} focusable={false} />
            </button>
          ))}
        </div>
      )}

      {trashing && (() => {
        const card = installCardFor(trashing)!;
        const where = isCorp ? ` in ${state.corp.servers[trashing]?.name ?? ''}` : '';
        const isCorpIce = isCorp && cardDef(card).type_code === 'ice';
        const rawCards = trashableFor(trashing);
        const cards = isCorpIce ? [...rawCards].reverse() : rawCards;
        const neededMu = !isCorp ? (cardDef(card).memory_cost ?? 0) : 0;
        const freeMu = !isCorp ? Math.max(0, state.runner.memoryUnitsTotal - state.runner.memoryUnitsUsed) : 0;
        return (
          <TrashFirstPicker
            key={trashing}
            serverId={isCorp ? trashing : undefined}
            iceSlots={isCorpIce}
            corpTheme={isCorp}
            heading={`Install ${cardDef(card).title}${where}, trashing first:`}
            cards={cards}
            statusText={
              neededMu > 0
                ? trash => {
                    const freed = trash.reduce((sum, id) => {
                      const p = findCardAnywhere(state, id);
                      return sum + (p ? (cardDef(p).memory_cost ?? 0) : 0);
                    }, 0);
                    const total = freeMu + freed;
                    return total >= neededMu
                      ? <span className="text-emerald-400 inline-flex items-center gap-1"><MuIcon className="w-3.5 h-3.5 shrink-0" /> {total}/{neededMu} MU available</span>
                      : `Need ${neededMu - total} more MU`;
                  }
                : undefined
            }
            confirmLabel={trash => `Install${trash.length > 0 ? `, trash ${trash.length}` : ''}`}
            canConfirm={trash =>
              trash.length > 0 &&
              seat.can({ type: 'RESOLVE_PROMPT', player: prompt.side, promptId: prompt.id, choice: trashingChoice(trashing, trash) })
            }
            onConfirm={trash => {
              setTrashingFor(null);
              answer(trashingChoice(trashing, trash));
            }}
            onCancel={() => setTrashingFor(null)}
          />
        );
      })()}

      {psiStep && <PsiBidPicker prompt={prompt} onBid={id => answer({ kind: 'effect_choice', optionId: id })} />}

      {traceStep && (() => {
        // The Corp spends first (strength = base + spend), then the Runner (link + spend); both spends are open
        // The prompt's own text names the numbers (it survives a reload); the trace signals are the fallback
        const open = challenge?.kind === 'trace' && challenge.phase === 'open' ? challenge : null;
        const said = (re: RegExp) => {
          const m = re.exec(prompt.message);
          return m ? Number(m[1]) : undefined;
        };
        const base = said(/Trace\[(\d+)\]/) ?? open?.base ?? 0;
        const boosted = said(/trace strength (\d+)/) ?? open?.strength ?? base;
        const corpTurn = prompt.source.step.startsWith('trace-corp:');
        const strength = corpTurn ? base + traceSpend : boosted;
        const link = linkValue(state) + (corpTurn ? 0 : traceSpend);
        return (
          <div className="mb-3 flex flex-col items-center gap-1 font-mono" data-testid="trace-route-preview">
            <div className="flex justify-between w-[300px] text-[11px] text-slate-400">
              <span>CORP</span>
              <span>RUNNER</span>
            </div>
            <TraceRoute strength={strength} link={link} />
            <div className="flex justify-between w-[300px] text-[11px]">
              <span className="text-amber-300">STRENGTH {strength}</span>
              <span className="text-rose-300">LINK {link}</span>
            </div>
            <div className={`text-[11px] ${strength > link ? 'text-amber-300' : 'text-slate-400'}`}>
              {strength > link ? 'the trace would find the Runner' : 'the Runner would slip the trace (a tie goes to the Runner)'}
            </div>
          </div>
        );
      })()}

      {prompt.kind === 'effect_choice' && !trashing && !psiStep && subBreakPrompt && (() => {
        const { subs, broken, optionIdByKey, breakableIndices, minPick, maxPick, fullBreakOptionId } = subBreakPrompt;
        const activePicks = selectedSubIndices.filter(i => breakableIndices.has(i));
        const matchedOptionId = activePicks.length > 0 ? optionIdByKey.get(activePicks.join(',')) ?? null : null;
        const freeSlotsLeft =
          minPick < maxPick && activePicks.length > 0 && activePicks.length < Math.min(maxPick, breakableIndices.size)
            ? Math.min(maxPick, breakableIndices.size) - activePicks.length
            : 0;
        const togglePick = (idx: number) => {
          if (maxPick === 1) {
            const optId = optionIdByKey.get(String(idx));
            if (optId) answer({ kind: 'effect_choice', optionId: optId });
            return;
          }
          setSelectedSubIndices(prev => {
            const clean = prev.filter(i => breakableIndices.has(i));
            if (clean.includes(idx)) return clean.filter(i => i !== idx);
            if (clean.length >= maxPick) return clean;
            return [...clean, idx].sort((a, b) => a - b);
          });
        };
        const atLimit = maxPick > 1 && activePicks.length >= maxPick;
        const canBreakAllNow = activePicks.length === 0 && fullBreakOptionId !== null;
        const commitOptionId = canBreakAllNow ? fullBreakOptionId : matchedOptionId;
        const commitLabel = canBreakAllNow
          ? `Break all ${breakableIndices.size} subroutines`
          : matchedOptionId
            ? `Break ${activePicks.length} selected`
            : activePicks.length === 0
              ? `Select ${minPick === maxPick ? maxPick : `1–${maxPick}`} subroutine${maxPick === 1 ? '' : 's'}`
              : activePicks.length < minPick
                ? `Pick ${minPick - activePicks.length} more subroutine${minPick - activePicks.length === 1 ? '' : 's'}`
                : 'Cannot break that combination together';

        return (
          <div className="space-y-2" data-testid="prompt-subroutine-picker">
            <ol data-testid="prompt-subroutine-list" className="space-y-1">
              {subs.map((sub, i) => {
                if (broken[i]) {
                  return (
                    <li
                      key={i}
                      data-testid={`prompt-sub-${i}`}
                      data-broken="true"
                      className="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-[2px] border border-emerald-800/80 bg-emerald-950/40 text-emerald-400 line-through"
                    >
                      <span
                        aria-hidden="true"
                        className="w-3.5 h-3.5 rounded-[2px] bg-emerald-800/80 text-emerald-200 inline-flex items-center justify-center shrink-0"
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                      <SubroutineIcon className="w-3 h-3 shrink-0 text-emerald-500/70" />
                      <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
                    </li>
                  );
                }
                if (!breakableIndices.has(i)) {
                  return (
                    <li
                      key={i}
                      data-testid={`prompt-sub-${i}`}
                      data-unbreakable="true"
                      className="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-[2px] border border-slate-800 bg-black/30 text-slate-500"
                    >
                      <SubroutineIcon className="w-3 h-3 shrink-0 text-slate-600" />
                      <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
                    </li>
                  );
                }
                const isChecked = activePicks.includes(i);
                const dimmed = atLimit && !isChecked;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      data-testid={`prompt-sub-${i}`}
                      aria-pressed={maxPick > 1 ? isChecked : undefined}
                      disabled={dimmed}
                      onClick={() => togglePick(i)}
                      className={`w-full text-left flex items-center gap-1.5 text-xs font-mono px-2 py-1.5 rounded-[2px] border transition-colors ${
                        isChecked
                          ? 'border-pink-400 bg-pink-950/55 text-pink-100 ring-1 ring-pink-400/35'
                          : dimmed
                            ? 'border-slate-800 bg-black/30 text-slate-500 cursor-not-allowed opacity-55'
                            : 'border-slate-700/90 bg-black/45 hover:border-pink-400/80 hover:bg-pink-950/30 text-slate-100'
                      }`}
                    >
                      {maxPick > 1 && (
                        <span
                          aria-hidden="true"
                          className={`w-3.5 h-3.5 rounded-[2px] border inline-flex items-center justify-center shrink-0 transition-colors ${
                            isChecked
                              ? 'bg-pink-500 border-pink-300 text-white'
                              : 'border-slate-600 bg-slate-900/90 text-transparent'
                          }`}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                      <SubroutineIcon className="w-3 h-3 shrink-0 text-cyan-400" />
                      <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
                      {maxPick === 1 && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded-[2px] border border-pink-600/80 bg-pink-950/80 text-pink-200 text-[10px] font-bold">
                          Break
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>

            {maxPick > 1 && (
              <div className="space-y-1.5 pt-0.5">
                <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono">
                  <span className="text-slate-400">
                    {activePicks.length > 0
                      ? `${activePicks.length} of ${maxPick} selected`
                      : `Tap ${minPick === maxPick ? maxPick : `up to ${maxPick}`} above${fullBreakOptionId ? ', or:' : ''}`}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    {freeSlotsLeft > 0 && (
                      <span data-testid="prompt-sub-free-hint" className="text-emerald-300 font-bold">
                        +{freeSlotsLeft} more FREE!
                      </span>
                    )}
                    {activePicks.length > 0 && (
                      <button
                        type="button"
                        data-testid="prompt-sub-clear"
                        onClick={() => setSelectedSubIndices([])}
                        className="text-slate-400 hover:text-white underline"
                      >
                        Clear
                      </button>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="prompt-sub-commit"
                  disabled={!commitOptionId}
                  onClick={() => commitOptionId && answer({ kind: 'effect_choice', optionId: commitOptionId })}
                  className="w-full py-1.5 px-2.5 rounded-[2px] text-xs font-mono font-bold border border-b-2 border-pink-400 bg-pink-800/90 hover:bg-pink-700 text-pink-50 active:translate-y-[1px] active:border-b-[1px] transition-all disabled:opacity-45 disabled:bg-slate-900 disabled:border-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed disabled:active:translate-y-0"
                >
                  {commitLabel}
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {prompt.kind === 'effect_choice' && !trashing && !psiStep && !subBreakPrompt && (() => {
        const showEncounterSubs =
          prompt.side === 'runner' &&
          state.activeRun?.phase === 'encounter_ice' &&
          !!state.activeRun.encounter &&
          /break how many\b.*\bsubroutine/i.test(prompt.message);
        const enc = showEncounterSubs ? state.activeRun!.encounter! : null;
        const encIce = enc ? encounteredIce(state) : null;
        const encSubs = encIce ? iceSubroutines(state, encIce) : [];
        return (
          <>
            {enc && encSubs.length > 0 && (
              <ol data-testid="prompt-subroutine-preview" className="space-y-1 mb-2">
                {encSubs.map((sub, i) => (
                  <li
                    key={i}
                    className={`flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-[2px] border ${
                      enc.broken[i]
                        ? 'border-emerald-800/80 bg-emerald-950/40 text-emerald-400 line-through'
                        : 'border-slate-700 bg-black/40 text-slate-200'
                    }`}
                  >
                    <SubroutineIcon className={`w-3 h-3 shrink-0 ${enc.broken[i] ? 'text-emerald-500/70' : 'text-cyan-400'}`} />
                    <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
                  </li>
                ))}
              </ol>
            )}
            <div className={`flex gap-2 flex-wrap ${docked ? 'justify-start' : 'justify-end'}`}>
              {prompt.options.map(option => {
            // Options that name a card or server on the table light it up like a pick
            const card = findCardAnywhere(state, option.id);
            const server = state.corp.servers[option.id];
            const position = card ? cardPositionLabel(state, card) : null;
            const hasTrashable = trashOptions.includes(option.id);
            const canNormal = seat.can({ type: 'RESOLVE_PROMPT', player: prompt.side, promptId: prompt.id, choice: { kind: 'effect_choice', optionId: option.id } });
            const canWithTrash =
              hasTrashable &&
              seat.can({
                type: 'RESOLVE_PROMPT',
                player: prompt.side,
                promptId: prompt.id,
                choice: trashingChoice(option.id, trashableFor(option.id).map(c => c.instanceId)),
              });
            const autoTrash = !canNormal && canWithTrash;
            const canTrashSplit = canNormal && hasTrashable;
            const btn = (
              <button
                key={option.id}
                className={`${button} ${
                  isCorp
                    ? 'bg-white/[0.06] hover:bg-white/[0.12] border-sky-300/25 hover:border-sky-300/50 text-slate-100'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                } max-w-full text-left ${canTrashSplit ? 'rounded-r-none' : ''}`}
                onClick={() => {
                  hoverPromptTarget(null);
                  hoverPromptServer(null);
                  if (autoTrash) {
                    setTrashingFor({ promptId: prompt.id, optionId: option.id });
                    return;
                  }
                  answer({ kind: 'effect_choice', optionId: option.id });
                }}
                onMouseEnter={() => {
                  if (traceStep) setTraceSpend(Number(option.id) || 0);
                  if (card) hoverPromptTarget({ id: option.id, label: position });
                  else if (server) hoverPromptServer(server.id);
                }}
                onFocus={traceStep ? () => setTraceSpend(Number(option.id) || 0) : undefined}
                onMouseLeave={() => {
                  if (card) hoverPromptTarget(null);
                  else if (server) hoverPromptServer(null);
                }}
              >
                <CardNameText text={option.label} focusable={false} />
                {autoTrash && <span className="text-slate-300 font-normal">{isCorp ? '— trash first…' : '— free MU…'}</span>}
              </button>
            );
            if (!canTrashSplit) return btn;
            return (
              <div key={option.id} className="inline-flex items-stretch">
                {btn}
                <TrashSplitSegment
                  corpTheme={isCorp}
                  title={isCorp ? "Trash cards already there as part of this install; trashed ice doesn't count toward the install cost" : 'Trash installed programs first, to free memory for this one'}
                  onClick={() => {
                    hoverPromptTarget(null);
                    hoverPromptServer(null);
                    setTrashingFor({ promptId: prompt.id, optionId: option.id });
                  }}
                  onMouseEnter={() => {
                    if (server) hoverPromptServer(server.id);
                  }}
                  onMouseLeave={() => {
                    if (server) hoverPromptServer(null);
                  }}
                  testId={`prompt-trash-first-${option.id}`}
                  className={isCorp ? 'border-sky-300/25' : 'border-slate-600'}
                />
              </div>
            );
          })}
            </div>
          </>
        );
      })()}

      {prompt.kind === 'effect_cards' && !trashing && (
        <>
          <div className={docked ? 'flex flex-wrap justify-center gap-2.5 py-1' : 'flex gap-3 overflow-x-auto py-2 mb-4'}>
            {prompt.candidateIds.map(id => {
              const card = findCardAnywhere(state, id);
              // The Runner never sees the face of an unrezzed Corp card it is choosing (Tāo Salonga)
              const secret = !!card && !isCorp && isFacedownCorpCard(state, card);
              const position = card ? cardPositionLabel(state, card) : null;
              // A copy of a name already picked stays in view, dimmed (rules 2.1.5)
              const taken = nameTaken(selected, id);
              return card ? (
                <div
                  key={id}
                  data-testid={taken ? 'prompt-card-name-taken' : undefined}
                  title={taken ? 'A card with this name is already chosen' : undefined}
                  className={`flex flex-col items-center gap-1 shrink-0 transition-opacity ${taken ? 'opacity-40' : ''}`}
                  onMouseEnter={() => hoverPromptTarget({ id, label: position })}
                  onMouseLeave={() => hoverPromptTarget(null)}
                >
                  <CardView
                    card={card}
                    size={cardSize}
                    notInstalled={!isInstalledCard(state, card)}
                    isFaceDown={secret}
                    canPeek={!secret}
                    typeIcons
                    isSelectable={(!isFull || selected.includes(id)) && !taken}
                    isSelected={selected.includes(id)}
                    onClick={() => toggle(id)}
                    onInspect={secret ? undefined : onInspectCard}
                  />
                  {position && (
                    <span
                      data-testid="prompt-card-position"
                      className={`${docked ? 'w-28' : 'w-[var(--card-w)]'} text-center text-[11px] leading-tight font-mono text-slate-400`}
                    >
                      {position}
                    </span>
                  )}
                </div>
              ) : null;
            })}
          </div>
          {!docked && effectCardsFooter && (
            <div className="flex items-center justify-between">
              {effectCardsFooter.status}
              {effectCardsFooter.confirm}
            </div>
          )}
        </>
      )}

      {accessTrashData && (
        <>
          <div className={`flex ${docked ? 'items-start gap-3' : 'items-center gap-4 mb-4'}`}>
            {accessTrashData.card && (
              <CardView card={accessTrashData.card} size={cardSize} typeIcons onInspect={onInspectCard} />
            )}
            {accessTrashData.justLooking ? (
              accessTrashData.card && <div className="text-xs font-bold text-slate-100">{cardDef(accessTrashData.card).title}</div>
            ) : (
              <div className="text-xs text-slate-300 leading-relaxed min-w-0">
                {accessTrashData.card && <div className="font-bold text-slate-100 mb-1">{cardDef(accessTrashData.card).title}</div>}
                {accessTrashData.trashCost !== null && (
                  <>
                    Trash cost: <span className="text-red-300 font-bold"><Credits amount={accessTrashData.trashCost} /></span> ·{' '}
                  </>
                )}
                You have <span className="text-amber-300 font-bold"><Credits amount={accessTrashData.canPay} /></span>
                {accessTrashData.canPay !== state.runner.credits && (
                  <span className="text-slate-400"> ({state.runner.credits} in your pool, the rest from run or hosted credits)</span>
                )}
              </div>
            )}
          </div>
          {!docked && (
            <div className="flex gap-2 justify-end flex-wrap">
              {accessTrashData.actions}
            </div>
          )}
        </>
      )}

      {!docked && cancelButton && (
        <div className="flex justify-end mt-3 pt-3 border-t border-slate-800">
          {cancelButton}
        </div>
      )}
    </>
  );

  if (docked) {
    const hasFooter = !!(effectCardsFooter || accessTrashData || cancelButton);
    return (
      <div
        data-testid="prompt-panel"
        className={`min-h-0 flex flex-col ${
          isCorp
            ? `corp-glass-panel border ${accent} rounded-[12px] font-corp`
            : `bg-[#090d15] border-2 ${accent} rounded-[2px] font-mono`
        } shadow-2xl overflow-hidden ${className}`}
      >
        {!embeddedInSheet && runContext && (() => {
          const enc = state.activeRun?.encounter;
          const ice = enc ? encounteredIce(state) : null;
          const visibleIce = ice && (ice.isRezzed || ice.faceUp) ? ice : null;
          const totalSubs = enc ? enc.broken.length : 0;
          const unbrokenSubs = enc ? enc.broken.filter(b => !b).length : 0;
          const pools = runCreditPools(state);
          const runnerSpendable = pools.runner?.total ?? availableCredits(state, 'runner');
          const showSubRow = Boolean(visibleIce || pools.runner);
          return (
            <div className="px-3 py-1 bg-[#140a16] border-b border-pink-900/50 flex flex-col gap-0.5 text-[11px] font-mono shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-cyber font-bold text-cyber-neonPink tracking-wider truncate">
                  RUN // {runContext.serverName.toUpperCase()}
                </span>
                <span className="text-slate-400 uppercase tracking-wider shrink-0">
                  {runContext.phase.replace(/_/g, ' ')}
                </span>
              </div>
              {showSubRow && (
                <div
                  data-testid="prompt-run-encounter-strip"
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] text-slate-300 border-t border-pink-900/35 pt-0.5"
                >
                  {visibleIce ? (
                    <span className="truncate">
                      <span className="text-pink-300 font-semibold">{cardDef(visibleIce).title}</span>{' '}
                      <span className="text-cyan-300 font-bold">STR {iceStrength(state, visibleIce)}</span>
                      {totalSubs > 0 && (
                        <span className={unbrokenSubs === 0 ? 'text-emerald-400' : 'text-amber-300'}>
                          {' · '}
                          {unbrokenSubs === 0 ? 'All broken ✓' : `${unbrokenSubs}/${totalSubs} unbroken`}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-slate-400">Run credits active</span>
                  )}
                  <span className="shrink-0 text-amber-300 font-semibold">
                    Spendable: <Credits amount={runnerSpendable} />
                  </span>
                </div>
              )}
            </div>
          );
        })()}
        {!embeddedInSheet && (
          <div
            className={`px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0 ${
              isCorp ? 'border-sky-300/15 bg-white/[0.03]' : 'border-slate-800 bg-[#0c121d]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className={`h-2 w-2 rounded-full shrink-0 ${isCorp ? 'bg-sky-400' : 'bg-pink-400'}`} />
              {titleLabel}
            </div>
            {onToggleDock && (
              <button
                type="button"
                onClick={onToggleDock}
                data-testid="prompt-panel-popout"
                title="Pop out into floating window"
                aria-label="Pop out decision panel"
                className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white border transition-colors ${
                  isCorp
                    ? 'rounded-[7px] font-corp bg-white/[0.05] hover:bg-white/[0.1] border-sky-300/25'
                    : 'rounded-[2px] font-mono bg-slate-900 hover:bg-slate-800 border-slate-700'
                }`}
              >
                <ExternalLink className="w-3 h-3" /> Pop out
              </button>
            )}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3">
          {promptContent}
        </div>

        {hasFooter && (
          <div
            className={`p-2 border-t flex flex-wrap items-center justify-between gap-2 shrink-0 ${
              isCorp ? 'border-sky-300/15 bg-white/[0.02]' : 'border-slate-800 bg-[#070a11]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {effectCardsFooter?.status}
              {cancelButton}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5 ml-auto">
              {effectCardsFooter?.confirm}
              {accessTrashData?.actions}
            </div>
          </div>
        )}
      </div>
    );
  }

  const hasCardRow = prompt.kind === 'mulligan' || prompt.kind === 'discard' || prompt.kind === 'effect_cards';

  return (
    <FloatingPanel
      key={prompt.id}
      testId="prompt-panel"
      corpTheme={isCorp}
      accentClass={isCorp ? 'border-sky-400/45 shadow-sky-950/50' : accent}
      dotClass={isCorp ? 'bg-sky-400' : 'bg-pink-400'}
      defaultPlacement="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      minimizedPlacement="left-1/2 top-20 -translate-x-1/2"
      widthClass={hasCardRow ? 'w-[clamp(44rem,calc(var(--card-w)*5.6+5rem),82rem)]' : 'w-[56rem]'}
      minimizedLabel={`Decision waiting: ${prompt.message}`}
      headerActions={
        onToggleDock ? (
          <button
            type="button"
            onClick={onToggleDock}
            data-testid="prompt-panel-dock"
            title="Dock decision panel back into sidebar"
            aria-label="Dock decision panel"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-white border shrink-0 ${
              isCorp
                ? 'rounded-[7px] font-corp bg-white/[0.05] hover:bg-white/[0.1] border-sky-300/25'
                : 'rounded-[2px] font-mono hover:bg-slate-800 border-slate-700/80'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" /> Dock
          </button>
        ) : undefined
      }
      title={titleLabel}
    >
      <div className="prompt-card-scope">{promptContent}</div>
    </FloatingPanel>
  );
};


/** A Psi Game bid (rules 10.14): the viewer's 0/1/2 chips and the other side's chip, face down. */
const PsiBidPicker: React.FC<{ prompt: Extract<Prompt, { kind: 'effect_choice' }>; onBid: (optionId: string) => void }> = ({ prompt, onBid }) => {
  const corpBids = prompt.side === 'corp';
  return (
    <div className="mb-1 flex flex-wrap items-end justify-center gap-8 font-mono" data-testid="psi-bid-picker">
      <div className="flex flex-col items-center gap-1.5">
        <span className="text-[11px] text-slate-400">YOUR BID</span>
        <div className="flex gap-2.5">
          {[0, 1, 2].map(n => {
            const option = prompt.options.find(o => o.id === String(n));
            return (
              <button
                key={n}
                type="button"
                disabled={!option}
                aria-label={option ? `Bid ${n} credits` : `Bid ${n} credits (not enough credits)`}
                title={option ? `Bid ${n} credits` : 'Not enough credits'}
                data-testid={`psi-bid-${n}`}
                onClick={() => option && onBid(option.id)}
                className="rounded-full disabled:opacity-35 disabled:cursor-not-allowed enabled:hover:-translate-y-0.5 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300"
              >
                <PsiChip value={n} tone={option ? 'psi' : 'idle'} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <span className="text-[11px] text-slate-400">{corpBids ? 'RUNNER' : 'CORP'}</span>
        <PsiChip faceDown className={corpBids ? 'opacity-60' : ''} />
        <span className="text-[11px] text-slate-500">{corpBids ? 'bids after you' : 'sealed'}</span>
      </div>
    </div>
  );
};
