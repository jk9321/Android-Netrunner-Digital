import React, { useEffect, useState } from 'react';
import { DeckList } from '../../data/decks';
import { WeekDeck, loadWeekPage } from '../../data/decksOfTheWeek';
import { DOTW_PAGES, DOTW_URL } from '../../data/decksOfTheWeekProtocol';
import { OfferedDecks } from './OfferedDecks';

interface DecksOfTheWeekProps {
  saved: DeckList[];
  onAdd: (deck: DeckList) => void;
  onEdit: (deck: DeckList) => void;
}

const shortDate = (date: string) =>
  date ? new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

/** NetrunnerDB's decks of the week, the ones we have every card for. */
export const DecksOfTheWeek: React.FC<DecksOfTheWeekProps> = props => {
  const [decks, setDecks] = useState<WeekDeck[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // Newest page first; the older ones follow while the list is already in use
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      for (let page = 1; page <= DOTW_PAGES && !cancelled; page++) {
        const more = await loadWeekPage(page).catch(() => []);
        // Decks move down a page as new ones come in, so two saved pages can share one
        if (!cancelled) setDecks(now => [...now, ...more.filter(d => !now.some(n => n.id === d.id))]);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="decks-of-the-week">
      <p className="text-xs text-slate-400 mb-3 [@media(max-height:480px)]:hidden">
        Decks picked by{' '}
        <a href={DOTW_URL} target="_blank" rel="noreferrer" className="text-indigo-300 underline hover:text-indigo-200">
          NetrunnerDB
        </a>{' '}
        as decklists of the week that use only cards in this game, newest first.
      </p>
      {decks.length === 0 && !loading ? (
        <div className="py-6 text-sm text-slate-300" data-testid="week-failed">
          <p>The list couldn&apos;t be loaded. You can still open it on NetrunnerDB and paste a deck&apos;s link here.</p>
          <button type="button" onClick={() => setAttempt(n => n + 1)} className="mt-3 min-h-[38px] px-3 rounded-[2px] border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs">
            Try again
          </button>
        </div>
      ) : decks.length === 0 ? (
        <p className="py-6 text-sm text-slate-400" role="status">
          Loading decks…
        </p>
      ) : (
        <OfferedDecks
          {...props}
          decks={decks.map(d => ({ ...d, note: shortDate(d.date) }))}
          status={loading ? ' · looking for older ones…' : undefined}
          testId="week"
        />
      )}
    </div>
  );
};
