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
  <div role="radiogroup" aria-label="You play" className="flex items-center gap-3.5 max-md:w-full max-md:justify-between">
    <span className="text-sm text-slate-200">You play</span>
    <div className="relative grid grid-cols-2 w-[216px] h-12 md:h-[54px] p-1 rounded-[3px] border border-slate-700 bg-[#080d14]">
      <span
        aria-hidden="true"
        className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-[2px] transition-transform duration-200 motion-reduce:transition-none ${
          side === 'corp' ? 'bg-cyan-400' : 'bg-pink-500 translate-x-full'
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
          className={`relative rounded-[2px] text-sm font-bold ${side === s ? 'text-black' : 'text-slate-300 hover:text-white'}`}
        >
          {sideName(s)}
        </button>
      ))}
    </div>
  </div>
);
