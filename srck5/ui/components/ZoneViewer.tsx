import React from 'react';
import { createPortal } from 'react-dom';
import { CardInstance, SideCode } from '../../core/types/card';
import { GameState } from '../../core/types/state';
import { RdKnownCard, cardDef, knownInHandMarked, knownInRd } from '../../core';
import { CardView } from './CardView';
import { X } from 'lucide-react';
import { Viewer, canSeeRunnerSecrets } from '../viewer';
import { useFocusTrap } from '../useFocusTrap';

interface ZoneGroup {
  label: string;
  cards: CardInstance[];
  /** Face-down cards (Archives): shown only when the viewer may peek. */
  faceDown?: boolean;
  /** A line under the group label. */
  note?: string;
  /** A line under each card, matching `cards` by index. */
  captions?: string[];
}

export type ZoneId =
  | 'archives'
  | 'heap'
  | 'rd'
  | 'stack'
  | 'corp-score'
  | 'runner-score'
  | 'corp-removed'
  | 'runner-removed'
  | 'known-hq'
  | 'known-grip';

/** Cards removed from the game belonging to one side, filtered from the shared core pile. */
export function removedCardsForSide(state: GameState, side: SideCode): CardInstance[] {
  return state.removedFromGame.filter(card => cardDef(card).side_code === side);
}


/**
 * The cards seen in a hand, as stand-ins showing only their names (so the list never points at a real card that may
 * have left the hand unseen), in two groups: known (surely still there) and seen (may have left; knownInHandMarked).
 */
function knownGroups(state: GameState, owner: SideCode): ZoneGroup[] {
  const hand = owner === 'corp' ? 'HQ' : 'the grip';
  const marked = knownInHandMarked(state, owner);
  const stand = (sure: boolean): CardInstance[] =>
    marked.flatMap((k, i) => (k.sure === sure ? [{ instanceId: `known-${owner}-${i}`, cardCode: k.code, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] }] : []));
  const groups: ZoneGroup[] = [
    { label: 'Known', note: `Surely still in ${hand}.`, cards: stand(true) },
    { label: 'Seen', note: `Seen in ${hand}, but a card left it unseen since (installed facedown, shuffled away) and could have been one of these.`, cards: stand(false) },
  ];
  return groups.filter(g => g.cards.length > 0);
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** Where in R&D the Runner thinks a seen card is, e.g. "Top card", "Somewhere in the top 3 · may have been drawn". */
function rdCaption(e: RdKnownCard, deckSize: number): string {
  const place =
    e.lo === e.hi
      ? e.lo === 0
        ? 'Top card'
        : e.lo === deckSize - 1
          ? 'Bottom card'
          : `${ordinal(e.lo + 1)} from the top`
      : e.lo === 0
        ? `Somewhere in the top ${e.hi + 1}`
        : `${ordinal(e.lo + 1)} to ${ordinal(e.hi + 1)} from the top`;
  return e.left === 'hq' ? `${place}, or drawn` : e.left === 'other' ? `${place}, or gone from R&D` : place;
}

const RD_NOTE = 'Cards the Runner accessed or looked at in R&D, until they are drawn, moved or R&D is shuffled. Cards the Corp rearranged in secret could be anywhere among them.';

/** The cards the Runner remembers in R&D, by name only, with where each one is. */
function rdSeenGroup(state: GameState): ZoneGroup {
  const known = knownInRd(state);
  return {
    label: 'Seen by the Runner',
    note: RD_NOTE,
    cards: known.map((k, i) => ({ instanceId: `known-rd-${i}`, cardCode: k.code, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] })),
    captions: known.map(k => rdCaption(k, state.corp.rd.length)),
  };
}

/** The title and card groups shown when browsing a zone. */
export function zoneContents(zone: ZoneId, state: GameState, viewer?: Viewer): { title: string; groups: ZoneGroup[] } {
  switch (zone) {
    case 'archives':
      return {
        title: 'ARCHIVES',
        groups: [
          { label: 'Face up', cards: state.corp.archives.faceUp },
          { label: 'Face down', cards: state.corp.archives.faceDown, faceDown: true },
        ],
      };
    // Decks list the top card first (index 0 is the top)
    case 'rd': {
      // During play only what the Runner remembers (for viewers who may see Runner secrets); once the game is over, the whole deck (rules 1.7.1)
      const showSeen = viewer ? canSeeRunnerSecrets(viewer) : true;
      const seenGroup = showSeen ? [rdSeenGroup(state)] : [];
      return {
        title: 'R&D',
        groups: state.winner ? [{ label: 'Top to bottom', cards: state.corp.rd, faceDown: true }, ...seenGroup] : seenGroup,
      };
    }
    case 'stack':
      return { title: 'STACK', groups: [{ label: 'Top to bottom', cards: state.runner.stack, faceDown: true }] };
    case 'heap':
      return { title: 'HEAP', groups: [{ label: 'Heap', cards: state.runner.heap }] };
    case 'corp-score':
      return { title: 'CORP SCORE AREA', groups: [{ label: 'Scored agendas', cards: state.corp.scoreArea }] };
    case 'runner-score':
      return { title: 'RUNNER SCORE AREA', groups: [{ label: 'Stolen agendas', cards: state.runner.scoreArea }] };
    case 'corp-removed':
      return {
        title: 'CORP REMOVED FROM GAME',
        groups: [{ label: 'Removed Corp cards', cards: removedCardsForSide(state, 'corp') }],
      };
    case 'runner-removed':
      return {
        title: 'RUNNER REMOVED FROM GAME',
        groups: [{ label: 'Removed Runner cards', cards: removedCardsForSide(state, 'runner') }],
      };
    // Cards seen in the opponent's hand (rules 1.21.3): remembered by name, they stay facedown there
    case 'known-hq':
      return { title: 'KNOWN AND SEEN IN HQ', groups: knownGroups(state, 'corp') };
    case 'known-grip':
      return { title: 'KNOWN AND SEEN IN GRIP', groups: knownGroups(state, 'runner') };
  }
}

interface ZoneViewerProps {
  title: string;
  groups: ZoneGroup[];
  /** May the viewer look at face-down cards in these groups? */
  canPeek: boolean;
  onClose: () => void;
  onInspect?: (card: CardInstance) => void;
  /** Chrome theme: Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}

/** A browsable pile: Archives, Heap, score areas, cards removed from the game. */
export const ZoneViewer: React.FC<ZoneViewerProps> = ({
  title,
  groups,
  canPeek,
  onClose,
  onInspect,
  themeSide = 'runner',
}) => {
  const isCorpTheme = themeSide === 'corp';
  const titleId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-x-0 bottom-0 top-[calc(env(safe-area-inset-top)+3rem)] z-[55] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      data-testid="zone-viewer"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={e => e.stopPropagation()}
        className={`prompt-card-scope w-full max-w-7xl max-h-full overflow-y-auto border p-5 shadow-2xl text-slate-100 ${
          isCorpTheme
            ? 'corp-glass-panel border-sky-300/30 rounded-[12px] font-corp'
            : 'bg-[#090d15] border-slate-700 rounded-[2px] font-mono'
        }`}
      >
        <div className="flex items-center justify-between mb-4">
          <h3
            id={titleId}
            className={
              isCorpTheme
                ? 'font-corp font-semibold text-base text-slate-100'
                : 'font-cyber font-bold tracking-wider text-sm'
            }
          >
            {title}
          </h3>
          <button
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className={
              isCorpTheme
                ? 'p-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-sky-300/20 text-slate-300 hover:text-white transition-colors'
                : 'p-1.5 rounded-[2px] bg-slate-900 hover:bg-slate-800 border border-slate-700 border-b-2 border-b-slate-600 text-slate-400 hover:text-white active:translate-y-[1px] active:border-b-[1px]'
            }
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {groups.map(group => (
          <section key={group.label} className="mb-4 last:mb-0">
            <div
              className={`mb-2 ${
                isCorpTheme
                  ? 'text-xs font-semibold text-sky-300/85'
                  : 'text-[12px] uppercase tracking-wider text-slate-500'
              }`}
            >
              {group.label} ({group.cards.length})
            </div>
            {group.note && <p className="text-xs text-slate-400 mb-2">{group.note}</p>}
            {group.cards.length === 0 ? (
              <p className="text-xs text-slate-400 italic">Empty</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {group.cards.map((card, i) => (
                  <div key={card.instanceId} className="flex flex-col items-center gap-1">
                    <CardView
                      card={card}
                      size="fit"
                      notInstalled
                      isFaceDown={group.faceDown}
                      canPeek={!group.faceDown || canPeek}
                      typeIcons
                      onInspect={!group.faceDown || canPeek ? onInspect : undefined}
                    />
                    {group.captions?.[i] && <span className="max-w-[var(--card-w)] text-center text-[11px] text-slate-400 leading-tight">{group.captions[i]}</span>}
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>,
    document.body
  );
};
