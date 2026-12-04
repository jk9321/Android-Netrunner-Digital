import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SideCode } from '../../core';
import { shouldReduceMotion } from '../animations';

interface TurnBannerProps {
  activePlayer: SideCode;
  /** The side the person plays against the computer or online opponent; null in two-player local games. */
  humanSide: SideCode | null;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}

const SHOW_MS = 1400;

/** A brief "Your turn" flash when the computer or online opponent hands the turn back to the person. */
export const TurnBanner: React.FC<TurnBannerProps> = ({ activePlayer, humanSide, themeSide }) => {
  const previous = useRef(activePlayer);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const changed = previous.current !== activePlayer;
    previous.current = activePlayer;
    if (!changed || !humanSide || activePlayer !== humanSide) return;
    setShown(n => n + 1);
  }, [activePlayer, humanSide]);

  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!shown) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown]);

  const isCorp = (themeSide ?? humanSide) === 'corp';
  const reduced = shouldReduceMotion();
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key={shown}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scaleX: 0.88 }}
          animate={{ opacity: 1, scaleX: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.2 }}
          className="fixed inset-x-0 top-1/3 z-[45] flex justify-center pointer-events-none"
          data-testid="turn-banner"
          aria-live="polite"
        >
          <div
            className={
              isCorp
                ? 'px-10 py-3 rounded-full border border-sky-400/60 bg-[#0b1526]/95 shadow-2xl backdrop-blur-md font-corp font-semibold tracking-[0.22em] text-xl uppercase text-sky-200'
                : 'px-10 py-3 rounded-[2px] border-y-2 border-x border-slate-800 border-y-pink-500 bg-[#090d15]/95 shadow-2xl backdrop-blur-md font-cyber font-black tracking-[0.35em] text-2xl text-pink-400'
            }
          >
            YOUR TURN
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
