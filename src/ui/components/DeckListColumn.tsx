import React, { useState } from 'react';
import { AlertTriangle, Copy, Eye, EyeOff, Pencil, Plus, Search, SlidersHorizontal, Star, Trash2, X } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { DeckList } from '../../data/decks';
import { ColumnOpts, DECK_SHOWS, DeckSummary, FACTIONS, SideFilter, sideName } from '../deckPickerUtils';

interface DeckListColumnProps {
  side: SideCode;
  className?: string;
  selected: string;
  onSelect: (id: string) => void;
  opts?: ColumnOpts;
  /** The decks to list, already searched and filtered. */
  decks: DeckSummary[];
  query: string;
  onQuery: (query: string) => void;
  /** The side's own filters, for long lists; left out, the column has no filter controls. */
  filter?: SideFilter;
  onFilter?: (filter: SideFilter) => void;
  /** The format filter, which both sides share; left out (online), the game's own format decides. */
  format?: FormatId | null;
  onFormat?: (format: FormatId | null) => void;
  favorites: string[];
  hidden: string[];
  hiddenCount: number;
  showHidden: boolean;
  onToggleShowHidden: () => void;
  onToggleFavorite: (id: string) => void;
  onViewDeck: (deck: DeckList) => void;
  onCopyDeck: (deck: DeckList) => void;
  onEditDeck: (deck: DeckList) => void;
  onDeleteDeck: (deck: DeckList) => void;
  onNewDeck: (side: SideCode) => void;
  onScrollList: (side: SideCode, scrollTop: number) => void;
}

/** One side's deck list: search, filters, New, and a row for each deck. */
export const DeckListColumn: React.FC<DeckListColumnProps> = ({
  side,
  className = '',
  selected,
  onSelect,
  opts = {},
  decks,
  query,
  onQuery,
  filter,
  onFilter,
  format = null,
  onFormat,
  favorites,
  hidden,
  hiddenCount,
  showHidden,
  onToggleShowHidden,
  onToggleFavorite,
  onViewDeck,
  onCopyDeck,
  onEditDeck,
  onDeleteDeck,
  onNewDeck,
  onScrollList,
}) => {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isCorp = side === 'corp';
  const onlineProblems = (id: string) => opts.online?.problems.get(id) ?? [];
  const trimmedQuery = query.trim();
  const formatOn = onFormat ? format : null;

  const barButton = (active = false) =>
    isCorp
      ? `min-h-[42px] px-3 rounded-[8px] border text-xs md:text-sm font-corp font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 ${
          active
            ? 'border-sky-300/55 bg-sky-500/15 text-sky-200'
            : 'border-sky-300/20 bg-[#0e1622] hover:bg-[#142032] hover:border-sky-300/40 text-slate-200'
        }`
      : `min-h-[42px] px-3 rounded-[2px] border text-xs md:text-sm font-mono inline-flex items-center gap-1.5 transition-colors shrink-0 ${
          active
            ? 'border-pink-400/65 bg-pink-500/15 text-pink-300'
            : 'border-slate-700 bg-[#0c1018] hover:bg-[#15131d] hover:border-pink-400/50 text-slate-200'
        }`;

  const chip = (key: string, label: string, on: boolean, onClick: () => void, dot?: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={`filter-${side}-${key}`}
      className={`min-h-[34px] px-2.5 border text-xs md:text-sm whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
        isCorp
          ? `rounded-[6px] font-corp font-medium ${on ? 'border-sky-300/55 bg-sky-500/20 text-sky-100' : 'border-transparent text-slate-300 hover:bg-white/[0.06]'}`
          : `rounded-[2px] font-mono ${on ? 'border-pink-400/65 bg-pink-500/20 text-pink-200' : 'border-transparent text-slate-300 hover:bg-white/[0.06]'}`
      }`}
    >
      {dot && <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />}
      <span>{label}</span>
    </button>
  );
  const filterRow = (label: string, chips: React.ReactNode) => (
    <div className="flex flex-col sm:flex-row sm:items-center gap-1" role="group" aria-label={label}>
      <span className="w-20 shrink-0 text-xs text-slate-400">{label}</span>
      <div className="flex flex-wrap gap-1">{chips}</div>
    </div>
  );
  const active: { key: string; label: string; off: () => void }[] = [];
  if (formatOn) active.push({ key: 'format', label: getFormat(formatOn).name, off: () => onFormat?.(null) });
  if (filter?.faction) {
    active.push({ key: 'faction', label: FACTIONS[side].find(f => f.id === filter.faction)!.label, off: () => onFilter?.({ ...filter, faction: null }) });
  }
  if (filter && filter.show !== 'all') {
    active.push({ key: 'show', label: DECK_SHOWS.find(s => s.id === filter.show)!.label, off: () => onFilter?.({ ...filter, show: 'all' }) });
  }

  const iconButton = (label: string, icon: React.ReactNode, onClick: () => void, testId: string, on = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      aria-pressed={on || undefined}
      className={`w-11 h-11 shrink-0 flex items-center justify-center rounded-[3px] transition-colors ${on ? 'text-amber-400 hover:text-amber-200' : 'text-slate-500 hover:text-white'}`}
    >
      {icon}
    </button>
  );

  return (
    <section className={`flex-1 min-w-0 ${className}`} aria-label={`${sideName(side)} decks`}>
      <div className="flex items-center gap-2">
        <label
          className={`flex items-center gap-2 flex-1 min-w-0 min-h-[42px] px-3 border transition-colors ${
            isCorp
              ? 'rounded-[8px] border-sky-300/20 bg-[#0c131d] focus-within:border-sky-300/55 font-corp'
              : 'rounded-[2px] border-slate-700 bg-[#090d14] focus-within:border-pink-400/65 font-mono'
          }`}
        >
          <Search className="w-4 h-4 text-slate-500 shrink-0" />
          <input
            value={query}
            onChange={e => onQuery(e.target.value)}
            placeholder="Search"
            aria-label={`Search ${sideName(side)} decks`}
            data-testid={`search-${side}-decks`}
            className="bg-transparent flex-1 min-w-0 text-base md:text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => onQuery('')} aria-label="Clear search" data-testid={`clear-search-${side}`} className="p-1 text-slate-400 hover:text-slate-200 shrink-0">
              <X className="w-4 h-4" />
            </button>
          )}
        </label>
        {filter && (
          <button
            type="button"
            onClick={() => setFiltersOpen(o => !o)}
            aria-expanded={filtersOpen}
            title="Filter by format or faction, or show recent, starred or your own decks"
            data-testid={`filters-${side}`}
            className={barButton(filtersOpen || active.length > 0)}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Filters</span>
            {active.length > 0 && (
              <span
                className={`px-1.5 rounded-full text-[10px] font-bold ${
                  isCorp ? 'bg-sky-400/25 text-sky-200' : 'bg-pink-400/25 text-pink-200'
                }`}
              >
                {active.length}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={() => onNewDeck(side)}
          title={`Build a new ${sideName(side)} deck`}
          data-testid={`new-${side}-deck`}
          className={barButton(false)}
        >
          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>New</span>
        </button>
      </div>
      {filter && filtersOpen && (
        <div
          className={`mt-2 p-3 flex flex-col gap-2 border ${
            isCorp
              ? 'corp-glass-panel rounded-[10px] border-sky-300/25'
              : 'picker-runner-slot rounded-[2px] border-pink-400/30'
          }`}
          data-testid={`filter-panel-${side}`}
        >
          {onFormat &&
            filterRow(
              'Format',
              ([null, 'startup', 'standard', 'casual'] as const).map(f =>
                chip(`format-${f ?? 'all'}`, f ? getFormat(f).name : 'All', format === f, () => onFormat(f)),
              ),
            )}
          {filterRow(
            'Faction',
            [{ id: null, label: 'All', dot: undefined }, ...FACTIONS[side]].map(f =>
              chip(f.id ?? 'faction-all', f.label, filter.faction === f.id, () => onFilter?.({ ...filter, faction: f.id }), f.dot),
            ),
          )}
          {filterRow(
            'Show',
            DECK_SHOWS.map(s => chip(s.id, s.label, filter.show === s.id, () => onFilter?.({ ...filter, show: s.id }))),
          )}
        </div>
      )}
      {(filter || hiddenCount > 0) && (
        <div className="min-h-[36px] py-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-400">
          <span data-testid={`listed-count-${side}`}>
            {decks.length} deck{decks.length === 1 ? '' : 's'}
          </span>
          {active.map(a => (
            <button
              key={a.key}
              type="button"
              onClick={a.off}
              aria-label={`Remove filter ${a.label}`}
              data-testid={`active-filter-${side}-${a.key}`}
              className={`min-h-[26px] px-2 inline-flex items-center gap-1 border text-xs transition-colors ${
                isCorp
                  ? 'rounded-[6px] border-sky-300/40 bg-sky-500/15 text-sky-100 hover:border-sky-300/70 font-corp'
                  : 'rounded-[2px] border-pink-400/45 bg-pink-500/15 text-pink-200 hover:border-pink-400/75 font-mono'
              }`}
            >
              {a.label} <X className="w-3 h-3" />
            </button>
          ))}
          {hiddenCount > 0 && (
            <button type="button" onClick={onToggleShowHidden} data-testid={`show-hidden-${side}`} className="ml-auto min-h-[28px] hover:text-slate-200 flex items-center gap-1">
              {showHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showHidden ? 'Hide hidden decks' : `Show ${hiddenCount} hidden`}
            </button>
          )}
        </div>
      )}
      <div
        className={`md:max-h-[max(20rem,calc(100dvh-35rem))] md:overflow-y-auto divide-y divide-slate-800/80 border ${
          isCorp
            ? 'rounded-[10px] border-sky-300/15 bg-[#090e16]/75'
            : 'rounded-[2px] border-slate-800/90 bg-[#080b11]/85'
        } ${filter || hiddenCount > 0 ? '' : 'mt-2'}`}
        data-testid={`deck-list-${side}`}
        onScroll={e => onScrollList(side, e.currentTarget.scrollTop)}
      >
        {decks.length === 0 ? (
          <p className="py-4 px-3 text-sm text-slate-400" data-testid={`no-decks-match-${side}`}>
            {trimmedQuery ? <>No decks match &ldquo;{trimmedQuery}&rdquo;{active.length > 0 && ' with these filters'}</> : 'No decks match. Remove a filter above.'}
          </p>
        ) : (
          decks.map(s => {
            const isSelected = s.deck.id === selected;
            const isFavorite = favorites.includes(s.deck.id);
            const isHidden = hidden.includes(s.deck.id);
            // Online: a deck not legal in the game's format can't be picked; its first reason shows on the row, for touch too
            const notOnline = onlineProblems(s.deck.id);
            const blocked = notOnline.length > 0;
            const reason = blocked ? notOnline[0] : !opts.online && s.problems.length > 0 ? s.problems[0] : null;
            return (
              <div
                key={s.deck.id}
                aria-disabled={blocked || undefined}
                title={blocked ? `Not legal in ${getFormat(opts.online!.format).name} online:\n${notOnline.join('\n')}` : undefined}
                data-testid={`deck-${s.deck.id}`}
                className={`group relative flex items-center transition-colors ${
                  !isSelected ? 'hover:bg-white/[0.035]' : isCorp ? 'bg-sky-500/14' : 'bg-pink-500/14'
                }${isHidden || blocked ? ' opacity-60' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className={`w-[2px] self-stretch shrink-0 ${
                    isSelected ? (isCorp ? 'bg-cyan-400' : 'bg-pink-400') : 'bg-transparent'
                  }`}
                />
                <button
                  type="button"
                  disabled={blocked}
                  aria-pressed={isSelected}
                  onClick={() => onSelect(s.deck.id)}
                  className="flex-1 min-w-0 min-h-[56px] py-1.5 px-2 flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white disabled:cursor-not-allowed"
                >
                  <img
                    src={getCardImageUrl(s.identityCode)}
                    alt=""
                    loading="lazy"
                    className={`w-14 h-[42px] shrink-0 object-cover object-[50%_24%] bg-slate-900 border border-white/10 ${
                      isCorp ? 'rounded-[4px]' : 'rounded-[2px]'
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block text-sm truncate ${isCorp ? 'font-corp font-semibold' : 'font-bold'} ${
                        !isSelected ? 'text-slate-100' : isCorp ? 'text-cyan-300' : 'text-pink-300'
                      }`}
                    >
                      {s.deck.name}
                    </span>
                    {s.deck.name !== s.deck.identity && <span className="block text-[13px] text-slate-400 truncate">{s.deck.identity}</span>}
                    {reason && (
                      <span className="text-[12px] text-amber-300/90 line-clamp-2" data-testid={blocked ? `online-illegal-${s.deck.id}` : undefined}>
                        <span data-testid={`deck-reason-${s.deck.id}`}>{reason}</span>
                      </span>
                    )}
                    {s.deck.missing && (
                      <span className="text-[12px] text-amber-400 flex items-center gap-1" data-testid={`incomplete-${s.deck.id}`}>
                        <AlertTriangle className="w-3 h-3" /> {s.deck.missing.reduce((n, m) => n + m.count, 0)} cards left out
                      </span>
                    )}
                    {isHidden && <span className="block text-[12px] text-slate-400">Hidden</span>}
                  </span>
                </button>
                {/* With a mouse: view or copy any deck, and edit or delete your own, without choosing it first. They lie over the end of the name
                    while the row is hovered or has keyboard focus. */}
                <div
                  className="hidden [@media(hover:hover)]:flex absolute right-11 inset-y-0 items-center pl-1 bg-[#0b111a]/95 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-has-[:focus-visible]:opacity-100 group-has-[:focus-visible]:pointer-events-auto transition-opacity"
                  data-testid={`row-actions-${s.deck.id}`}
                >
                  {iconButton('View decklist', <Eye className="w-4 h-4" />, () => onViewDeck(s.deck), `row-view-${s.deck.id}`)}
                  {iconButton('Copy into a new deck', <Copy className="w-4 h-4" />, () => onCopyDeck(s.deck), `row-copy-${s.deck.id}`)}
                  {s.deck.source === 'custom' && iconButton('Edit deck', <Pencil className="w-4 h-4" />, () => onEditDeck(s.deck), `row-edit-${s.deck.id}`)}
                  {s.deck.source === 'custom' && iconButton('Delete deck', <Trash2 className="w-4 h-4" />, () => onDeleteDeck(s.deck), `row-delete-${s.deck.id}`)}
                </div>
                {/* On touch, a deck is chosen first and its actions sit under it above the list; one that can't be picked shows its decklist from here */}
                {blocked && (
                  <span className="[@media(hover:hover)]:hidden">
                    {iconButton('View decklist', <Eye className="w-4 h-4" />, () => onViewDeck(s.deck), `view-${s.deck.id}`)}
                  </span>
                )}
                {iconButton(
                  isFavorite ? 'Remove from favourites' : 'Favourite (shows at the top)',
                  <Star className="w-4 h-4" fill={isFavorite ? 'currentColor' : 'none'} />,
                  () => onToggleFavorite(s.deck.id),
                  `favorite-${s.deck.id}`,
                  isFavorite,
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
