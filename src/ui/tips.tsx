import React, { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from './storage';

/**
 * Shared first-time contextual tips store (building on the Hosted Credits tip pattern, issue #76).
 * Each tip shows once when its UI control first becomes relevant; dismissing it saves to
 * localStorage so it never shows again across desktop or mobile views.
 */
export type TipId = 'creditHold' | 'stops' | 'corpRez' | 'runnerEncounter' | 'mobilePeek';

export const TIP_KEYS: Record<TipId, string> = {
  creditHold: 'netrunner.creditHoldTipSeen',
  stops: 'netrunner.tipSeen.stops',
  corpRez: 'netrunner.tipSeen.corpRez',
  runnerEncounter: 'netrunner.tipSeen.runnerEncounter',
  mobilePeek: 'netrunner.tipSeen.mobilePeek',
};

const listeners = new Set<() => void>();
const memo = new Map<TipId, boolean>();

function isTipSeen(id: TipId): boolean {
  const cached = memo.get(id);
  if (cached !== undefined) return cached;
  const seen = readStorage(TIP_KEYS[id]) === '1';
  memo.set(id, seen);
  return seen;
}

export function dismissTip(id: TipId): void {
  if (memo.get(id) === true) return;
  memo.set(id, true);
  writeStorage(TIP_KEYS[id], '1');
  listeners.forEach(l => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reactive hook: true once the player has dismissed this first-time tip. */
export function useTipSeen(id: TipId): boolean {
  const get = () => isTipSeen(id);
  return useSyncExternalStore(subscribe, get, get);
}

/** Test hook: clear in-memory tip cache so the next read checks storage cleanly. */
export function resetTipsForTests(): void {
  memo.clear();
}

interface TipBannerProps {
  tipId: TipId;
  testId?: string;
  className?: string;
  children: React.ReactNode;
}

/** Non-blocking amber contextual tip matching the Hosted Credits first-time tip. */
export const TipBanner: React.FC<TipBannerProps> = ({ tipId, testId, className = '', children }) => {
  const seen = useTipSeen(tipId);
  if (seen) return null;
  return (
    <div
      role="note"
      data-testid={testId ?? `tip-${tipId}`}
      className={`flex items-start gap-2 text-[12px] leading-snug rounded-[2px] border border-amber-500/70 bg-amber-950/85 text-amber-100 px-2.5 py-1.5 shadow-lg ${className}`}
    >
      <span className="flex-1 min-w-0">
        <b>Tip:</b> {children}
      </span>
      <button
        type="button"
        onClick={() => dismissTip(tipId)}
        className="shrink-0 px-2 py-0.5 font-bold rounded-[2px] border border-amber-500/80 text-amber-100 hover:bg-amber-900/60"
      >
        Got it
      </button>
    </div>
  );
};
