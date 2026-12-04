import React from 'react';
import { SideCode } from '../../core';
import { AgendaDiamondIcon } from './CreditIcon';
import { StatTumbler } from './StatTumbler';
import type { ZoneId } from './ZoneViewer';
import { useStatCallout } from '../tableFx';
import { StatCalloutTag } from './TableFxOverlay';

interface ScoreBoardProps {
  corpScore: number;
  runnerScore: number;
  onOpenZone?: (zone: ZoneId) => void;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
  /** Larger 32px-tall layout spanning the tabletop centerline channel between the two boards. */
  centerline?: boolean;
}

/** Corp vs Runner agenda-point scoreboard; clicking either score opens that side's score area. */
export const ScoreBoard: React.FC<ScoreBoardProps> = ({
  corpScore,
  runnerScore,
  onOpenZone,
  themeSide = 'runner',
  centerline = false,
}) => {
  const isCorpTheme = themeSide === 'corp';
  const corpScoreFx = useStatCallout('corp-score');
  const runnerScoreFx = useStatCallout('runner-score');
  const pillH = centerline
    ? 'h-[26px] px-2.5 xl:px-3 text-[13px] xl:text-[14px]'
    : 'h-[26px] px-2 sm:px-2.5 text-xs';
  const iconSize = centerline ? 'w-4 h-4 mr-1.5' : 'w-3.5 h-3.5 mr-1';
  const labelSize = centerline ? 'text-[11px] xl:text-[12px]' : 'text-[10px] xl:text-[11px]';

  return (
    <div
      data-testid="scoreboard"
      className={`flex items-center border shadow-inner shrink-0 ${
        centerline
          ? 'h-[32px] gap-2 xl:gap-2.5 px-2.5 xl:px-3'
          : 'gap-1.5 sm:gap-2 p-1 2xl:gap-3'
      } ${
        isCorpTheme
          ? 'bg-white/[0.04] border-sky-300/20 rounded-full'
          : 'bg-[#04070c] border-slate-700/90 rounded-[2px]'
      }`}
    >
      <div className="flex items-center gap-1.5">
        <span
          className={`${labelSize} hidden sm:inline ${
            isCorpTheme ? 'font-corp font-semibold text-sky-300' : 'font-bold text-cyan-400 font-mono tracking-wider'
          }`}
        >
          {isCorpTheme ? 'Corp' : 'CORP'}
        </span>
        <button
          type="button"
          data-testid="header-corp-score"
          onClick={() => onOpenZone?.('corp-score')}
          title="Corp agenda points — browse scored agendas"
          aria-label="Browse Corp score area"
          className={`flex items-center whitespace-nowrap ${pillH} border hover:brightness-110 active:translate-y-[1px] font-bold shadow transition cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 ${
            corpScoreFx ? 'fx-score-cue' : ''
          } ${
            isCorpTheme
              ? 'rounded-full bg-sky-400/15 border-sky-400/45 hover:border-sky-300 text-sky-100'
              : 'rounded-[2px] bg-gradient-to-b from-cyan-950/90 to-cyan-950/40 border-cyan-700/80 hover:border-cyan-500 text-cyan-300'
          }`}
        >
          <AgendaDiamondIcon className={`${iconSize} ${isCorpTheme ? 'text-sky-300' : 'text-cyan-400'}`} />
          <StatTumbler value={corpScore} /> / 7
        </button>
        <StatCalloutTag slot="corp-score" boardSide="corp" position="inline" />
      </div>
      <div className={`text-slate-400 font-bold ${centerline ? 'text-[11px]' : 'text-[10px]'} px-0.5 ${isCorpTheme ? 'font-corp' : 'uppercase font-mono'}`}>vs</div>
      <div className="flex items-center gap-1.5">
        <StatCalloutTag slot="runner-score" boardSide="runner" position="inline" />
        <button
          type="button"
          data-testid="header-runner-score"
          onClick={() => onOpenZone?.('runner-score')}
          title="Runner agenda points — browse stolen agendas"
          aria-label="Browse Runner score area"
          className={`flex items-center whitespace-nowrap ${pillH} border hover:brightness-110 active:translate-y-[1px] font-bold shadow transition cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pink-400 ${
            runnerScoreFx ? 'fx-score-cue' : ''
          } ${
            isCorpTheme
              ? 'rounded-full bg-rose-500/15 border-rose-400/45 hover:border-rose-300 text-rose-200'
              : 'rounded-[2px] bg-gradient-to-b from-pink-950/90 to-pink-950/40 border-pink-700/80 hover:border-pink-500 text-pink-300'
          }`}
        >
          <AgendaDiamondIcon className={`${iconSize} text-pink-400`} />
          <StatTumbler value={runnerScore} /> / 7
        </button>
        <span
          className={`${labelSize} hidden sm:inline ${centerline ? 'xl:hidden' : '2xl:hidden'} ${
            isCorpTheme ? 'font-corp font-semibold text-rose-300' : 'font-bold text-pink-400 font-mono tracking-wider'
          }`}
        >
          {isCorpTheme ? 'Run' : 'RUN'}
        </span>
        <span
          className={`${labelSize} hidden ${centerline ? 'xl:inline' : '2xl:inline'} ${
            isCorpTheme ? 'font-corp font-semibold text-rose-300' : 'font-bold text-pink-400 font-mono tracking-wider'
          }`}
        >
          {isCorpTheme ? 'Runner' : 'RUNNER'}
        </span>
      </div>
    </div>
  );
};
