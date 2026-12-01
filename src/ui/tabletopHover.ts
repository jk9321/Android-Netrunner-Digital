import { createContext, useContext } from 'react';

/**
 * Marks cards rendered on the live tabletop (<main>) as distinct from modal/prompt/deckbuilder
 * copies: tabletop cards use hover dwell (BOARD_HOVER_DWELL_MS) and answer to board-click targeting.
 */
export const TabletopHoverContext = createContext(false);

export const useIsTabletop = () => useContext(TabletopHoverContext);
