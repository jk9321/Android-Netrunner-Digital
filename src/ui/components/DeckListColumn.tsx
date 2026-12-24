import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Dices, Eye, EyeOff, Pencil, Plus, RotateCcw, Search, SlidersHorizontal, Star, Trash2, X } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { DeckList, pickRandomDeck, randomDeckPool, testPoolOf } from '../../data/decks';
import { ColumnOpts, DECK_SHOWS, DeckSummary, FACTIONS, SideFilter, filterDecks, inFormat, matchesDeckQuery, scrollDeckIntoView } from '../deckPickerUtils';

interface DeckListColumnProps {
  side: SideCode;
  className?: string;
  /** False when phones show the side and its deck on tabs above the list instead. */
  headingOnPhone?: boolean;
  selected: string;
  onSelect: (id: string) => void;
  opts?: ColumnOpts;
  summaries: DeckSummary[];
  /** Only decks of this format are listed (and picked by Random); null lists all. */
  format?: FormatId | null;
  /** The side's own filters, for long lists; left out, the column has no filter controls. */
  filter?: SideFilter;
  onFilter?: (filter: SideFilter) => void;
  onClearFilters?: () => void;
  /** Decks last played, newest first. */
  recent?: string[];
  favorites: string[];
  hidden: string[];
  showHidden: boolean;
  onToggleShowHidden: () => void;
  listedDecks: (side: SideCode, selected: string, includeHidden: boolean) => DeckSummary[];
  onToggleFavorite: (id: string) => void;
  onViewDeck: (deck: DeckList) => void;
  onEditDeck: (deck: DeckList) => void;
  onNewDeck: (side: SideCode) => void;
  onCopyDeck: (deck: DeckList) => void;
  onDeleteDeck: (deck: DeckList) => void;
  onHideDeck: (deck: DeckList) => void;
  onRestoreDeck: (id: string) => void;
  onRememberScroll: () => void;
  onScrollList: (side: SideCode, scrollTop: number) => void;
}

/** One side's deck picker column: heading, search box, Random/New buttons, hidden toggle, and selectable deck cards. */
export const DeckListColumn: React.FC<DeckListColumnProps> = ({
  side,
  className = '',
  headingOnPhone = true,
  selected,
  onSelect,
  opts = {},
  summaries,
  format = null,
  filter,
  onFilter,
  onClearFilters,
  recent = [],
  favorites,
  hidden,
  showHidden,
  onToggleShowHidden,
  listedDecks,
  onToggleFavorite,
  onViewDeck,
  onEditDeck,
  onNewDeck,
  onCopyDeck,
  onDeleteDeck,
  onHideDeck,
  onRestoreDeck,
  onRememberScroll,
  onScrollList,
}) => {
  const [query, setQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const accent = side === 'corp' ? 'cyan' : 'pink';
  const onlineProblems = (id: string) => opts.online?.problems.get(id) ?? [];
  const hiddenCount = summaries.filter(s => s.deck.side === side && hidden.includes(s.deck.id)).length;
  const trimmedQuery = query.trim();
  // Format and search first, so the filter buttons can count what each would leave
  const searched = listedDecks(side, selected, showHidden).filter(
    s => (!format || inFormat(s, format)) && matchesDeckQuery(s.deck, trimmedQuery, s.displayFormats),
  );
  const filtered = filter ? filterDecks(searched, filter, { starred: favorites, recent }) : searched;
  // Random picks from what is listed, but never a hidden deck or one illegal in the chosen online format
  const randomDecks = filtered.map(s => s.deck).filter(d => !hidden.includes(d.id) && onlineProblems(d.id).length === 0);
  const canRandomize = randomDeckPool(randomDecks, side).some(d => d.id !== selected);
  const sideFilters = filter ? Number(filter.show !== 'all') + Number(filter.faction !== null) : 0;
  const isFiltered = sideFilters > 0 || format !== null || trimmedQuery !== '';
  const selectedName = summaries.find(s => s.deck.id === selected)?.deck.name;

  const filterButton = (key: string, on: boolean, onClick: () => void, children: React.ReactNode) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={`filter-${side}-${key}`}
      className={`px-2.5 py-1.5 rounded-[2px] border text-xs font-bold inline-flex items-center gap-1.5 ${
        on ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
      }`}
    >
      {children}
    </button>
  );

  const iconButton = (label: string, icon: React.ReactNode, onClick: () => void, testId: string, active = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid={testId}
      onClick={e => {
        e.stopPropagation();
        onRememberScroll();
        onClick();
      }}
      aria-pressed={active || undefined}
      className={`p-2.5 md:p-1.5 rounded-md hover:bg-slate-800 active:bg-slate-700 cursor-pointer ${active ? 'text-amber-300 hover:text-amber-200' : 'text-slate-400 hover:text-white'}`}
    >
      {icon}
    </button>
  );

  return (
    <section className={`flex-1 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className={`font-cyber font-bold text-sm tracking-wider shrink-0 ${side === 'corp' ? 'text-cyan-400' : 'text-pink-400'}${headingOnPhone ? '' : ' max-md:hidden'}`}>
          {opts.title ?? (side === 'corp' ? 'CORP DECK' : 'RUNNER DECK')}
        </h2>
        {filter && selectedName && (
          <span className={`${headingOnPhone ? '' : 'max-md:hidden '}flex-1 basis-0 min-w-[8rem] text-xs text-slate-300 truncate`} title={selectedName} data-testid={`selected-${side}`}>
            {selectedName}
          </span>
        )}
        {filter && <div className={`basis-full h-0 ${headingOnPhone ? '' : 'max-md:hidden'}`} />}
        <label className="flex items-center gap-1.5 flex-1 min-w-[7rem] bg-slate-900 border border-slate-700/80 rounded-[2px] px-2 py-1 focus-within:border-slate-500">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search..."
            aria-label={`Search ${side === 'corp' ? 'Corp' : 'Runner'} decks`}
            data-testid={`search-${side}-decks`}
            className="bg-transparent flex-1 min-w-0 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              data-testid={`clear-search-${side}`}
              className="text-slate-400 hover:text-slate-200 shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </label>
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {filter && (
            <button
              type="button"
              onClick={() => setFiltersOpen(o => !o)}
              aria-expanded={filtersOpen}
              aria-label={sideFilters > 0 ? `Filters, ${sideFilters} on` : 'Filters'}
              title="Filter by faction, or show recent, starred or your own decks"
              data-testid={`filters-${side}`}
              className={`px-2.5 py-1 rounded-[2px] border border-b-2 text-xs font-bold flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px] ${
                sideFilters > 0
                  ? 'bg-indigo-600 border-indigo-400 text-white'
                  : 'border-slate-700/80 border-b-slate-600 bg-gradient-to-b from-slate-900 to-slate-950 hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Filters</span>
              {sideFilters > 0 && <span>{sideFilters}</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const deck = pickRandomDeck(randomDecks, side, selected);
              if (!deck) return;
              onSelect(deck.id);
              // Wait for the re-render, then bring the picked deck into view
              requestAnimationFrame(() => scrollDeckIntoView(side, deck.id));
            }}
            disabled={!canRandomize}
            title="Pick a random legal deck from the list (never a starter deck)"
            data-testid={`random-${side}-deck`}
            className="disabled:opacity-40 disabled:cursor-not-allowed px-2.5 py-1 rounded-[2px] border border-slate-700/80 border-b-2 border-b-slate-600 bg-gradient-to-b from-slate-900 to-slate-950 hover:bg-slate-800 text-xs font-bold flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px]"
          >
            <Dices className="w-3.5 h-3.5" /> Random
          </button>
          <button
            type="button"
            onClick={() => {
              onRememberScroll();
              onNewDeck(side);
            }}
            data-testid={`new-${side}-deck`}
            className="px-2.5 py-1 rounded-[2px] border border-slate-700/80 border-b-2 border-b-slate-600 bg-gradient-to-b from-slate-900 to-slate-950 hover:bg-slate-800 text-xs font-bold flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px]"
          >
            <Plus className="w-3.5 h-3.5" /> New
          </button>
        </div>
      </div>
      {filter && filtersOpen && (
        <div className="mb-2 flex flex-col gap-1.5" data-testid={`filter-panel-${side}`}>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which decks">
            {DECK_SHOWS.map(({ id, label }) =>
              filterButton(id, filter.show === id, () => onFilter?.({ ...filter, show: id }), (
                <>
                  {label}
                  {id !== 'all' && (
                    <span className="font-normal opacity-80">{filterDecks(searched, { ...filter, show: id }, { starred: favorites, recent }).length}</span>
                  )}
                </>
              )),
            )}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Faction">
            {FACTIONS[side].map(({ id, label, dot }) =>
              filterButton(id, filter.faction === id, () => onFilter?.({ ...filter, faction: filter.faction === id ? null : id }), (
                <>
                  <span aria-hidden="true" className={`w-2 h-2 rounded-full ${dot}`} />
                  {label}
                </>
              )),
            )}
          </div>
        </div>
      )}
      {filter && isFiltered && (
        <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-slate-400">
          <span data-testid={`listed-count-${side}`}>
            {filtered.length} deck{filtered.length === 1 ? '' : 's'}
          </span>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onClearFilters?.();
            }}
            data-testid={`clear-filters-${side}`}
            className="underline hover:text-slate-200"
          >
            Clear filters
          </button>
        </div>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onToggleShowHidden}
          data-testid={`show-hidden-${side}`}
          className="mb-2 text-[12px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
        >
          {showHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
          {showHidden ? 'Hide hidden decks' : `Show ${hiddenCount} hidden deck${hiddenCount === 1 ? '' : 's'}`}
        </button>
      )}
      <div
        className="flex flex-col gap-1 max-h-[50vh] md:max-h-[65vh] overflow-y-auto pr-1"
        data-testid={`deck-list-${side}`}
        onScroll={e => onScrollList(side, e.currentTarget.scrollTop)}
      >
        {filtered.length === 0 ? (
          <div
            className="rounded-[2px] border border-dashed border-slate-800 bg-[#080d14] p-4 text-center text-xs text-slate-400"
            data-testid={`no-decks-match-${side}`}
          >
            {trimmedQuery ? <>No decks match &ldquo;{trimmedQuery}&rdquo;</> : 'No decks match these filters'}
          </div>
        ) : (
          filtered.map(s => {
            const isSelected = s.deck.id === selected;
            const isFavorite = favorites.includes(s.deck.id);
            const isHidden = hidden.includes(s.deck.id);
            // Online: a deck not legal in the game's format can't be picked; show first reason inline for touch too
            const notOnline = onlineProblems(s.deck.id);
            const blocked = notOnline.length > 0;
            const inlineReason = blocked ? notOnline[0] : (!opts.online && s.problems.length > 0 ? s.problems[0] : null);
            return (
              <div
                key={s.deck.id}
                aria-disabled={blocked || undefined}
                title={blocked ? `Not legal in ${getFormat(opts.online!.format).name} online:\n${notOnline.join('\n')}` : undefined}
                data-testid={`deck-${s.deck.id}`}
                className={`relative rounded-[2px] border text-left transition-all ${blocked ? 'cursor-not-allowed ' : ''}${
                  isSelected
                    ? accent === 'cyan'
                      ? 'border-cyan-400 border-l-4 bg-gradient-to-r from-cyan-950/80 to-[#080d14] shadow-lg'
                      : 'border-pink-400 border-l-4 bg-gradient-to-r from-pink-950/80 to-[#080d14] shadow-lg'
                    : 'border-slate-800/80 bg-[#080d14] hover:border-slate-600'
                }${isHidden || blocked ? ' opacity-55' : ''}`}
              >
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={blocked}
                    aria-pressed={isSelected}
                    onClick={() => !blocked && onSelect(s.deck.id)}
                    className={`flex items-center gap-2.5 flex-1 min-w-0 min-h-[52px] py-1 pl-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded-[2px] ${blocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <img
                      src={getCardImageUrl(s.identityCode)}
                      alt=""
                      loading="lazy"
                      className="w-8 h-11 object-cover rounded-[2px] border border-slate-700 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-slate-100 truncate">{s.deck.name}</span>
                      {s.deck.name !== s.deck.identity && <span className="block text-[12px] text-slate-400 truncate">{s.deck.identity}</span>}
                      {inlineReason && (
                        <span className="block text-[11px] text-amber-300/90 truncate" data-testid={`deck-reason-${s.deck.id}`}>
                          {inlineReason}
                        </span>
                      )}
                      {s.deck.missing && (
                        <span
                          className="text-[12px] text-amber-400 flex items-center gap-1"
                          title={`Not fully playable: the import left out cards this game doesn't have:\n${s.deck.missing.map(m => `${m.count}x ${m.title}${m.set ? ` (${m.set})` : ''}`).join('\n')}`}
                          data-testid={`incomplete-${s.deck.id}`}
                        >
                          <AlertTriangle className="w-3 h-3" /> {s.deck.missing.reduce((n, m) => n + m.count, 0)} cards left out
                        </span>
                      )}
                    </span>
                    {blocked ? (
                      <span className="text-[11px] text-amber-400 shrink-0" data-testid={`online-illegal-${s.deck.id}`}>
                        Not legal in {getFormat(opts.online!.format).name}
                      </span>
                    ) : isHidden ? (
                      <span className="text-[11px] text-slate-400 shrink-0">Hidden</span>
                    ) : (
                      !isSelected && <span className="text-[11px] text-slate-400 shrink-0">{s.displayFormats.filter(f => inFormat(s, f)).map(f => getFormat(f).name).join(', ')}</span>
                    )}
                  </button>
                  {/* A deck that can't be picked never opens, so its decklist button sits on the row */}
                  {blocked && !isSelected && iconButton('View decklist', <Eye className="w-4 h-4" />, () => onViewDeck(s.deck), `view-${s.deck.id}`)}
                  {iconButton(
                    isFavorite ? 'Remove from favourites' : 'Favourite (shows at the top)',
                    <Star className="w-4 h-4" fill={isFavorite ? 'currentColor' : 'none'} />,
                    () => onToggleFavorite(s.deck.id),
                    `favorite-${s.deck.id}`,
                    isFavorite,
                  )}
                </div>
                {isSelected && (
                  <div className="px-2 pb-2" data-testid={`deck-details-${s.deck.id}`}>
                    <div className="text-[12px] text-slate-400">
                      {s.size} cards
                      {side === 'corp' && <> · {s.agendaPoints} agenda points</>}
                      {s.influenceLimit !== null && (
                        <> · {s.influence}/{s.influenceLimit} influence</>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <span
                        className="text-[11px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300"
                        title={s.deck.credit}
                      >
                        {s.deck.source === 'official starter' ? 'Official starter' : s.deck.source === 'official sample' ? 'Official sample' : s.deck.source === 'netrunnerdb' ? 'NetrunnerDB' : 'Custom'}
                      </span>
                      {testPoolOf(s.deck) && (
                        <span
                          className="text-[11px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-slate-800 text-fuchsia-300"
                          title={testPoolOf(s.deck) === 'startup' ? 'One of the Startup decks our AI test games play' : 'One of the decks our AI test games play'}
                          data-testid={`test-deck-${s.deck.id}`}
                        >
                          {testPoolOf(s.deck) === 'startup' ? 'Startup test deck' : 'Test deck'}
                        </span>
                      )}
                      {s.displayFormats.map((fmt, idx) => {
                        const format = getFormat(fmt);
                        const tone =
                          fmt === 'startup'
                            ? 'text-teal-300'
                            : fmt === 'standard'
                              ? 'text-sky-300'
                              : 'text-amber-200/90';
                        const tip =
                          fmt === 'casual'
                            ? s.casualReason
                              ? `Casual only: ${s.casualReason}`
                              : format.description
                            : format.banList?.name ?? format.description;
                        return (
                          <span
                            key={fmt}
                            className={`text-[11px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-slate-800 ${tone}`}
                            title={tip}
                            data-testid={idx === 0 ? `format-${s.deck.id}` : `format-${s.deck.id}-${fmt}`}
                            data-format={fmt}
                          >
                            {format.name}
                          </span>
                        );
                      })}
                      {opts.online ? (
                        !blocked && (
                          <span className="text-[12px] text-emerald-400 flex items-center gap-1" data-testid={`online-legal-${s.deck.id}`}>
                            <CheckCircle2 className="w-3 h-3" /> Legal in {getFormat(opts.online.format).name}
                          </span>
                        )
                      ) : s.problems.length === 0 ? (
                        <span className="text-[12px] text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Legal
                        </span>
                      ) : (
                        <span className="text-[12px] text-amber-400 flex items-center gap-1" title={s.problems.join('\n')}>
                          <AlertTriangle className="w-3 h-3" /> {s.problems.length} problem(s)
                        </span>
                      )}
                    </div>
                    {s.deck.credit && (
                      <div className="text-[11px] text-slate-400 mt-1 line-clamp-2" title={s.deck.credit} data-testid={`credit-${s.deck.id}`}>
                        {s.deck.credit}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1 mt-1">
                      {iconButton('View decklist', <Eye className="w-4 h-4" />, () => onViewDeck(s.deck), `view-${s.deck.id}`)}
                      {s.deck.source === 'custom' &&
                        iconButton('Edit deck', <Pencil className="w-4 h-4" />, () => onEditDeck(s.deck), `edit-${s.deck.id}`)}
                      {iconButton('Copy into a new deck', <Copy className="w-4 h-4" />, () => onCopyDeck(s.deck), `copy-${s.deck.id}`)}
                      {s.deck.source === 'custom' &&
                        iconButton('Delete deck', <Trash2 className="w-4 h-4" />, () => onDeleteDeck(s.deck), `delete-${s.deck.id}`)}
                      {s.deck.source !== 'custom' &&
                        (isHidden
                          ? iconButton('Restore deck', <RotateCcw className="w-4 h-4" />, () => onRestoreDeck(s.deck.id), `restore-${s.deck.id}`)
                          : listedDecks(side, '', false).length > 1 &&
                            iconButton('Hide deck (restore it with Show hidden)', <EyeOff className="w-4 h-4" />, () => onHideDeck(s.deck), `hide-${s.deck.id}`))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
