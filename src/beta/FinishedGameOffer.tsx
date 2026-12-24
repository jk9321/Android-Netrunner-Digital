import { useState } from 'react';
import { BugReportForm } from '../ui/components/BugReportButton';
import { clearFinishedGame, loadFinishedGame } from '../ui/savedGame';

/** Beta-only: on the deck picker, offers to submit the last finished game if it wasn't yet (savedGame.ts keeps it). */
export function FinishedGameOffer() {
  const [game, setGame] = useState(loadFinishedGame);
  const [submitting, setSubmitting] = useState(false);
  if (!game) return null;
  const { config, state } = game;
  const btn = 'px-3 py-2 text-xs font-bold rounded-[2px] border border-b-2 active:translate-y-[1px] active:border-b-[1px]';
  return (
    <div role="status" data-testid="finished-game-offer" className="w-full max-w-xl mb-4 bg-[#090d15] border border-cyan-700/80 rounded-[2px] p-3 text-xs text-slate-200">
      <p className="font-bold text-cyan-200">Your last game wasn't submitted</p>
      <p className="mt-1 text-slate-300">
        {config.corpDeck.name} v {config.runnerDeck.name}: {state.winner === 'corp' ? 'Corp' : 'Runner'} won {state.corp.score}-{state.runner.score} (Corp-Runner), turn {state.turnNumber}
      </p>
      <div className="flex gap-2 mt-2">
        <button type="button" onClick={() => setSubmitting(true)} data-testid="finished-game-submit" className={`${btn} border-cyan-700 border-b-cyan-600 bg-cyan-900/60 hover:bg-cyan-800/60 text-cyan-100`}>
          Submit game
        </button>
        <button
          type="button"
          onClick={() => {
            clearFinishedGame(config.seed);
            setGame(null);
          }}
          data-testid="finished-game-dismiss"
          className={`${btn} border-slate-700 border-b-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200`}
        >
          Dismiss
        </button>
      </div>
      {submitting && (
        <BugReportForm
          screen="game"
          game={() => game}
          onClose={() => {
            setSubmitting(false);
            setGame(loadFinishedGame());
          }}
        />
      )}
    </div>
  );
}
