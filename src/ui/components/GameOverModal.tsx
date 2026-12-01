import React from 'react';
import { createPortal } from 'react-dom';
import { SideCode } from '../../core';
import { ArrowLeftRight, RotateCcw, LayoutGrid, Eye } from 'lucide-react';
import { FloatingPanel } from './FloatingPanel';

interface GameOverModalProps {
  /** Null: the game ended with no winner (online: the server could no longer read the game). */
  winner: SideCode | null;
  reason: string | null | undefined;
  corpScore: number;
  runnerScore: number;
  turnNumber?: number;
  /** Set when one side is the computer: says "You win" or "You lose". */
  humanSide: SideCode | null;
  /** Not offered online (no rematch yet). */
  onRematch?: () => void;
  /** Local vs-AI only: rematch with the same decks, swapping Corp and Runner. */
  onSwapSides?: () => void;
  onDeckSelect: () => void;
  /** The deck-select button's label (online: back to the start screen). */
  deckSelectLabel?: string;
  /** Collapsed to a bar so the final board shows ("Look at the final board" or the minimize button). */
  minimized: boolean;
  onMinimizedChange: (minimized: boolean) => void;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}

/** Shown over the board when the game ends. */
export const GameOverModal: React.FC<GameOverModalProps> = ({
  winner,
  reason,
  corpScore,
  runnerScore,
  turnNumber,
  humanSide,
  onRematch,
  onSwapSides,
  onDeckSelect,
  deckSelectLabel = 'Back to deck selection',
  minimized,
  onMinimizedChange,
  themeSide = 'runner',
}) => {
  const isCorp = winner === 'corp';
  const isCorpTheme = themeSide === 'corp';
  const title = !winner ? 'NO WINNER' : humanSide ? (humanSide === winner ? 'YOU WIN' : 'YOU LOSE') : `${isCorp ? 'CORP' : 'RUNNER'} WINS`;
  const panel = (
    <FloatingPanel
      testId="game-over"
      zIndexClass="z-[70]"
      role="dialog"
      ariaLabelledBy="game-over-title"
      corpTheme={isCorpTheme}
      accentClass={isCorp ? 'border-cyan-400 shadow-cyan-900/60' : 'border-pink-400 shadow-pink-900/60'}
      dotClass="bg-amber-400"
      defaultPlacement="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      minimizedPlacement="left-1/2 top-20 -translate-x-1/2"
      widthClass="w-[28rem]"
      minimized={minimized}
      onMinimizedChange={onMinimizedChange}
      minimizedLabel={`Game over: ${title.toLowerCase()}`}
      title={<div className={`text-[12px] text-slate-400 text-center ${isCorpTheme ? 'font-corp font-semibold tracking-wider' : 'tracking-[0.3em] font-bold'}`}>GAME OVER</div>}
    >
      <div className="text-center px-3 pb-3">
        <div
          className={`w-12 h-12 mx-auto mb-3 rounded-[2px] border flex items-center justify-center shadow-lg ${
            isCorp
              ? 'border-cyan-400 bg-cyan-950/70 text-cyan-300 shadow-cyan-900/40'
              : 'border-pink-500 bg-pink-950/70 text-pink-300 shadow-pink-900/40'
          }`}
        >
          <svg
            className="w-7 h-7"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
        </div>
        <h2
          id="game-over-title"
          className={`font-cyber font-black tracking-widest text-2xl mb-2 ${isCorp ? 'text-cyan-400' : 'text-pink-400'}`}
        >
          {title}
        </h2>
        {humanSide && winner && <p className="text-xs text-slate-400 mb-1">The {isCorp ? 'Corp' : 'Runner'} wins.</p>}
        {reason && <p className="text-sm text-slate-200 mb-4">{reason}</p>}
        <div className="flex items-center justify-center gap-4 text-sm font-bold mb-6" data-testid="game-over-stats">
          <span className="text-cyan-300">Corp {corpScore}</span>
          <span className="text-slate-500">vs</span>
          <span className="text-pink-300">Runner {runnerScore}</span>
          {turnNumber !== undefined && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-slate-300" data-testid="game-over-turns">Turn {turnNumber}</span>
            </>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {onRematch && (
            <button
              type="button"
              onClick={onRematch}
              autoFocus
              data-testid="rematch"
              className="w-full px-5 py-3 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold rounded-[2px] border-b-2 border-amber-700 text-sm flex items-center justify-center gap-2 active:translate-y-[1px] active:border-b-[1px]"
            >
              <RotateCcw className="w-4 h-4" /> Play again (same decks)
            </button>
          )}
          {onSwapSides && (
            <button
              type="button"
              onClick={onSwapSides}
              data-testid="swap-sides"
              className="w-full px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-200 font-bold rounded-[2px] border border-cyan-700/70 border-b-2 border-b-cyan-600 text-sm flex items-center justify-center gap-2 active:translate-y-[1px] active:border-b-[1px]"
            >
              <ArrowLeftRight className="w-4 h-4" /> Swap sides ({humanSide === 'corp' ? 'play Runner' : 'play Corp'})
            </button>
          )}
          <button
            type="button"
            onClick={onDeckSelect}
            autoFocus={!onRematch}
            data-testid="deck-select"
            className="w-full px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 text-sm flex items-center justify-center gap-2 active:translate-y-[1px] active:border-b-[1px]"
          >
            <LayoutGrid className="w-4 h-4" /> {deckSelectLabel}
          </button>
          <button
            type="button"
            onClick={() => onMinimizedChange(true)}
            data-testid="view-board"
            className="w-full px-5 py-2 rounded-[2px] border border-transparent hover:border-slate-800 hover:bg-slate-900/60 text-slate-400 hover:text-white text-xs flex items-center justify-center gap-2"
          >
            <Eye className="w-3.5 h-3.5" /> Look at the final board
          </button>
        </div>
      </div>
    </FloatingPanel>
  );
  return typeof document !== 'undefined' && document.body ? createPortal(panel, document.body) : panel;
};
