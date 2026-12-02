import React from 'react';
import { GameState, RunPhase } from '../../core/types/state';
import type { SideCode } from '../../core';
import { runDestinationLabel } from '../cardLabels';

const RUN_STEPS: { label: string; phases: RunPhase[] }[] = [
  { label: 'Approach', phases: ['initiation', 'approach_ice'] },
  { label: 'Encounter', phases: ['encounter_ice'] },
  { label: 'Pass', phases: ['movement'] },
  { label: 'Server', phases: ['approach_server'] },
  { label: 'Breach', phases: ['access', 'complete'] },
];

/**
 * Whose turn it is and where it stands: the turn's phases (Corp: draw,
 * action, discard; Runner: action, discard), or during a run its steps,
 * with the current one lit.
 */
export const PhaseTracker: React.FC<{ state: GameState; themeSide?: SideCode; expanded?: boolean }> = ({
  state,
  themeSide = 'runner',
  expanded = false,
}) => {
  const { activePlayer: side, activeRun: run, turnStep, turnNumber, winner } = state;
  const corp = side === 'corp';
  const isCorpTheme = themeSide === 'corp';
  const lit = corp
    ? isCorpTheme
      ? 'bg-sky-400 text-slate-950'
      : 'bg-cyan-500 text-black'
    : 'bg-pink-600 text-white';
  const stepHideClass = expanded ? 'hidden xl:inline' : 'hidden 2xl:inline';

  let title: string;
  let steps: string[];
  let current: string;
  if (winner) {
    title = 'Game over';
    steps = [];
    current = '';
  } else if (run) {
    // "Remote 2" rather than "Remote Server 2", so the bar stays compact on laptops
    title = `Run · ${runDestinationLabel(state, { compact: true })}`;
    steps = RUN_STEPS.map(s => s.label);
    current = RUN_STEPS.find(s => s.phases.includes(run.phase))?.label ?? '';
  } else {
    title = `Turn ${turnNumber} · ${corp ? 'Corp' : 'Runner'}`;
    steps = corp ? ['Draw', 'Action', 'Discard'] : ['Action', 'Discard'];
    current = turnStep?.kind === 'corp_draw' || turnStep?.kind === 'corp_turn_start' ? 'Draw' : turnStep?.kind === 'end_turn' ? 'Discard' : 'Action';
  }

  return (
    <div
      className={`flex items-center whitespace-nowrap border ${
        expanded
          ? 'h-[32px] gap-1.5 text-[12px] xl:text-[12.5px]'
          : 'gap-1 text-[11px] py-0.5'
      } ${
        isCorpTheme
          ? `rounded-full ${expanded ? 'px-3.5' : 'px-2.5'} font-corp font-semibold tabular-nums bg-white/[0.04] ${corp ? 'border-sky-400/40' : 'border-rose-400/40'}`
          : `rounded-[2px] ${expanded ? 'px-2.5' : 'px-1.5'} font-mono font-bold uppercase bg-[#05080e] ${corp ? 'border-cyan-700' : 'border-pink-700'}`
      }`}
      data-testid="phase-tracker"
    >
      <span className={corp ? (isCorpTheme ? 'text-sky-300' : 'text-cyan-300') : isCorpTheme ? 'text-rose-300' : 'text-pink-300'}>{title}</span>
      {steps.map(step => {
        const isCurrent = step === current;
        return (
          <React.Fragment key={step}>
            <span className={isCurrent ? 'text-slate-600' : `${stepHideClass} text-slate-600`}>›</span>
            <span
              className={`${isCorpTheme ? `${expanded ? 'px-2 py-0.5' : 'px-1.5'} rounded-full` : `${expanded ? 'px-1.5 py-0.5' : 'px-1'} rounded-[1px]`} ${isCurrent ? lit : `${stepHideClass} text-slate-500`}`}
              aria-current={isCurrent ? 'step' : undefined}
            >
              {step}
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
};
