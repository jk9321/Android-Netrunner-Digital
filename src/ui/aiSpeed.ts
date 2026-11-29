import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from './storage';

/**
 * Presentation delay between AI moves in local vs-AI games.
 * Defaults to 'fast' (650ms, matching the original AI_DELAY_MS pacing);
 * 'normal' and 'slow' give players extra time to follow each computer action.
 */
export type AiSpeed = 'fast' | 'normal' | 'slow';

export const AI_SPEED_KEY = 'netrunner.aiSpeed';

export const AI_SPEED_MS: Record<AiSpeed, number> = {
  fast: 650,
  normal: 1100,
  slow: 1600,
};

export const AI_SPEED_LABELS: Record<AiSpeed, string> = {
  fast: 'Fast',
  normal: 'Normal',
  slow: 'Slow',
};

export const AI_SPEEDS: AiSpeed[] = ['fast', 'normal', 'slow'];

const listeners = new Set<() => void>();
let memo: AiSpeed | null = null;

export function savedAiSpeed(): AiSpeed {
  if (memo !== null) return memo;
  const raw = readStorage(AI_SPEED_KEY);
  memo = raw === 'normal' || raw === 'slow' ? raw : 'fast';
  return memo;
}

export function setAiSpeed(speed: AiSpeed): void {
  memo = speed;
  writeStorage(AI_SPEED_KEY, speed);
  listeners.forEach(l => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAiSpeed(): AiSpeed {
  return useSyncExternalStore(subscribe, savedAiSpeed, savedAiSpeed);
}

/** Test hook: reset in-memory AI speed memo so next read consults storage. */
export function resetAiSpeedForTests(): void {
  memo = null;
}
