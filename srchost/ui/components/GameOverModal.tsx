import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type CardInstance, type SideCode, getCardDefinition } from '../../core';
import { getCardImageUrl } from '../../data/cards';
import { ArrowLeftRight, RotateCcw, LayoutGrid, Eye } from 'lucide-react';
import { shouldReduceMotion } from '../animations';
import type { FinalPlaySummary } from '../tableFx';
import { CardArtImage } from './CardArtImage';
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
  /** Concise summary of the deciding card/effect (shown above the score line). */
  finalPlay?: FinalPlaySummary | null;
  /** Play the Dramatic Signal Banner -> Rail Split -> Aperture Unfold entrance on initial mount. */
  dramaticEntrance?: boolean;
  /** Lets clicking the deciding card's thumbnail zoom it in CardZoomModal. */
  onInspectCard?: (card: CardInstance) => void;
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

export type VictoryKind = 'runner_agenda' | 'corp_agenda' | 'flatline' | 'deckout' | 'generic';

const DRAMATIC_BANNER_CLEANUP_MS = 1220;

function detectVictoryKind(winner: SideCode | null, reason: string | null | undefined, finalPlay?: FinalPlaySummary | null): VictoryKind {
  const lower = (reason ?? '').toLowerCase();
  if (finalPlay?.tone === 'damage' || lower.includes('flatline')) return 'flatline';
  if (finalPlay?.badge === 'DECKED' || lower.includes('decked out')) return 'deckout';
  if (winner === 'corp') return 'corp_agenda';
  if (winner === 'runner') return 'runner_agenda';
  return 'generic';
}

function flatlineEyebrow(detail?: string | null): string {
  const lower = (detail ?? '').toLowerCase();
  if (lower.includes('meat')) return 'MEAT DAMAGE · SIGNAL TERMINATED';
  if (lower.includes('core')) return 'CORE DAMAGE · NEURAL COLLAPSE';
  if (lower.includes('net')) return 'NET DAMAGE · SIGNAL TERMINATED';
  return 'NEURAL LINK SEVERED';
}

/** Shown over the board when the game ends. */
export const GameOverModal: React.FC<GameOverModalProps> = ({
  winner,
  reason,
  corpScore,
  runnerScore,
  turnNumber,
  humanSide,
  finalPlay,
  dramaticEntrance = false,
  onInspectCard,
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
  const victoryKind = detectVictoryKind(winner, reason, finalPlay);
  const isFlatline = victoryKind === 'flatline';
  const isDeckout = victoryKind === 'deckout';
  const title = !winner ? 'NO WINNER' : humanSide ? (humanSide === winner ? 'YOU WIN' : 'YOU LOSE') : `${isCorp ? 'CORP' : 'RUNNER'} WINS`;

  const [useAperture, setUseAperture] = useState(() => Boolean(dramaticEntrance && !minimized && !shouldReduceMotion()));
  const [showBanner, setShowBanner] = useState(() => Boolean(dramaticEntrance && !minimized && !shouldReduceMotion()));

  useEffect(() => {
    if (!showBanner) return;
    const timer = window.setTimeout(() => setShowBanner(false), DRAMATIC_BANNER_CLEANUP_MS);
    return () => window.clearTimeout(timer);
  }, [showBanner]);

  // Once minimized ("Look at the final board"), never replay the entrance on restore
  useEffect(() => {
    if (!minimized) return;
    setShowBanner(false);
    setUseAperture(false);
  }, [minimized]);

  const lowerReason = (reason ?? '').toLowerCase();
  const isSpecialWin =
    (victoryKind === 'corp_agenda' || victoryKind === 'runner_agenda') &&
    !lowerReason.includes('agenda point') &&
    Boolean(finalPlay?.headline && finalPlay.badge === 'VICTORY');

  const bannerHeadline =
    victoryKind === 'flatline'
      ? humanSide === 'corp'
        ? 'RUNNER FLATLINED'
        : 'FLATLINED'
      : victoryKind === 'deckout'
        ? 'R&D DEPLETED'
        : victoryKind === 'corp_agenda'
          ? 'CORP VICTORY'
          : victoryKind === 'runner_agenda'
            ? 'RUNNER VICTORY'
            : 'GAME OVER';

  const bannerEyebrow =
    victoryKind === 'flatline'
      ? flatlineEyebrow(finalPlay?.detail)
      : victoryKind === 'deckout'
        ? 'R&D EMPTY · MANDATORY DRAW FAILED'
        : victoryKind === 'corp_agenda'
          ? isSpecialWin
            ? finalPlay!.headline.toUpperCase()
            : 'DIRECTIVE COMPLETE'
          : victoryKind === 'runner_agenda'
            ? isSpecialWin
              ? finalPlay!.headline.toUpperCase()
              : 'DATA EXTRACTION COMPLETE'
            : 'GAME OVER';

  const finalDef = finalPlay?.cardCode ? getCardDefinition(finalPlay.cardCode) : null;
  const inspectFinalCard = () => {
    if (!finalPlay?.cardCode || !onInspectCard) return;
    onInspectCard({
      instanceId: `final-play-${finalPlay.cardCode}`,
      cardCode: finalPlay.cardCode,
      isRezzed: true,
      faceUp: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });
  };
  const finalToneClasses =
    finalPlay?.tone === 'damage'
      ? 'border-rose-500/55 bg-rose-950/35 hover:border-rose-400/80'
      : finalPlay?.tone === 'score'
        ? 'border-amber-400/50 bg-amber-950/30 hover:border-amber-300/80'
        : 'border-slate-700/80 bg-slate-900/60 hover:border-slate-500/80';
  const finalBadgeClasses =
    finalPlay?.tone === 'damage'
      ? 'border-rose-400/70 bg-rose-950/80 text-rose-200'
      : finalPlay?.tone === 'score'
        ? 'border-amber-400/70 bg-amber-950/80 text-amber-200'
        : 'border-cyan-400/60 bg-cyan-950/80 text-cyan-200';

  const accentClass = isFlatline
    ? 'border-rose-400 shadow-rose-900/60'
    : isDeckout
      ? 'border-amber-400/80 shadow-amber-900/50'
      : isCorp
        ? 'border-cyan-400 shadow-cyan-900/60'
        : 'border-pink-400 shadow-pink-900/60';
  const crestClass = isFlatline
    ? 'border-rose-400 bg-rose-950/75 text-rose-300 shadow-rose-900/45'
    : isDeckout
      ? 'border-amber-400 bg-amber-950/70 text-amber-300 shadow-amber-900/40'
      : isCorp
        ? 'border-cyan-400 bg-cyan-950/70 text-cyan-300 shadow-cyan-900/40'
        : 'border-pink-500 bg-pink-950/70 text-pink-300 shadow-pink-900/40';
  const titleClass = isFlatline ? 'text-rose-400' : isDeckout ? 'text-amber-300' : isCorp ? 'text-cyan-400' : 'text-pink-400';

  const stage1Class = useAperture ? 'fx-gameover-stagger-1' : '';
  const stage2Class = useAperture ? 'fx-gameover-stagger-2' : '';
  const stage3Class = useAperture ? 'fx-gameover-stagger-3' : '';

  const corpBarDelays = [260, 190, 120, 50, 120, 190, 260];
  const deckDropDelays = [0, 70, 140, 210];

  const panel = (
    <>
      {/* Continuous dimmed backdrop held cleanly under both the bespoke victory animation and the Game Over dialog */}
      {!minimized && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 z-[68] pointer-events-none select-none ${useAperture ? 'fx-gameover-dim-hold' : 'bg-[#040810]/65'}`}
        >
          {isFlatline && useAperture && <div className="fixed inset-0 fx-gameover-flatline-edge" />}
        </div>
      )}

      {showBanner && !minimized && (
        <div
          data-testid="game-over-signal-banner"
          data-victory-kind={victoryKind}
          aria-hidden="true"
          className="fixed inset-0 z-[72] pointer-events-none overflow-hidden select-none flex items-center justify-center px-4"
        >
          {victoryKind === 'runner_agenda' && (
            <div className="fx-gameover-bespoke-stage relative w-full max-w-2xl py-6 px-6 text-center">
              <div
                className="fx-gameover-rail-sweep absolute inset-x-0 top-0 h-[2px]"
                style={{ background: 'linear-gradient(90deg, transparent, #ff3d68 18%, #fcee0a 50%, #ff3d68 82%, transparent)' }}
              />
              <div
                className="fx-gameover-rail-sweep absolute inset-x-0 bottom-0 h-[2px]"
                style={{ background: 'linear-gradient(90deg, transparent, #ff3d68 18%, #fcee0a 50%, #ff3d68 82%, transparent)' }}
              />
              <div className="flex items-center justify-center gap-3.5 mb-3">
                {Array.from({ length: 7 }, (_, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${80 + i * 72}ms` }}
                    className={`fx-gameover-pip-lock inline-block w-3 h-3 border border-amber-300 ${
                      i === 6
                        ? 'bg-amber-400 shadow-[0_0_12px_rgba(252,238,10,0.85)]'
                        : 'bg-pink-400 shadow-[0_0_8px_rgba(255,61,104,0.7)]'
                    }`}
                  />
                ))}
              </div>
              <div className="text-[11px] sm:text-xs font-mono uppercase tracking-[0.34em] text-pink-200 mb-1">
                {bannerEyebrow}
              </div>
              <div className="font-cyber font-black text-4xl sm:text-5xl text-white tracking-[0.14em] drop-shadow-[0_2px_16px_rgba(0,0,0,0.85)]">
                {bannerHeadline}
              </div>
            </div>
          )}

          {victoryKind === 'corp_agenda' && (
            <div className="fx-gameover-bespoke-stage relative w-full max-w-2xl py-7 px-6 text-center">
              <div
                className="fx-gameover-shutter-top absolute inset-x-4 top-0 h-[2px]"
                style={{ background: 'linear-gradient(90deg, transparent, #38bdf8 20%, #e0f2fe 50%, #38bdf8 80%, transparent)' }}
              />
              <div
                className="fx-gameover-shutter-bottom absolute inset-x-4 bottom-0 h-[2px]"
                style={{ background: 'linear-gradient(90deg, transparent, #38bdf8 20%, #e0f2fe 50%, #38bdf8 80%, transparent)' }}
              />
              <div className="flex items-center justify-center gap-2 mb-3.5">
                {corpBarDelays.map((delay, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${delay}ms` }}
                    className={`fx-gameover-corp-bar inline-block w-6 sm:w-7 h-2 rounded-[2px] ${
                      i === 3
                        ? 'bg-white shadow-[0_0_12px_rgba(255,255,255,0.85)]'
                        : 'bg-cyan-400 shadow-[0_0_10px_rgba(0,232,255,0.65)]'
                    }`}
                  />
                ))}
              </div>
              <div className="text-[11px] sm:text-xs font-corp font-semibold uppercase tracking-[0.32em] text-sky-200/90 mb-1">
                {bannerEyebrow}
              </div>
              <div className="font-cyber font-black text-4xl sm:text-5xl text-white tracking-[0.12em] drop-shadow-[0_2px_16px_rgba(0,0,0,0.85)]">
                {bannerHeadline}
              </div>
            </div>
          )}

          {victoryKind === 'flatline' && (
            <div className="fx-gameover-bespoke-stage w-full max-w-2xl text-center">
              <div className="text-[11px] sm:text-xs font-mono uppercase tracking-[0.34em] text-rose-300/90 mb-2">
                {bannerEyebrow}
              </div>
              <div className="w-full h-16 mx-auto overflow-hidden">
                <div className="fx-gameover-ecg-window w-full h-full overflow-hidden">
                  <svg className="fx-gameover-ecg w-full h-full" viewBox="0 0 640 72" fill="none">
                    <path
                      d="M 0 36 L 140 36 L 158 36 L 170 10 L 184 64 L 198 6 L 212 52 L 224 36 L 640 36"
                      stroke="#fb7185"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ filter: 'drop-shadow(0 0 8px rgba(244,63,94,0.85))' }}
                    />
                  </svg>
                </div>
              </div>
              <div className="font-cyber font-black text-4xl sm:text-5xl text-rose-100 tracking-[0.18em] mt-1 drop-shadow-[0_2px_16px_rgba(0,0,0,0.85)]">
                {bannerHeadline}
              </div>
            </div>
          )}

          {victoryKind === 'deckout' && (
            <div className="fx-gameover-bespoke-stage relative w-full max-w-xl py-6 text-center">
              <div className="space-y-1.5 mb-2 h-14 flex flex-col justify-center">
                {deckDropDelays.map((delay, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${delay}ms` }}
                    className="fx-gameover-stack-bar block w-28 h-2 rounded-[2px] border border-sky-300/40 bg-sky-400/25 mx-auto"
                  />
                ))}
              </div>
              <div className="fx-gameover-zero-lock">
                <div className="text-[11px] sm:text-xs font-mono uppercase tracking-[0.32em] text-amber-300/90 mb-1">
                  {bannerEyebrow}
                </div>
                <div className="font-cyber font-black text-4xl sm:text-5xl text-white tracking-[0.14em] drop-shadow-[0_2px_16px_rgba(0,0,0,0.85)]">
                  {bannerHeadline}
                </div>
              </div>
            </div>
          )}

          {victoryKind === 'generic' && (
            <div className="fx-gameover-bespoke-stage relative w-full max-w-xl py-6 text-center">
              <div className="text-[11px] sm:text-xs font-mono uppercase tracking-[0.34em] text-slate-300 mb-1">
                {bannerEyebrow}
              </div>
              <div className="font-cyber font-black text-4xl sm:text-5xl text-white tracking-[0.14em]">
                {bannerHeadline}
              </div>
            </div>
          )}
        </div>
      )}

      <FloatingPanel
        testId="game-over"
        zIndexClass="z-[70]"
        role="dialog"
        ariaLabelledBy="game-over-title"
        corpTheme={isCorpTheme}
        accentClass={accentClass}
        dotClass="bg-amber-400"
        defaultPlacement="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        minimizedPlacement="left-1/2 top-20 -translate-x-1/2"
        widthClass="w-[28rem]"
        minimized={minimized}
        onMinimizedChange={onMinimizedChange}
        minimizedLabel={`Game over: ${title.toLowerCase()}`}
        disableDefaultMotion={useAperture}
        surfaceClassName={useAperture ? 'fx-gameover-aperture' : ''}
        title={<div className={`text-[12px] text-slate-400 text-center ${isCorpTheme ? 'font-corp font-semibold tracking-wider' : 'tracking-[0.3em] font-bold'}`}>GAME OVER</div>}
      >
        <div className={`${useAperture ? '' : 'fx-gameover-reveal'} text-center px-3 pb-3`}>
          <div className={stage1Class}>
            <div
              className={`w-12 h-12 mx-auto mb-3 rounded-[2px] border flex items-center justify-center shadow-lg ${crestClass}`}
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
              className={`font-cyber font-black tracking-widest text-2xl mb-2 ${titleClass}`}
            >
              {title}
            </h2>
            {humanSide && winner && <p className="text-xs text-slate-400 mb-1">The {isCorp ? 'Corp' : 'Runner'} wins.</p>}
            {reason && <p className="text-sm text-slate-200 mb-3">{reason}</p>}
          </div>
          {finalPlay && (
            <div className={`${stage2Class} mb-4`} data-testid="game-over-final-play">
              {finalDef && finalPlay.cardCode && onInspectCard ? (
                <button
                  type="button"
                  onClick={inspectFinalCard}
                  title={`Inspect ${finalDef.title}`}
                  className={`w-full px-3 py-2 rounded-[3px] border text-left flex items-center gap-3 transition cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 ${finalToneClasses}`}
                >
                  <div className="w-10 h-14 shrink-0 rounded-[2px] overflow-hidden border border-slate-600/80 bg-slate-950 shadow">
                    <CardArtImage
                      src={getCardImageUrl(finalPlay.cardCode)}
                      alt={finalDef.title}
                      def={finalDef}
                      compact
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Final Play</span>
                      <span className={`px-1.5 py-px rounded-[2px] border text-[9px] font-mono font-bold uppercase tracking-wider ${finalBadgeClasses}`}>
                        {finalPlay.badge}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-100 truncate">{finalPlay.headline}</div>
                    <div className="text-xs text-slate-300 truncate">{finalPlay.detail}</div>
                  </div>
                </button>
              ) : (
                <div className={`w-full px-3 py-2 rounded-[3px] border text-left flex items-center gap-3 ${finalToneClasses}`}>
                  <div className={`px-2 py-1 shrink-0 rounded-[2px] border text-[10px] font-mono font-black uppercase tracking-wider ${finalBadgeClasses}`}>
                    {finalPlay.badge}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">Final Play</div>
                    <div className="text-sm font-bold text-slate-100 truncate">{finalPlay.headline}</div>
                    <div className="text-xs text-slate-300 truncate">{finalPlay.detail}</div>
                  </div>
                </div>
              )}
            </div>
          )}
          <div className={stage3Class}>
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
        </div>
      </FloatingPanel>
    </>
  );
  return typeof document !== 'undefined' && document.body ? createPortal(panel, document.body) : panel;
};
