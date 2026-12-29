import React from 'react';
import { Eye } from 'lucide-react';
import { knownSeenLabel } from '../knownSeen';

/**
 * Opens the list of cards seen in the opponent's hand (revealed or accessed there), labelled "2 known · 1 seen"
 * (knownSeenLabel). Hidden while nothing was seen, so a long reveal never crowds the board.
 */
export const KnownInHandButton: React.FC<{ known: { sure: boolean }[]; onOpen: () => void }> = ({ known, onOpen }) =>
  known.length === 0 ? null : (
    <button
      onClick={onOpen}
      title="Known: surely still in this hand. Seen: seen here, but may have left since."
      data-testid="known-in-hand"
      className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-current/40 bg-slate-900/70 hover:bg-slate-800 normal-case tracking-normal font-semibold"
    >
      <Eye className="w-3 h-3" />
      {knownSeenLabel(known)}
    </button>
  );
