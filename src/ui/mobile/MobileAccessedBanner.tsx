import React from 'react';
import { Eye, Shield, ShieldAlert, X } from 'lucide-react';
import { CardInstance, HIDDEN_CORP, SideCode, getCardDefinition } from '../../core';
import type { AccessedCard } from '../savedGame';

interface MobileAccessedBannerProps {
  cards: AccessedCard[];
  onInspect: (card: CardInstance) => void;
  onClose: () => void;
  themeSide?: SideCode;
}

/**
 * Compact inline banner docked right above the mobile thumb cockpit showing cards
 * accessed during the latest run. Respects R&D secrecy (cards without a `code` render
 * as hidden face-down pills for the Corp, rules 7.1.2).
 */
export const MobileAccessedBanner: React.FC<MobileAccessedBannerProps> = ({
  cards,
  onInspect,
  onClose,
  themeSide = 'runner',
}) => {
  if (cards.length === 0) return null;

  const isCorpTheme = themeSide === 'corp';
  const untrashable = cards.some(({ code }) => {
    if (!code) return false;
    const def = getCardDefinition(code);
    return def.type_code !== 'agenda' && def.trash_cost == null;
  });

  return (
    <div
      data-testid="mobile-accessed-banner"
      className={`shrink-0 border-t px-2 py-1.5 text-xs z-20 ${
        isCorpTheme
          ? 'bg-[#101622] border-rose-400/50 font-corp'
          : 'bg-[#120914] border-pink-700/80 font-mono'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        {isCorpTheme ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-200">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
            Breach Audit · {cards.length} {cards.length === 1 ? 'file' : 'files'} accessed
          </span>
        ) : (
          <span className="text-[11px] font-bold uppercase tracking-wider text-pink-300">
            Accessed this run ({cards.length})
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss accessed cards"
          data-testid="mobile-accessed-dismiss"
          className={`h-7 w-7 flex items-center justify-center border text-slate-300 ${
            isCorpTheme
              ? 'rounded-[6px] bg-white/[0.05] active:bg-white/[0.12] border-sky-300/20'
              : 'rounded-[2px] bg-slate-900 active:bg-slate-800 border-slate-700'
          }`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {cards.map(({ code }, i) => {
          if (!code) {
            return (
              <span
                key={`hidden-${i}`}
                data-testid="mobile-accessed-hidden"
                className={`shrink-0 h-9 px-2.5 border border-dashed text-slate-400 text-[11px] inline-flex items-center gap-1.5 ${
                  isCorpTheme
                    ? 'rounded-[7px] border-sky-300/25 bg-white/[0.03] font-medium'
                    : 'rounded-[3px] border-slate-700 bg-slate-950 font-bold'
                }`}
              >
                <Shield className="w-3.5 h-3.5 text-slate-500" /> R&D Card (hidden)
              </span>
            );
          }
          const def = getCardDefinition(code);
          const synthetic: CardInstance = {
            instanceId: `accessed-${i}`,
            cardCode: code ?? HIDDEN_CORP,
            isRezzed: true,
            advancementCounters: 0,
            tokens: {},
            hostedCardIds: [],
          };
          return (
            <button
              key={`${code}-${i}`}
              type="button"
              onClick={() => onInspect(synthetic)}
              className={`shrink-0 h-9 px-2.5 border text-slate-100 text-[11px] inline-flex items-center gap-1.5 ${
                isCorpTheme
                  ? 'rounded-[7px] border-rose-400/40 bg-rose-950/35 active:bg-rose-950/60 font-semibold'
                  : 'rounded-[3px] border-pink-700/80 bg-[#1b0d1d] active:bg-pink-950 font-bold'
              }`}
            >
              <Eye className={`w-3 h-3 shrink-0 ${isCorpTheme ? 'text-rose-300' : 'text-amber-400'}`} />
              <span className="truncate max-w-[10rem]">{def.title}</span>
              <span className={`text-[10px] capitalize font-normal ${isCorpTheme ? 'text-rose-200/80' : 'text-pink-300'}`}>
                {def.type_code}
              </span>
            </button>
          );
        })}
      </div>

      {untrashable && (
        <div className="text-[10px] text-slate-400 mt-0.5">
          Cards without a trash cost can&apos;t be trashed.
        </div>
      )}
    </div>
  );
};
