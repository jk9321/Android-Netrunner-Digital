import { useEffect, useState } from 'react';
import type { SideCode } from '../core';
import { readStorage, writeStorage } from './storage';
import type { ViewMode, Viewer } from './viewer';

/**
 * Pass-and-play (hotseat) board orientation preference toggled in the header settings menu.
 * Enabled by default so each player's own board sits on the bottom on their turn; disabling it
 * keeps Corp on top and Runner on bottom across turn handoffs for shared-screen play.
 */
const STORAGE_KEY = 'netrunner.flipHotseatBoards';
const listeners = new Set<() => void>();

export function flipHotseatBoardsEnabled(): boolean {
  return readStorage(STORAGE_KEY) !== 'off';
}

export function setFlipHotseatBoardsEnabled(on: boolean): void {
  writeStorage(STORAGE_KEY, on ? 'on' : 'off');
  listeners.forEach(fn => fn());
}

export function useFlipHotseatBoards(): boolean {
  const [enabled, setEnabled] = useState(flipHotseatBoardsEnabled);
  useEffect(() => {
    const sync = () => setEnabled(flipHotseatBoardsEnabled());
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return enabled;
}

/**
 * Whether the Corp's board sits at the bottom of the table: the board of the side in view goes on the bottom
 * (in pass and play only with the flip setting on). When the game ends the table opens to everyone (viewer
 * 'both'), and the board then stays with the person's own side, so a win or loss doesn't flip the boards.
 */
export function corpBoardOnBottom(o: {
  viewer: Viewer;
  humanSide: SideCode | null;
  viewMode: ViewMode;
  hotseatSide: SideCode;
  flipHotseat: boolean;
}): boolean {
  const own =
    o.viewer !== 'both'
      ? o.viewer
      : (o.humanSide ?? (o.viewMode === 'hotseat' ? o.hotseatSide : o.viewMode === 'open' ? null : o.viewMode));
  return own === 'corp' && (o.viewMode !== 'hotseat' || o.flipHotseat);
}
