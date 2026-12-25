import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { DeckList, testPoolOf } from '../../data/decks';
import type { DeckSummary } from '../deckPickerUtils';

const linkClass =
  'min-h-[40px] text-xs md:text-sm text-slate-400 hover:text-white underline underline-offset-4 decoration-slate-700 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';

/** A text button that opens a short menu; it closes on a pick, a click elsewhere or Escape. `phoneEdge` keeps it on a phone's screen. */
const PopMenu: React.FC<{ label: string; ariaLabel: string; testId: string; phoneEdge: string; children: React.ReactNode }> = ({ label, ariaLabel, testId, phoneEdge, children }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button type="button" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen(o => !o)} data-testid={testId} className={linkClass}>
        {label}
      </button>
      <div
        hidden={!open}
        onClick={() => setOpen(false)}
        className={`absolute z-20 ${phoneEdge} md:right-auto md:left-0 top-full w-max p-1 rounded-[3px] border border-slate-600 bg-[#0b111a] shadow-xl`}
      >
        {children}
      </div>
    </div>
  );
};

interface DeckSlotProps {
  side: SideCode;
  /** Who plays it: "You play Runner", "Computer plays Corp". */
  title: string;
  summary: DeckSummary;
  /** Phones show one side's list at a time: this is the side shown. */
  active: boolean;
  /** Bring the side's list up, at this deck. */
  onShow: () => void;
  /** Online: the game's format, and the deck's problems in it. */
  online?: { format: FormatId; problems: string[] };
  canRandomize: boolean;
  onRandom: () => void;
  isHidden: boolean;
  canHide: boolean;
  onView: (deck: DeckList) => void;
  onEdit: (deck: DeckList) => void;
  onCopy: (deck: DeckList) => void;
  onDelete: (deck: DeckList) => void;
  onHide: (deck: DeckList) => void;
  onRestore: (id: string) => void;
}

/** One side's chosen deck, above the lists: its identity art, name and tags, and what can be done with it. */
export const DeckSlot: React.FC<DeckSlotProps> = ({
  side,
  title,
  summary: s,
  active,
  onShow,
  online,
  canRandomize,
  onRandom,
  isHidden,
  canHide,
  onView,
  onEdit,
  onCopy,
  onDelete,
  onHide,
  onRestore,
}) => {
  const { deck } = s;
  const pool = testPoolOf(deck);
  const leftOut = deck.missing?.reduce((n, m) => n + m.count, 0) ?? 0;
  const problems = online ? online.problems : s.problems;
  const warning = (text: string, title: string, testId: string) => (
    <span className="flex items-center gap-1 text-[12px] text-amber-400" title={title} data-testid={testId}>
      <AlertTriangle className="w-3 h-3 shrink-0" /> <span className="truncate">{text}</span>
    </span>
  );
  const menuItem = (label: string, onClick: () => void, testId: string) => (
    <button type="button" onClick={onClick} data-testid={testId} className="block w-full min-h-[40px] px-2.5 text-left text-sm text-slate-200 hover:bg-slate-800 rounded-[2px]">
      {label}
    </button>
  );
  const sideColor = side === 'corp' ? 'text-cyan-400' : 'text-pink-400';
  const activeBorder = side === 'corp' ? 'max-md:border-cyan-400' : 'max-md:border-pink-400';

  return (
    <section className="min-w-0 flex flex-col" data-testid={`selected-${side}`}>
      <div
        className={`relative flex-1 flex flex-col md:flex-row md:items-center gap-1.5 md:gap-5 pb-2 md:p-3.5 rounded-[3px] border border-slate-700 bg-[#080d14] hover:border-slate-500 overflow-hidden ${active ? activeBorder : ''}`}
      >
        <img
          src={getCardImageUrl(s.identityCode)}
          alt=""
          className="w-full h-[72px] md:w-[200px] md:h-[150px] shrink-0 object-cover object-[50%_24%] md:rounded-[2px] bg-slate-900"
        />
        <div className="min-w-0 max-w-full max-md:px-2 flex flex-col gap-1">
          <h2 className={`font-mono font-bold text-xs md:text-sm whitespace-nowrap ${sideColor}`}>{title}</h2>
          <p className="text-sm md:text-lg md:leading-snug font-bold text-slate-100 max-md:truncate md:line-clamp-2" title={deck.name} data-testid={`selected-name-${side}`}>
            {deck.name}
          </p>
          {deck.name !== deck.identity && <p className="max-md:hidden text-[13px] text-slate-400 truncate">{deck.identity}</p>}
          <p className="text-[12px] text-slate-400 flex flex-wrap gap-x-3">
            {online && problems.length === 0 ? (
              <span className="text-emerald-400" data-testid={`online-legal-${deck.id}`}>
                Legal in {getFormat(online.format).name}
              </span>
            ) : (
              s.displayFormats.map((f, i) => (
                <span
                  key={f}
                  title={f === 'casual' && s.casualReason ? `Casual only: ${s.casualReason}` : (getFormat(f).banList?.name ?? getFormat(f).description)}
                  data-testid={i === 0 ? `format-${deck.id}` : `format-${deck.id}-${f}`}
                  data-format={f}
                >
                  {getFormat(f).name}
                </span>
              ))
            )}
            {pool && (
              <span
                className="max-md:hidden"
                title={pool === 'startup' ? 'One of the Startup decks our AI test games play' : 'One of the decks our AI test games play'}
                data-testid={`test-deck-${deck.id}`}
              >
                {pool === 'startup' ? 'Startup test deck' : 'Test deck'}
              </span>
            )}
          </p>
          {problems.length > 0 &&
            warning(online ? `Not legal in ${getFormat(online.format).name}` : problems[0], problems.join('\n'), `deck-problem-${side}`)}
          {leftOut > 0 &&
            warning(
              `${leftOut} cards left out`,
              `Not fully playable: the import left out cards this game doesn't have:\n${deck.missing!.map(m => `${m.count}x ${m.title}${m.set ? ` (${m.set})` : ''}`).join('\n')}`,
              `incomplete-${side}`,
            )}
        </div>
        <button
          type="button"
          onClick={onShow}
          aria-pressed={active}
          aria-label={`${title}: ${deck.name}. Show it in the list`}
          data-testid={`side-tab-${side}`}
          className="absolute inset-0 rounded-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
        />
      </div>
      <div className="flex items-center justify-between md:justify-start md:gap-5 px-2 md:px-3.5">
        <button
          type="button"
          onClick={onRandom}
          disabled={!canRandomize}
          title="Pick a random legal deck from the list (never a starter deck)"
          data-testid={`random-${side}-deck`}
          className={linkClass}
        >
          Random
        </button>
        <button type="button" onClick={() => onView(deck)} data-testid={`view-selected-${side}`} className={linkClass}>
          View list
        </button>
        <PopMenu label="More" ariaLabel={`More for ${deck.name}`} testId={`more-${side}`} phoneEdge={side === 'corp' ? '-right-6' : 'right-0'}>
          {menuItem('Copy to a new deck', () => onCopy(deck), `copy-${deck.id}`)}
          {deck.source === 'custom' ? (
            <>
              {menuItem('Edit deck', () => onEdit(deck), `edit-${deck.id}`)}
              {menuItem('Delete deck', () => onDelete(deck), `delete-${deck.id}`)}
            </>
          ) : isHidden ? (
            menuItem('Restore to the list', () => onRestore(deck.id), `restore-${deck.id}`)
          ) : (
            canHide && menuItem('Hide from the list', () => onHide(deck), `hide-${deck.id}`)
          )}
        </PopMenu>
      </div>
    </section>
  );
};
