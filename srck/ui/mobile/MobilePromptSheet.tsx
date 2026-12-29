import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CardInstance, SideCode, actingSide, activePrompt } from '../../core';
import { runDestinationLabel } from '../cardLabels';
import type { GameController } from '../useGameController';
import { canAnswerActivePrompt, promptPanelPropsFromController } from '../components/GameOverlays';
import { PromptPanel } from '../components/PromptPanel';
import { MobileBottomSheet, useMobilePeekSlot } from './MobileBottomSheet';

interface MobilePromptSheetProps {
  ctl: GameController;
  ended: boolean;
  onInspectCard: (card: CardInstance | null) => void;
  themeSide?: SideCode;
}

/**
 * Peekable bottom sheet for pending player decisions (mulligan, discard, trash on access,
 * access order, card/server picks, arrange). When the opponent is deciding, renders a slim
 * non-blocking waiting banner so you can inspect the board freely.
 */
export const MobilePromptSheet: React.FC<MobilePromptSheetProps> = ({
  ctl,
  ended,
  onInspectCard,
  themeSide = 'runner',
}) => {
  const { seat, gameState } = ctl;
  const peekSlotEl = useMobilePeekSlot();
  const prompt = !ended ? activePrompt(gameState) : undefined;
  const waitingFor = !ended && seat.waitingOn && seat.waitingOn !== actingSide(gameState) ? seat.waitingOn : null;
  const canAnswer = !ended && !!prompt && canAnswerActivePrompt(ctl);
  const [peeking, setPeeking] = useState(false);

  // Restore sheet cleanly whenever a new prompt arrives
  useEffect(() => {
    setPeeking(false);
  }, [prompt?.id]);

  if (ended || (!prompt && !waitingFor)) return null;

  // Opponent's decision: non-blocking banner (docked in-flow outside runs so the board stays unobstructed)
  if (!prompt || !canAnswer) {
    const side = waitingFor ?? prompt?.side;
    const dockInSlot = Boolean(peekSlotEl && !gameState.activeRun);
    const isCorpWait = themeSide === 'corp';
    const waitingPill = (
      <div
        data-testid="mobile-prompt-waiting"
        className={
          dockInSlot
            ? `w-full sm:max-w-2xl sm:mx-auto border px-3 py-1.5 text-xs text-slate-200 shadow-lg text-center ${
                isCorpWait
                  ? 'corp-glass-panel border-sky-300/25 rounded-[8px] font-corp'
                  : 'bg-[#0a101b]/95 border-slate-700 rounded-[4px] font-mono text-slate-300'
              }`
            : `fixed inset-x-3 sm:max-w-2xl sm:mx-auto top-[calc(env(safe-area-inset-top)+3.25rem)] z-[50] border px-3 py-2 text-xs shadow-xl text-center backdrop-blur-md ${
                isCorpWait
                  ? 'corp-glass-panel border-sky-300/25 rounded-[8px] font-corp text-slate-200'
                  : 'bg-[#0a101b]/95 border-slate-700 rounded-[4px] font-mono text-slate-300'
              }`
        }
      >
        Waiting on the {side === 'corp' ? 'Corp' : 'Runner'} to decide…
      </div>
    );
    return dockInSlot && peekSlotEl ? createPortal(waitingPill, peekSlotEl) : waitingPill;
  }

  const isCorp = prompt.side === 'corp';
  const runContext = gameState.activeRun
    ? {
        serverName: runDestinationLabel(gameState),
        phase: gameState.activeRun.phase,
      }
    : undefined;

  return (
    <MobileBottomSheet
      open
      corpTheme={isCorp}
      title={
        isCorp ? (
          <span className="font-corp font-semibold text-sky-200">Corp Decision</span>
        ) : (
          <span className="font-cyber uppercase text-pink-400">Runner Decision</span>
        )
      }
      subtitle={
        runContext
          ? `Run on ${runContext.serverName} · ${runContext.phase.replace(/_/g, ' ')}`
          : prompt.message
      }
      accentClass={isCorp ? 'border-sky-300/50' : 'border-pink-500'}
      peeking={peeking}
      onTogglePeek={() => setPeeking(p => !p)}
      peekLabel="Decide"
      keepMountedWhilePeeking
      zIndexClass="z-[50]"
      contentClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      testId="mobile-prompt-sheet"
    >
      <PromptPanel
        {...promptPanelPropsFromController(ctl, onInspectCard)}
        docked
        embeddedInSheet
        runContext={runContext}
        className="flex-1 min-h-0 border-0 rounded-none shadow-none bg-transparent"
      />
    </MobileBottomSheet>
  );
};
