import { motion } from 'framer-motion';
import { ShieldAlert, X } from 'lucide-react';
import { CardInstance, HIDDEN_CORP, SideCode, getCardDefinition } from '../../core';
import { CardView } from './CardView';
import { AccessedCard } from '../savedGame';
import { shouldReduceMotion } from '../animations';

/** The cards the Runner accessed in the latest run, so accesses with nothing to decide are still seen. */
export function AccessedPanel({
  cards,
  onInspect,
  onClose,
  docked = false,
  className = '',
  themeSide = 'runner',
}: {
  /** As the viewer saw them: a card with no code (an R&D access seen by the Corp, rules 7.1.2) shows face down. */
  cards: AccessedCard[];
  onInspect: (card: CardInstance) => void;
  onClose: () => void;
  /** Render inline inside the desktop right sidebar instead of floating over the board. */
  docked?: boolean;
  /** Extra layout classes (e.g., sidebar flex ordering). */
  className?: string;
  /** Chrome theme: Obsidian Glass breach audit for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}) {
  const isCorpTheme = themeSide === 'corp';
  const prefersReduced = shouldReduceMotion();
  // Rules 7.1.5a: only cards with a trash cost can be trashed on access. Explains a
  // card the viewer can see that got no trash offer (agendas are stolen instead).
  const untrashable = cards.some(({ code }) => {
    if (!code) return false;
    const def = getCardDefinition(code);
    return def.type_code !== 'agenda' && def.trash_cost == null;
  });
  const corpShell = docked
    ? `shrink-0 w-full corp-glass-panel border border-rose-400/50 rounded-[12px] p-2.5 shadow-lg font-corp ${className}`
    : `fixed right-3 bottom-3 z-40 w-72 max-w-[calc(100vw-1.5rem)] corp-glass-panel border border-rose-400/50 rounded-[12px] p-3 shadow-2xl font-corp ${className}`;
  const runnerShell = docked
    ? `shrink-0 w-full bg-[#090d15]/95 border border-pink-700/80 rounded-[2px] p-2.5 shadow-lg font-mono ${className}`
    : `fixed right-3 bottom-3 z-40 w-72 max-w-[calc(100vw-1.5rem)] bg-[#090d15]/95 border border-pink-700/80 rounded-[2px] p-3 shadow-2xl font-mono ${className}`;

  return (
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, scale: docked ? 0.98 : 0.95, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={prefersReduced ? { duration: 0 } : { duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
      className={isCorpTheme ? corpShell : runnerShell}
      data-testid="accessed-panel"
    >
      <div className="flex items-center justify-between mb-2">
        {isCorpTheme ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-200">
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
            Breach Audit · {cards.length} {cards.length === 1 ? 'file' : 'files'} accessed
          </span>
        ) : (
          <span className="text-xs font-bold text-pink-300 uppercase tracking-wider">
            Accessed this run ({cards.length})
          </span>
        )}
        <button
          onClick={onClose}
          className={`text-slate-400 hover:text-white p-1 ${isCorpTheme ? 'rounded-[6px] hover:bg-white/[0.08]' : ''}`}
          aria-label="Dismiss accessed cards"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {cards.map(({ code }, i) => (
          <CardView
            key={`${code ?? 'hidden'}-${i}`}
            card={{ instanceId: `accessed-${i}`, cardCode: code ?? HIDDEN_CORP, isRezzed: true, advancementCounters: 0, tokens: {}, hostedCardIds: [] }}
            size="xs"
            notInstalled
            isFaceDown={!code}
            canPeek={!!code}
            plainBack
            onInspect={code ? onInspect : undefined}
          />
        ))}
      </div>
      {untrashable && <p className="text-[11px] text-slate-500 mt-1.5">Cards without a trash cost (most ice and operations) can&apos;t be trashed.</p>}
    </motion.div>
  );
}
