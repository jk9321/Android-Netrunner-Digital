import React, { useState } from 'react';
import { DeckList } from '../../data/decks';
import { SAMPLE_DECKS_URL, sampleDecks } from '../../data/sampleDecks';
import { OfferedDecks } from './OfferedDecks';

interface StarterDecksProps {
  saved: DeckList[];
  onAdd: (deck: DeckList) => void;
  onEdit: (deck: DeckList) => void;
}

/** Null Signal Games' ready-made decks for new players. */
export const StarterDecks: React.FC<StarterDecksProps> = props => {
  const [decks] = useState(sampleDecks);
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="starter-decks">
      <p className="text-xs text-slate-400 mb-3 [@media(max-height:480px)]:hidden">
        Ready-made decks for new players from{' '}
        <a href={SAMPLE_DECKS_URL} target="_blank" rel="noreferrer" className="text-indigo-300 underline hover:text-indigo-200">
          Null Signal Games
        </a>
        . The first seven use only System Gateway and are the simplest to learn with.
        <span className="max-sm:hidden"> Each deck&apos;s NetrunnerDB page explains how to play it.</span>
      </p>
      <OfferedDecks {...props} decks={decks} testId="starter" />
    </div>
  );
};
