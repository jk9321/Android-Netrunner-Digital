import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ExternalLink, Pencil, Plus } from 'lucide-react';
import { SideCode, getCardDefinition } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { newCustomDeckId } from '../../data/customDecks';
import { DeckList, deckCodes } from '../../data/decks';
import { deckContentsKey } from '../../data/deckImport';
import { DOTW_URL, WeekDeck, loadDecksOfTheWeek } from '../../data/decksOfTheWeek';
import { TYPE_LABEL, TYPE_ORDER, sortCards } from '../deckBuilderUtils';
import { sideName } from '../deckPickerUtils';
import { ImportCheck } from './ImportCheck';

interface DecksOfTheWeekProps {
  saved: DeckList[];
  onAdd: (deck: DeckList) => void;
  onEdit: (deck: DeckList) => void;
}

const shortDate = (date: string) =>
  date ? new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

/** The deck's cards by type, as text. */
const CardLines: React.FC<{ deck: DeckList }> = ({ deck }) => {
  const counts = new Map<string, number>();
  for (const code of deckCodes(deck).cards) counts.set(code, (counts.get(code) ?? 0) + 1);
  const cards = [...counts.keys()].map(getCardDefinition).sort(sortCards);
  return (
    <div className="columns-1 sm:columns-2 gap-6 text-xs text-slate-300">
      {TYPE_ORDER[deck.side].map(type => {
        const group = cards.filter(c => c.type_code === type);
        if (group.length === 0) return null;
        return (
          <div key={type} className="break-inside-avoid mb-2">
            <div className="text-[12px] text-slate-500">
              {TYPE_LABEL[type]} ({group.reduce((n, c) => n + counts.get(c.code)!, 0)})
            </div>
            {group.map(c => (
              <div key={c.code}>
                {counts.get(c.code)}x {c.title}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
};

/** NetrunnerDB's decks of the week: look at one, or add it to your decks in one click. */
export const DecksOfTheWeek: React.FC<DecksOfTheWeekProps> = ({ saved, onAdd, onEdit }) => {
  const [decks, setDecks] = useState<WeekDeck[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [side, setSide] = useState<SideCode | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    loadDecksOfTheWeek().then(setDecks, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const owned = new Set(saved.map(deckContentsKey));
  const shown = (decks ?? []).filter(d => d.result.deck && (!side || d.result.deck.side === side));

  const sideChip = (value: SideCode | null, label: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={side === value}
      onClick={() => setSide(value)}
      data-testid={`week-side-${value ?? 'all'}`}
      className={`min-h-[34px] px-3 rounded-[2px] border text-xs transition-colors ${
        side !== value
          ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
          : value === 'corp'
            ? 'border-sky-300/55 bg-sky-500/20 text-sky-100'
            : value === 'runner'
              ? 'border-pink-400/65 bg-pink-500/20 text-pink-200'
              : 'border-indigo-400/65 bg-indigo-500/20 text-indigo-100'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div data-testid="decks-of-the-week">
      <p className="text-xs text-slate-400 mb-3">
        Decks picked by{' '}
        <a href={DOTW_URL} target="_blank" rel="noreferrer" className="text-indigo-300 underline hover:text-indigo-200">
          NetrunnerDB
        </a>{' '}
        as decklists of the week, newest first. Add one to play it or change it.
      </p>
      {failed ? (
        <div className="py-6 text-sm text-slate-300" data-testid="week-failed">
          <p>The list couldn&apos;t be loaded. You can still open it on NetrunnerDB and paste a deck&apos;s link here.</p>
          <button type="button" onClick={load} className="mt-3 min-h-[38px] px-3 rounded-[2px] border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs">
            Try again
          </button>
        </div>
      ) : !decks ? (
        <p className="py-6 text-sm text-slate-400" role="status">
          Loading decks…
        </p>
      ) : (
        <>
          <div className="flex gap-1 mb-2" role="group" aria-label="Side">
            {sideChip(null, 'All')}
            {sideChip('corp', sideName('corp'))}
            {sideChip('runner', sideName('runner'))}
          </div>
          {shown.length === 0 && <p className="py-4 text-sm text-slate-400">No decks for this side this time.</p>}
          <ul className="border border-slate-800 rounded-[2px] divide-y divide-slate-800/80 bg-[#080b11]/85">
            {shown.map(d => {
              const deck = d.result.deck!;
              const isCorp = deck.side === 'corp';
              const isOpen = open === d.id;
              const have = owned.has(deckContentsKey(deck));
              // Without its identity a deck isn't worth adding; the row still names it and links to it
              const ours = !d.identity || d.identity === deck.identity;
              const copies = d.result.missing.reduce((n, m) => n + m.count, 0);
              return (
                <li key={d.id} data-testid={`week-deck-${d.id}`}>
                  <div className="flex items-center gap-2 pr-2 hover:bg-white/[0.035]">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : d.id)}
                      title={isOpen ? 'Hide the cards' : 'Show the cards'}
                      className="flex-1 min-w-0 min-h-[64px] py-2 pl-2 flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                    >
                      {ours ? (
                        <img
                          src={getCardImageUrl(deckCodes(deck).identity)}
                          alt=""
                          loading="lazy"
                          className="w-14 h-[42px] shrink-0 object-cover object-[50%_24%] bg-slate-900 border border-white/10 rounded-[2px]"
                        />
                      ) : (
                        <span aria-hidden="true" className="w-14 h-[42px] shrink-0 bg-slate-900 border border-white/10 rounded-[2px]" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-100 line-clamp-2 break-words">{deck.name}</span>
                        <span className={`block text-[13px] truncate ${isCorp ? 'text-cyan-300' : 'text-pink-300'}`}>{d.identity ?? deck.identity}</span>
                        <span className="block text-[12px] text-slate-400">
                          by {d.author} · <span className="whitespace-nowrap">{shortDate(d.date)}</span>
                        </span>
                        {d.result.playable ? (
                          <span className="text-[12px] text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 shrink-0" /> Fully playable
                          </span>
                        ) : (
                          <span className="text-[12px] text-amber-400 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" /> {copies} {copies === 1 ? 'card' : 'cards'} not in this game
                          </span>
                        )}
                      </span>
                      <ChevronDown className={`w-4 h-4 shrink-0 text-slate-500 max-sm:hidden ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                    {!ours ? null : have ? (
                      <span className="w-11 sm:w-[76px] shrink-0 inline-flex items-center justify-center gap-1 text-xs text-emerald-400" data-testid={`week-added-${d.id}`}>
                        <Check className="w-4 h-4 shrink-0" /> <span className="max-sm:sr-only">Added</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onAdd({ ...deck, id: newCustomDeckId() })}
                        aria-label={`Add ${deck.name} to your decks`}
                        data-testid={`week-add-${d.id}`}
                        className="w-11 sm:w-[76px] min-h-[44px] shrink-0 inline-flex items-center justify-center gap-1 rounded-[2px] bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold text-xs border-b-2 border-amber-700 active:translate-y-[1px] active:border-b-[1px]"
                      >
                        <Plus className="w-4 h-4 shrink-0" /> <span className="max-sm:hidden">Add</span>
                      </button>
                    )}
                  </div>
                  {isOpen && (
                    <div className="px-3 pt-1 pb-3 text-xs" data-testid={`week-cards-${d.id}`}>
                      {ours && <CardLines deck={deck} />}
                      <ImportCheck result={d.result} />
                      <div className="mt-3 flex flex-wrap gap-2">
                        <a
                          href={d.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[38px] px-3 rounded-[2px] border border-slate-700 bg-slate-900 hover:bg-slate-800 inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Open on NetrunnerDB
                        </a>
                        {ours && (
                          <button
                            type="button"
                            onClick={() => onEdit({ ...deck, id: newCustomDeckId() })}
                            className="min-h-[38px] px-3 rounded-[2px] border border-slate-700 bg-slate-900 hover:bg-slate-800 inline-flex items-center gap-1.5"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Open in deckbuilder
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
};
