import React from 'react';
import { Cpu, Globe, Users } from 'lucide-react';
import { MODES, PlayMode } from '../deckPickerUtils';

interface OpeningChoicesProps {
  onPick: (mode: PlayMode) => void;
  /** A choice was made: the cards slide up and away before the deck picker takes their place. */
  leaving: boolean;
}

const MODE_VISUALS: Record<
  PlayMode,
  {
    icon: React.ReactNode;
    topBar: string;
    iconWrap: string;
    hoverBorder: string;
  }
> = {
  computer: {
    icon: <Cpu className="w-5 h-5" aria-hidden="true" />,
    topBar: 'linear-gradient(90deg, rgba(0,232,255,0.85) 0%, rgba(56,189,248,0.2) 100%)',
    iconWrap: 'bg-sky-500/10 border-sky-400/30 text-cyan-400',
    hoverBorder: 'hover:border-sky-400/60',
  },
  hotseat: {
    icon: <Users className="w-5 h-5" aria-hidden="true" />,
    topBar: 'linear-gradient(90deg, rgba(56,189,248,0.75) 0%, rgba(56,189,248,0.45) 48%, rgba(255,61,104,0.45) 52%, rgba(255,0,60,0.75) 100%)',
    iconWrap: 'bg-slate-800/75 border-slate-600/80 text-slate-200',
    hoverBorder: 'hover:border-slate-300/65',
  },
  online: {
    icon: <Globe className="w-5 h-5" aria-hidden="true" />,
    topBar: 'linear-gradient(90deg, rgba(255,61,104,0.85) 0%, rgba(255,0,60,0.2) 100%)',
    iconWrap: 'bg-pink-500/10 border-pink-400/35 text-pink-300',
    hoverBorder: 'hover:border-pink-400/60',
  },
};

/** What the site opens on: only the ways to play. */
export const OpeningChoices: React.FC<OpeningChoicesProps> = ({ onPick, leaving }) => (
  <div className={`flex-1 w-full max-w-5xl flex items-center justify-center pt-4 pb-10 md:pb-28 ${leaving ? 'animate-opening-leave' : ''}`} data-testid="opening-choices">
    <div className="w-full grid md:grid-cols-3 gap-3.5 md:gap-5" role="group" aria-label="How do you want to play?">
      {MODES.map(m => {
        const v = MODE_VISUALS[m.id];
        return (
          <button
            key={m.id}
            type="button"
            disabled={leaving}
            onClick={() => onPick(m.id)}
            title={m.hint}
            data-testid={`mode-${m.id}`}
            className={`group relative min-h-[120px] md:min-h-[164px] p-5 md:p-6 flex flex-col justify-center gap-3.5 md:gap-4 text-left rounded-[8px] border border-slate-700/80 ${v.hoverBorder} picker-console-card overflow-hidden transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white`}
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[2px] opacity-70 group-hover:opacity-100 transition-opacity"
              style={{ background: v.topBar }}
            />
            <span className={`w-10 h-10 rounded-[7px] border flex items-center justify-center transition-colors ${v.iconWrap}`}>
              {v.icon}
            </span>
            <div className="space-y-1">
              <span className="block font-cyber font-bold text-xl md:text-2xl leading-none text-slate-50 normal-case">{m.label}</span>
              <span className="block text-sm text-slate-400">{m.blurb}</span>
            </div>
          </button>
        );
      })}
    </div>
  </div>
);
