import React from 'react';
import { SideCode } from '../../core';
import { sideName } from '../deckPickerUtils';

interface SideToggleProps {
  side: SideCode;
  onChange: (side: SideCode) => void;
  /** Test id of each half, by the side it picks. */
  testIds: Record<SideCode, string>;
}

/** "You play: Corp | Runner": a two-way switch whose filled half slides to the chosen side. */
export const SideToggle: React.FC<SideToggleProps> = ({ side, onChange, testIds }) => (
  <div role="radiogroup" aria-label="You play" className="flex items-center gap-3 max-md:w-full max-md:justify-between">
    <span className="text-sm text-slate-300">You play</span>
    <div className="relative grid grid-cols-2 w-[224px] h-12 p-1 rounded-[8px] border border-slate-700/90 bg-[#080d14] shadow-[inset_0_2px_4px_rgba(0,0,0,0.45)]">
      <span
        aria-hidden="true"
        className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] transition-all duration-200 motion-reduce:transition-none ${
          side === 'corp'
            ? 'rounded-[6px] bg-gradient-to-b from-sky-400 to-sky-600 shadow-[0_0_12px_rgba(56,189,248,0.3)]'
            : 'rounded-[3px] bg-gradient-to-b from-pink-400 to-pink-600 translate-x-full shadow-[0_0_12px_rgba(255,0,60,0.3)]'
        }`}
      />
      {(['corp', 'runner'] as const).map(s => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={side === s}
          onClick={() => onChange(s)}
          data-testid={testIds[s]}
          className={`relative rounded-[4px] text-sm transition-colors ${
            s === 'corp' ? 'font-corp font-semibold' : 'font-mono font-bold'
          } ${side === s ? 'text-white' : 'text-slate-400 hover:text-slate-100'}`}
        >
          {sideName(s)}
        </button>
      ))}
    </div>
  </div>
);
