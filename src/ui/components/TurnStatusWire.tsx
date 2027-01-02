import React from 'react';
import type { GameState, SideCode } from '../../core';
import { dividerTurnItems, type DividerTurnItem } from '../liveValues';
import { canSeeCorpSecrets, type Viewer } from '../viewer';

interface TurnStatusWireProps {
  state: GameState;
  viewer: Viewer;
  themeSide?: SideCode;
  /** Slimmer single-line treatment for mobile between Corp and Runner halves. */
  compact?: boolean;
}

function itemToneClass(tone: DividerTurnItem['tone']): string {
  switch (tone) {
    case 'stole':
      return 'text-rose-300/90';
    case 'private':
      return 'text-sky-300/85';
    case 'lock':
      return 'text-red-400/95 font-bold';
    case 'warn':
    default:
      return 'text-amber-300/85';
  }
}

/**
 * Borderless ghosted wire text on the tabletop divider (Layer 3 — 3B):
 * surfaces Runner last-turn punishment states during the Corp's turn and rare global turn locks.
 * Returns null when nothing is active so quiet turns add zero chrome.
 */
export const TurnStatusWire: React.FC<TurnStatusWireProps> = ({
  state,
  viewer,
  themeSide = 'runner',
  compact = false,
}) => {
  const { lastTurn, locks } = dividerTurnItems(state, canSeeCorpSecrets(viewer));
  if (lastTurn.length === 0 && locks.length === 0) return null;

  const isCorpTheme = themeSide === 'corp';
  const typo = isCorpTheme
    ? 'font-corp font-medium tracking-normal'
    : 'font-mono uppercase tracking-wider';

  return (
    <div
      data-testid="turn-status-wire"
      className={`inline-flex items-center justify-center select-none min-w-0 ${
        compact
          ? `flex-nowrap whitespace-nowrap gap-x-1.5 px-2 py-[1px] text-[9px] leading-tight rounded-full border shadow-md ${
              isCorpTheme
                ? 'bg-[#070d17]/95 border-sky-300/30'
                : 'bg-[#09050b]/95 border-pink-400/30'
            }`
          : 'flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] leading-none'
      } ${typo}`}
    >
      {lastTurn.length > 0 && (
        <span className="inline-flex items-center gap-1 min-w-0">
          <span className={`text-slate-500 uppercase tracking-wider shrink-0 ${compact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
            Last turn
          </span>
          {lastTurn.map((item, idx) => (
            <React.Fragment key={item.id}>
              {idx > 0 && (
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
              )}
              <span
                data-turn-status={item.id}
                title={item.title}
                className={`cursor-default transition-colors hover:brightness-125 whitespace-nowrap ${itemToneClass(item.tone)}`}
              >
                {item.label}
              </span>
            </React.Fragment>
          ))}
        </span>
      )}
      {locks.map(lock => (
        <span
          key={lock.id}
          data-turn-status={lock.id}
          title={lock.title}
          className={`inline-flex items-center gap-1 cursor-default whitespace-nowrap ${itemToneClass(lock.tone)}`}
        >
          <span aria-hidden="true">⊘</span>
          <span>{lock.label}</span>
        </span>
      ))}
    </div>
  );
};
