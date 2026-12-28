import React, { useEffect, useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { SideCode } from '../../core';
import { ArrowRightLeft } from 'lucide-react';

interface HandoffScreenProps {
  to: SideCode;
  /** Why the screen is changing hands. */
  reason: 'turn' | 'decision' | 'rez';
  onReady: () => void;
}

const REASON: Record<HandoffScreenProps['reason'], string> = {
  turn: 'It is their move.',
  decision: 'They have a decision to make.',
  rez: 'The Runner is approaching: the Corp may rez.',
};

const ARM_DELAY_MS = 350;

/** Pass and play: hides the board until the other player has the screen. */
export const HandoffScreen: React.FC<HandoffScreenProps> = ({ to, reason, onReady }) => {
  const isCorp = to === 'corp';
  const headingId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [armed, setArmed] = useState(false);

  // Brief arm delay prevents a stray Space/Enter or double-tap at turn end from immediately exposing the next player's hand.
  useEffect(() => {
    setArmed(false);
    const timer = window.setTimeout(() => {
      setArmed(true);
    }, ARM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [to, reason]);

  useEffect(() => {
    if (armed) buttonRef.current?.focus();
  }, [armed]);

  return (
    <div
      className="fixed inset-0 z-[110] bg-cyber-darker flex items-center justify-center p-6"
      data-testid="handoff"
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.25 }}
        className={`max-w-md w-full text-center border p-8 shadow-2xl ${
          isCorp
            ? 'corp-glass-panel rounded-[12px] font-corp border-sky-400/50 shadow-cyan-950/60'
            : 'rounded-[2px] font-mono bg-[#090d15] border-pink-600/80 shadow-pink-950/60'
        }`}
      >
        <ArrowRightLeft className={`w-10 h-10 mx-auto mb-4 ${isCorp ? 'text-sky-300' : 'text-pink-400'}`} />
        <h2
          id={headingId}
          className={`text-xl mb-2 ${
            isCorp ? 'font-corp font-bold tracking-wide text-sky-300' : 'font-cyber font-black tracking-widest text-pink-400'
          }`}
        >
          {isCorp ? 'Pass to the Corp' : 'PASS TO THE RUNNER'}
        </h2>
        <p className="text-sm text-slate-300 mb-6">{REASON[reason]}</p>
        <button
          ref={buttonRef}
          onClick={onReady}
          disabled={!armed}
          data-testid="handoff-ready"
          className={`px-6 py-3 font-bold text-white active:translate-y-[1px] disabled:opacity-60 transition-opacity ${
            isCorp
              ? 'rounded-[8px] bg-sky-600 hover:bg-sky-500 border border-sky-400/60'
              : 'rounded-[2px] bg-pink-700 hover:bg-pink-600 border-b-2 border-pink-500 active:border-b-[1px]'
          }`}
        >
          I'm the {isCorp ? 'Corp' : 'Runner'}: show my screen
        </button>
      </motion.div>
    </div>
  );
};
