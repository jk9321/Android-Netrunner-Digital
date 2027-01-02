import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Eye, MoreHorizontal, Shuffle } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { DeckList, testPoolOf } from '../../data/decks';
import { DeckSummary, factionGlyphUrl } from '../deckPickerUtils';

const slotActionClass = (isCorp: boolean) =>
  isCorp
    ? 'min-h-[34px] px-2 md:px-2.5 rounded-[7px] border border-sky-300/20 bg-white/[0.035] hover:bg-white/[0.08] hover:border-sky-300/45 text-xs font-corp font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
    : 'min-h-[34px] px-2 md:px-2.5 rounded-[2px] border border-slate-700/90 bg-[#0b0f17] hover:bg-[#16121d] hover:border-pink-400/55 text-xs font-mono text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

/** A compact button that opens a short menu; it closes on a pick, a click elsewhere or Escape. `phoneEdge` keeps it on a phone's screen. */
const PopMenu: React.FC<{
  label: string;
  hideLabelOnPhone?: boolean;
  icon: React.ReactNode;
  ariaLabel: string;
  testId: string;
  phoneEdge: string;
  isCorp: boolean;
  children: React.ReactNode;
}> = ({ label, hideLabelOnPhone = false, icon, ariaLabel, testId, phoneEdge, isCorp, children }) => {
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
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={label}
        onClick={() => setOpen(o => !o)}
        data-testid={testId}
        className={`${slotActionClass(isCorp)} ${hideLabelOnPhone ? 'max-md:w-[34px] max-md:px-0' : ''}`}
      >
        {icon}
        <span className={hideLabelOnPhone ? 'max-md:hidden' : undefined}>{label}</span>
      </button>
      <div
        hidden={!open}
        onClick={() => setOpen(false)}
        className={`absolute z-20 ${phoneEdge} md:right-auto md:left-0 top-full mt-1 w-max p-1 border shadow-xl ${
          isCorp
            ? 'corp-glass-panel border-sky-300/30 rounded-[9px] font-corp'
            : 'bg-[#0b111a] border-slate-600 rounded-[2px] font-mono'
        }`}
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
  /** Whether this slot belongs to the human player (stronger active console rim in vs-AI mode). */
  highlighted?: boolean;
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

/** One side's chosen deck, above the lists: its identity art, official NSG faction crest, name and tags, and what can be done with it. */
export const DeckSlot: React.FC<DeckSlotProps> = ({
  side,
  title,
  summary: s,
  active,
  highlighted = true,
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
  const isCorp = side === 'corp';
  const glyphUrl = factionGlyphUrl(s.faction);
  const pool = testPoolOf(deck);
  const leftOut = deck.missing?.reduce((n, m) => n + m.count, 0) ?? 0;
  const problems = online ? online.problems : s.problems;
  const warning = (text: string, title: string, testId: string) => (
    <span className="flex items-center gap-1 text-[12px] text-amber-400" title={title} data-testid={testId}>
      <AlertTriangle className="w-3 h-3 shrink-0" /> <span className="truncate">{text}</span>
    </span>
  );
  const menuItem = (label: string, onClick: () => void, testId: string) => (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`block w-full min-h-[38px] px-2.5 text-left text-sm text-slate-200 transition-colors ${
        isCorp ? 'hover:bg-white/[0.08] rounded-[6px]' : 'hover:bg-slate-800 rounded-[2px]'
      }`}
    >
      {label}
    </button>
  );

  const shellClass = isCorp
    ? `corp-glass-panel rounded-[12px] border font-corp ${
        highlighted
          ? 'border-sky-300/55 shadow-[0_0_22px_rgba(56,189,248,0.10)]'
          : 'border-sky-300/20 opacity-90 hover:border-sky-300/35'
      }`
    : `picker-runner-slot rounded-[2px] border font-mono ${
        highlighted
          ? 'border-pink-400/65 shadow-[0_0_22px_rgba(255,0,60,0.10)]'
          : 'border-pink-400/25 opacity-90 hover:border-pink-400/45'
      }`;
  const activeBorder = isCorp ? 'max-md:border-cyan-400' : 'max-md:border-pink-400';
  const roleClass = isCorp
    ? highlighted
      ? 'text-cyan-300'
      : 'text-slate-400'
    : highlighted
      ? 'text-pink-300'
      : 'text-slate-400';

  return (
    <section className="min-w-0 row-span-2 grid grid-rows-subgrid" data-testid={`selected-${side}`}>
      <div
        className={`relative flex flex-col md:flex-row md:items-center gap-2 md:gap-5 pb-2.5 md:p-3.5 overflow-hidden transition-all duration-200 ${shellClass} ${active ? activeBorder : ''}`}
      >
        {isCorp ? (
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-[2px] ${
              highlighted ? 'bg-gradient-to-r from-cyan-400 via-sky-400/70 to-transparent' : 'bg-sky-300/15'
            }`}
          />
        ) : (
          <span
            aria-hidden="true"
            className={`absolute inset-y-0 left-0 w-[3px] ${highlighted ? 'bg-pink-400' : 'bg-pink-400/25'}`}
          />
        )}
        {glyphUrl && (
          <img
            src={glyphUrl}
            alt=""
            aria-hidden="true"
            data-testid={`faction-crest-${side}`}
            className="pointer-events-none select-none z-10 absolute top-2 right-2 md:top-3 md:right-3 w-7 h-7 md:w-9 md:h-9 object-contain opacity-90 max-md:bg-black/55 max-md:p-1 max-md:rounded-[6px] drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
          />
        )}
        <img
          src={getCardImageUrl(s.identityCode)}
          alt=""
          data-entrance-art={side}
          className={`w-full h-[72px] md:w-[196px] md:h-[146px] shrink-0 object-cover object-[50%_24%] bg-slate-900 border border-white/10 ${
            isCorp ? 'md:rounded-[6px]' : 'md:rounded-[2px]'
          }`}
        />
        <div className="min-w-0 flex-1 max-w-full max-md:px-2.5 md:pr-11 flex flex-col gap-1">
          <h2 className={`${isCorp ? 'font-corp font-semibold' : 'font-mono font-bold'} text-xs md:text-sm whitespace-nowrap ${roleClass}`}>
            {title}
          </h2>
          <p
            className={`text-sm md:text-lg md:leading-snug text-slate-50 max-md:truncate md:line-clamp-2 ${
              isCorp ? 'font-corp font-semibold' : 'font-mono font-bold'
            }`}
            title={deck.name}
            data-testid={`selected-name-${side}`}
          >
            {deck.name}
          </p>
          {deck.name !== deck.identity && <p className="max-md:hidden text-xs text-slate-400 truncate">{deck.identity}</p>}
          <p className="text-[12px] text-slate-400 flex flex-wrap items-center gap-1.5 pt-0.5">
            {online && problems.length === 0 ? (
              <span className="text-emerald-400" data-testid={`online-legal-${deck.id}`}>
                Legal in {getFormat(online.format).name}
              </span>
            ) : (
              s.displayFormats.map((f, i) => (
                <span
                  key={f}
                  title={f === 'casual' && s.casualReason ? `Casual only: ${s.casualReason}` : (getFormat(f).banList?.name ?? getFormat(f).description)}
                  className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium border border-slate-700/90 bg-white/[0.04] text-slate-300 ${
                    isCorp ? 'rounded-[5px]' : 'rounded-[2px]'
                  }`}
                  data-testid={i === 0 ? `format-${deck.id}` : `format-${deck.id}-${f}`}
                  data-format={f}
                >
                  {getFormat(f).name}
                </span>
              ))
            )}
            {pool && (
              <span
                className="max-md:hidden text-[11px] text-slate-500 ml-0.5"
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
          className={`absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white ${
            isCorp ? 'rounded-[12px]' : 'rounded-[2px]'
          }`}
        />
      </div>
      <div className="flex flex-nowrap md:flex-wrap items-center gap-1.5 md:gap-2 px-0.5">
        <button
          type="button"
          onClick={onRandom}
          disabled={!canRandomize}
          aria-label={`Random ${isCorp ? 'Corp' : 'Runner'} deck`}
          title="Pick a random legal deck from the list (never a starter deck)"
          data-testid={`random-${side}-deck`}
          className={`${slotActionClass(isCorp)} max-md:w-[34px] max-md:px-0 shrink-0`}
        >
          <Shuffle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="max-md:hidden">Random</span>
        </button>
        <button
          type="button"
          onClick={() => onView(deck)}
          data-testid={`view-selected-${side}`}
          className={`${slotActionClass(isCorp)} max-md:flex-1 max-md:min-w-0`}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="md:hidden">List</span>
          <span className="max-md:hidden">View list</span>
        </button>
        <PopMenu
          label="More"
          hideLabelOnPhone
          icon={<MoreHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          ariaLabel={`More for ${deck.name}`}
          testId={`more-${side}`}
          phoneEdge="right-0"
          isCorp={isCorp}
        >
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
