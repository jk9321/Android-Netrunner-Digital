import React from 'react';
import { ImportResult } from '../../data/deckImport';
import { groupMissingBySet } from '../../data/deckPlayability';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';

/** What an import found: notes, cards this game lacks (by set), and whether the deck is legal. */
export const ImportCheck: React.FC<{ result: ImportResult }> = ({ result }) => {
  const { deck } = result;
  const copies = result.missing.reduce((n, m) => n + m.count, 0);
  return (
    <>
      {result.notes.map(n => (
        <p key={n} className="mt-2 text-slate-300">
          {n}
        </p>
      ))}
      {deck && result.playable && (
        <p className="mt-2 text-emerald-400 flex items-center gap-1" data-testid="import-playable">
          <CheckCircle2 className="w-3.5 h-3.5" /> Fully playable: every card is in this game
        </p>
      )}
      {result.missing.length > 0 && (
        <div className="mt-2 text-amber-400" data-testid="import-missing">
          <div className="flex items-center gap-1 font-bold">
            <AlertTriangle className="w-3.5 h-3.5" /> Not fully playable: {result.missing.length} card
            {result.missing.length === 1 ? '' : 's'} ({copies} {copies === 1 ? 'copy' : 'copies'}) not in this game, left out
          </div>
          {groupMissingBySet(result.missing).map(g => (
            <div key={g.set} className="mt-1">
              <div className="text-amber-300 text-[12px] uppercase tracking-wider">
                {g.set} · {g.copies}
              </div>
              <ul className="ml-5 list-disc text-amber-300/90">
                {g.cards.map(m => (
                  <li key={m.title}>
                    {m.count}x {m.title}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {deck &&
        (result.problems.length === 0 ? (
          <p className="mt-2 text-emerald-400 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Legal deck
          </p>
        ) : (
          <div className="mt-2 text-amber-400" data-testid="import-problems">
            <div className="font-bold">Not legal yet (it saves, but can't start a game until fixed):</div>
            <ul className="ml-5 list-disc text-amber-300/90">
              {result.problems.map(p => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        ))}
    </>
  );
};
