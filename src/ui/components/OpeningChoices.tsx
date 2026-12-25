import React from 'react';
import { MODES, PlayMode } from '../deckPickerUtils';

interface OpeningChoicesProps {
  onPick: (mode: PlayMode) => void;
  /** A choice was made: the cards slide up and away before the deck picker takes their place. */
  leaving: boolean;
}

/** What the site opens on: only the ways to play. */
export const OpeningChoices: React.FC<OpeningChoicesProps> = ({ onPick, leaving }) => (
  <div className={`flex-1 w-full max-w-5xl flex items-center justify-center pt-4 pb-10 md:pb-28 ${leaving ? 'animate-opening-leave' : ''}`} data-testid="opening-choices">
    <div className="w-full grid md:grid-cols-3 gap-3 md:gap-5" role="group" aria-label="How do you want to play?">
      {MODES.map(m => (
        <button
          key={m.id}
          type="button"
          disabled={leaving}
          onClick={() => onPick(m.id)}
          title={m.hint}
          data-testid={`mode-${m.id}`}
          className="min-h-[104px] md:min-h-[150px] p-4 md:p-6 flex flex-col justify-center gap-2 text-left rounded-[3px] border border-slate-700 bg-[#080d14] hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="font-cyber font-bold text-xl md:text-2xl leading-none text-slate-100 normal-case">{m.label}</span>
          <span className="text-sm text-slate-400">{m.blurb}</span>
        </button>
      ))}
    </div>
  </div>
);
