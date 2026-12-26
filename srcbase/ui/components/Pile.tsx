import React from 'react';
import { CardInstance, SideCode } from '../../core';
import { getCardBackUrl } from '../../data/cards';
import { Eye } from 'lucide-react';
import { CardView } from './CardView';
import { Keyword } from './Keyword';
import { labelKeyword } from '../glossary';
import { StatTumbler } from './StatTumbler';
import { shouldReduceMotion } from '../animations';
import { useDeckShuffle } from '../tableFx';

const SIZE = { sm: 'w-28 h-40', md: 'w-36 h-52', lg: 'w-44 h-64', fit: 'card-fit', 'fit-sm': 'card-fit-sm' } as const;

interface PileProps {
  label: string;
  count: number;
  side: SideCode;
  /** Face-up top card (Archives, Heap); without it the pile shows a card back, or an empty slot. */
  topCard?: CardInstance;
  size?: keyof typeof SIZE;
  onClick?: () => void;
  onInspect?: (card: CardInstance) => void;
  testId?: string;
  /** Leave out the label under the pile (the server or rig already names it). */
  hideLabel?: boolean;
  /** Cards in this deck the Runner remembers (R&D): shown as a small eye badge. */
  seenCount?: number;
}

/** A deck or discard pile drawn as a card on the table, with its count. */
export const Pile: React.FC<PileProps> = ({ label, count, side, topCard, size = 'sm', onClick, onInspect, testId, hideLabel, seenCount }) => {
  const shuffleSide = testId === 'pile-rd' ? 'corp' : testId === 'pile-stack' ? 'runner' : null;
  const shuffleFx = useDeckShuffle(shuffleSide);
  const showRiffle = Boolean(shuffleFx && count > 0 && !shouldReduceMotion());

  return (
  <div className="flex flex-col items-center gap-0.5 shrink-0">
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `Browse ${label}` : undefined}
      aria-disabled={!onClick || undefined}
      onClick={e => {
        if (!onClick) return;
        if ((e.target as HTMLElement).closest('button')) return;
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={e => {
        if (!onClick) return;
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        }
      }}
      data-testid={testId}
      data-auto-fit-ignore=""
      title={onClick ? `Browse ${label}` : label}
      className={`relative ${SIZE[size]} rounded-[2px] ${onClick ? 'cursor-pointer hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400' : 'cursor-default'} transition-transform`}
    >
      {count === 0 ? (
        <div className="w-full h-full rounded-[2px] border border-dashed border-slate-700 flex items-center justify-center text-[10px] text-slate-600 uppercase tracking-wider">
          Empty
        </div>
      ) : topCard ? (
        // Hover reaches the card so it previews like any other; clicks still bubble up to browse the pile
        <CardView card={topCard} size={size} notInstalled onInspect={onInspect} />
      ) : (
        <img
          src={getCardBackUrl(side)}
          alt={`${label} (face down)`}
          className="w-full h-full object-cover rounded-[2px] border border-slate-700 shadow-[2px_2px_0_#1e293b,4px_4px_0_#0f172a]"
        />
      )}
      {showRiffle && shuffleFx && (
        <div key={shuffleFx.id} data-testid={`deck-shuffle-${side}`} aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
          <img
            src={getCardBackUrl(side)}
            alt=""
            className="fx-riffle-l absolute inset-0 w-full h-full object-cover rounded-[2px] border border-sky-400/70"
          />
          <img
            src={getCardBackUrl(side)}
            alt=""
            className="fx-riffle-r absolute inset-0 w-full h-full object-cover rounded-[2px] border border-sky-300/70"
          />
        </div>
      )}
      {count > 0 && (
        <span
          className={`absolute top-1 right-1 px-1 rounded-full bg-black/90 border border-slate-500 font-bold text-slate-100 flex items-center justify-center z-20 shadow ${
            size === 'fit-sm' ? 'min-w-[1.2rem] h-4 text-[10px]' : 'min-w-[1.4rem] h-5 text-[11px]'
          }`}
        >
          <StatTumbler value={count} />
        </span>
      )}
      {!!seenCount && (
        <span
          data-testid={testId && `${testId}-seen`}
          className="absolute bottom-1 left-1 h-5 px-1.5 gap-1 rounded-full bg-black/90 border border-cyan-500/70 text-[11px] font-bold text-cyan-200 flex items-center z-20 shadow"
        >
          <Eye className="w-3 h-3" />
          {seenCount}
        </span>
      )}
    </div>
    {!hideLabel && (
      <Keyword id={labelKeyword(label)} className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">{label}</Keyword>
    )}
  </div>
  );
};
