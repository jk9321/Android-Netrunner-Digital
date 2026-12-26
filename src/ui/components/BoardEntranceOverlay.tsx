import React, { useEffect, useState } from 'react';
import { CardInstance, FactionCode, SideCode, cardDef } from '../../core';
import { FLIP_CARDS, getCardBackUrl, getCardFaceImageUrl, getCardImageUrl } from '../../data/cards';
import { DeckList, deckCodes } from '../../data/decks';
import { FACTION_LABEL } from '../cardLabels';
import { CardArtImage, preloadCardImagesTracked } from './CardArtImage';

/** Collects unique art URLs for game start: backs, both identities (+ flip backs), and the decks allowed to warm. */
export function collectGameStartArtUrls(
  corpIdentity: CardInstance,
  runnerIdentity: CardInstance,
  decksToWarm: readonly (DeckList | null | undefined)[],
): string[] {
  const urls = new Set<string>([getCardBackUrl('corp'), getCardBackUrl('runner')]);
  const addCodeWithFlips = (code: string) => {
    if (!code) return;
    urls.add(getCardImageUrl(code));
    const flip = FLIP_CARDS[code];
    if (flip) {
      flip.backs.forEach((_, i) => urls.add(getCardImageUrl(`${code}-${i}`)));
    }
  };

  addCodeWithFlips(corpIdentity.cardCode);
  addCodeWithFlips(runnerIdentity.cardCode);

  for (const deck of decksToWarm) {
    if (!deck) continue;
    try {
      const spec = deckCodes(deck);
      addCodeWithFlips(spec.identity);
      for (const code of spec.cards) addCodeWithFlips(code);
    } catch {
      // Skip unresolvable custom entries safely
    }
  }
  return [...urls];
}

/**
 * True when a match is freshly starting (initial Turn 1 mulligan state, not a resumed save or mid-game reload)
 * and motion is enabled.
 */
export function shouldPlayBoardEntrance(
  state: Pick<import('../../core').GameState, 'turnNumber' | 'pendingPrompts' | 'winner'>,
  resumedFromSave: boolean,
  reducedMotion: boolean,
): boolean {
  if (resumedFromSave || reducedMotion || state.winner) return false;
  return state.turnNumber <= 1 && state.pendingPrompts.some(p => p.kind === 'mulligan');
}

export type BoardBootStage = 'standby' | 'online' | 'dock';

/** Solid faction-matched styling for the mini sync bar and status text (matches FACTION_COLOR in cardLabels.ts). */
const FACTION_SYNC_THEME: Record<FactionCode, { bar: string; text: string; glow: string }> = {
  'haas-bioroid': { bar: 'bg-violet-400', text: 'text-violet-300', glow: 'shadow-[0_0_10px_rgba(167,139,250,0.65)]' },
  jinteki: { bar: 'bg-red-500', text: 'text-red-300', glow: 'shadow-[0_0_10px_rgba(239,68,68,0.65)]' },
  nbn: { bar: 'bg-amber-400', text: 'text-amber-300', glow: 'shadow-[0_0_10px_rgba(251,191,36,0.65)]' },
  'weyland-consortium': { bar: 'bg-emerald-400', text: 'text-emerald-300', glow: 'shadow-[0_0_10px_rgba(52,211,153,0.65)]' },
  'neutral-corp': { bar: 'bg-sky-400', text: 'text-sky-300', glow: 'shadow-[0_0_10px_rgba(56,189,248,0.6)]' },
  anarch: { bar: 'bg-orange-500', text: 'text-orange-300', glow: 'shadow-[0_0_10px_rgba(249,115,22,0.65)]' },
  criminal: { bar: 'bg-blue-400', text: 'text-blue-300', glow: 'shadow-[0_0_10px_rgba(96,165,250,0.65)]' },
  shaper: { bar: 'bg-lime-400', text: 'text-lime-300', glow: 'shadow-[0_0_10px_rgba(163,230,53,0.65)]' },
  'neutral-runner': { bar: 'bg-pink-400', text: 'text-pink-300', glow: 'shadow-[0_0_10px_rgba(244,114,182,0.6)]' },
};

export interface BoardEntranceOverlayProps {
  corpIdentity: CardInstance;
  runnerIdentity: CardInstance;
  corpDeckName?: string;
  runnerDeckName?: string;
  /** The side the local player is sitting in (determines the faction color of the mini sync bar). */
  playerSide: SideCode;
  /** True when Corp sits on the bottom half of the tabletop (Corp POV): red/pink curtain top, blue curtain bottom. */
  corpOnBottom: boolean;
  /** Unique image URLs warmed in parallel right as the match boots. */
  preloadUrls: readonly string[];
  /** Syncs the underlying board's "coming online" power-up stages around the docking cards. */
  onBootStageChange?: (stage: BoardBootStage | null) => void;
  onDone: () => void;
}

type EntranceStage = 'lock' | 'part' | 'dock';

interface DockTarget {
  dx: number;
  dy: number;
  scale: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

const CENTER_CARD_W = 112;
const CENTER_CARD_H = 156;
const CENTER_OFFSET_X = 88;
const LOCK_DURATION_MS = 460;
const BOARD_ONLINE_MS = 530;
const DOCK_HANDOFF_MS = 860;
const FINISH_MS = 1360;

function measureDockTarget(
  selector: string,
  fromCx: number,
  fromCy: number,
  fallbackYRatio: number,
): DockTarget {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const el = typeof document !== 'undefined' ? document.querySelector<HTMLElement>(selector) : null;
  const rect = el?.getBoundingClientRect();
  if (rect && rect.width > 16 && rect.height > 16) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return {
      dx: cx - fromCx,
      dy: cy - fromCy,
      scale: Math.max(0.45, Math.min(1.25, rect.width / CENTER_CARD_W)),
      cx,
      cy,
      width: rect.width,
      height: rect.height,
    };
  }
  const cx = vw / 2;
  const cy = vh * fallbackYRatio;
  return {
    dx: cx - fromCx,
    dy: cy - fromCy,
    scale: 0.55,
    cx,
    cy,
    width: CENTER_CARD_W * 0.55,
    height: CENTER_CARD_H * 0.55,
  };
}

/**
 * Non-blocking Aperture Split & Deal entrance that bookends GameOverModal's Signal Aperture.
 * Top/bottom curtains always match the live board orientation:
 * - Runner POV (corpOnBottom=false): Corp blue top, Runner red/pink bottom.
 * - Corp POV   (corpOnBottom=true):  Runner red/pink top, Corp blue bottom.
 * The mini loading bar matches the player's own faction, and the board powers online around the
 * docking cards right as the curtains open. Card art preloads in parallel and never stalls clicks.
 */
export const BoardEntranceOverlay: React.FC<BoardEntranceOverlayProps> = ({
  corpIdentity,
  runnerIdentity,
  corpDeckName,
  runnerDeckName,
  playerSide,
  corpOnBottom,
  preloadUrls,
  onBootStageChange,
  onDone,
}) => {
  const [stage, setStage] = useState<EntranceStage>('lock');
  const [syncRatio, setSyncRatio] = useState<number>(preloadUrls.length === 0 ? 1 : 0.12);
  const [targets, setTargets] = useState<{ corp: DockTarget; runner: DockTarget } | null>(null);

  const topSide: SideCode = corpOnBottom ? 'runner' : 'corp';
  const bottomSide: SideCode = corpOnBottom ? 'corp' : 'runner';

  const corpDef = cardDef(corpIdentity);
  const runnerDef = cardDef(runnerIdentity);
  const corpImg = getCardFaceImageUrl(corpIdentity);
  const runnerImg = getCardFaceImageUrl(runnerIdentity);

  const playerFaction: FactionCode =
    playerSide === 'corp' ? corpDef.faction_code : runnerDef.faction_code;
  const syncTheme = FACTION_SYNC_THEME[playerFaction] ?? FACTION_SYNC_THEME['neutral-corp'];

  useEffect(() => {
    onBootStageChange?.('standby');
    const cancelPreload = preloadCardImagesTracked(preloadUrls, (done, total) => {
      if (total > 0) setSyncRatio(prev => Math.max(prev, done / total));
    });

    const tFill = window.setTimeout(() => setSyncRatio(1), 60);
    const tPart = window.setTimeout(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const midY = vh / 2 - 14;
      const corpStartCx = vw / 2 - CENTER_OFFSET_X;
      const runnerStartCx = vw / 2 + CENTER_OFFSET_X;
      setTargets({
        corp: measureDockTarget('[data-testid="corp-identity"]', corpStartCx, midY, corpOnBottom ? 0.78 : 0.22),
        runner: measureDockTarget('[data-testid="runner-identity"]', runnerStartCx, midY, corpOnBottom ? 0.22 : 0.78),
      });
      setStage('part');
    }, LOCK_DURATION_MS);

    const tOnline = window.setTimeout(() => onBootStageChange?.('online'), BOARD_ONLINE_MS);
    const tDock = window.setTimeout(() => {
      setStage('dock');
      onBootStageChange?.('dock');
    }, DOCK_HANDOFF_MS);
    const tDone = window.setTimeout(() => {
      onBootStageChange?.(null);
      onDone();
    }, FINISH_MS);

    return () => {
      cancelPreload();
      window.clearTimeout(tFill);
      window.clearTimeout(tPart);
      window.clearTimeout(tOnline);
      window.clearTimeout(tDock);
      window.clearTimeout(tDone);
      onBootStageChange?.(null);
    };
    // Run once for this entrance mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const opening = stage !== 'lock';
  const docked = stage === 'dock';

  const curtainTone = (side: SideCode, edge: 'top' | 'bottom') =>
    side === 'corp'
      ? edge === 'top'
        ? 'bg-gradient-to-b from-[#060c16] to-[#0a1628] border-b border-sky-400/70 shadow-[0_2px_20px_rgba(56,189,248,0.28)]'
        : 'bg-gradient-to-t from-[#060c16] to-[#0a1628] border-t border-sky-400/70 shadow-[0_-2px_20px_rgba(56,189,248,0.28)]'
      : edge === 'top'
        ? 'bg-gradient-to-b from-[#120710] to-[#1d0a17] border-b border-pink-500/75 shadow-[0_2px_20px_rgba(255,0,60,0.3)]'
        : 'bg-gradient-to-t from-[#120710] to-[#1d0a17] border-t border-pink-500/75 shadow-[0_-2px_20px_rgba(255,0,60,0.3)]';

  const corpTransform =
    opening && targets
      ? `translate3d(${targets.corp.dx}px, ${targets.corp.dy}px, 0) scale(${targets.corp.scale})`
      : 'translate3d(0, 0, 0) scale(1)';
  const runnerTransform =
    opening && targets
      ? `translate3d(${targets.runner.dx}px, ${targets.runner.dy}px, 0) scale(${targets.runner.scale})`
      : 'translate3d(0, 0, 0) scale(1)';

  return (
    <div
      data-testid="board-entrance-overlay"
      data-entrance-stage={stage}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none overflow-hidden select-none"
    >
      {/* Top Aperture Curtain */}
      <div
        data-testid="entrance-curtain-top"
        data-side={topSide}
        className={`fx-entrance-curtain fixed left-0 right-0 top-0 h-1/2 ${curtainTone(topSide, 'top')} ${
          opening ? 'fx-entrance-curtain-top-open' : ''
        }`}
      />

      {/* Bottom Aperture Curtain */}
      <div
        data-testid="entrance-curtain-bottom"
        data-side={bottomSide}
        className={`fx-entrance-curtain fixed left-0 right-0 bottom-0 h-1/2 ${curtainTone(bottomSide, 'bottom')} ${
          opening ? 'fx-entrance-curtain-bot-open' : ''
        }`}
      />

      {/* Center VS Divider & Faction-Colored Hairline Sync Bar (Beat 1 only) */}
      <div
        className={`fixed inset-0 flex flex-col items-center justify-center transition-opacity duration-200 ${
          opening ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="h-[172px] flex items-center justify-center relative">
          <div
            className={`w-[1px] h-32 ${
              corpOnBottom
                ? 'bg-gradient-to-b from-pink-500/80 via-slate-200/50 to-sky-400/80'
                : 'bg-gradient-to-b from-sky-400/80 via-slate-200/50 to-pink-500/80'
            }`}
          />
          <div className="absolute px-2 py-0.5 rounded bg-[#070b12] border border-slate-700/90 text-[10px] font-cyber font-bold tracking-widest text-slate-200 shadow-lg">
            VS
          </div>
        </div>
        <div className="mt-4 w-56 text-center space-y-1.5">
          <div className={`text-[10px] font-mono uppercase tracking-[0.2em] ${syncTheme.text}`}>
            {syncRatio >= 1 ? 'NETWORK LINKED' : 'SYNCING DECKS'}
          </div>
          <div className="h-[2.5px] w-full rounded-full bg-slate-800/90 overflow-hidden">
            <div
              data-testid="entrance-sync-bar"
              data-faction={playerFaction}
              className={`h-full origin-left ${syncTheme.bar} ${syncTheme.glow} transition-transform duration-300 ease-out`}
              style={{ transform: `scaleX(${Math.max(0.12, Math.min(1, syncRatio))})` }}
            />
          </div>
        </div>
      </div>

      {/* Flying Corp Identity Card */}
      <div
        data-testid="entrance-card-corp"
        style={{
          left: `calc(50% - ${CENTER_OFFSET_X + CENTER_CARD_W / 2}px)`,
          top: `calc(50% - ${14 + CENTER_CARD_H / 2}px)`,
          width: `${CENTER_CARD_W}px`,
          height: `${CENTER_CARD_H}px`,
          transform: corpTransform,
        }}
        className={`fx-entrance-fly-card fixed rounded-[6px] border-2 border-sky-400/85 bg-[#0a1322] overflow-hidden shadow-[0_0_32px_rgba(56,189,248,0.35)] ${
          docked ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <CardArtImage src={corpImg} alt={corpDef.title} def={corpDef} loading="eager" className="w-full h-full object-cover" />
        <div
          className={`absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-[#060b14] via-[#060b14]/85 to-transparent transition-opacity duration-150 ${
            opening ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div className="text-[9px] font-corp font-semibold text-sky-300 uppercase tracking-wider truncate">
            {FACTION_LABEL[corpDef.faction_code] ?? 'Corp'}
          </div>
          <div className="text-[10px] font-corp font-bold text-white leading-tight truncate">
            {corpDeckName || corpDef.title}
          </div>
        </div>
      </div>

      {/* Flying Runner Identity Card */}
      <div
        data-testid="entrance-card-runner"
        style={{
          left: `calc(50% + ${CENTER_OFFSET_X - CENTER_CARD_W / 2}px)`,
          top: `calc(50% - ${14 + CENTER_CARD_H / 2}px)`,
          width: `${CENTER_CARD_W}px`,
          height: `${CENTER_CARD_H}px`,
          transform: runnerTransform,
        }}
        className={`fx-entrance-fly-card fixed rounded-[3px] border-2 border-pink-500/85 bg-[#0e0812] overflow-hidden shadow-[0_0_32px_rgba(255,0,60,0.35)] ${
          docked ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <CardArtImage src={runnerImg} alt={runnerDef.title} def={runnerDef} loading="eager" className="w-full h-full object-cover" />
        <div
          className={`absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-[#0b060d] via-[#0b060d]/85 to-transparent transition-opacity duration-150 ${
            opening ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div className="text-[9px] font-mono font-bold text-pink-300 uppercase tracking-wider truncate">
            {FACTION_LABEL[runnerDef.faction_code] ?? 'Runner'}
          </div>
          <div className="text-[10px] font-mono font-bold text-white leading-tight truncate">
            {runnerDeckName || runnerDef.title}
          </div>
        </div>
      </div>

      {/* Dock Halo Pulses on Real Anchors (Beat 3) */}
      {docked && targets && (
        <>
          <div
            style={{
              left: `${targets.corp.cx - targets.corp.width / 2}px`,
              top: `${targets.corp.cy - targets.corp.height / 2}px`,
              width: `${targets.corp.width}px`,
              height: `${targets.corp.height}px`,
            }}
            className="fx-entrance-dock-pulse fixed rounded-[5px] border-2 border-sky-400 shadow-[0_0_18px_rgba(56,189,248,0.55)]"
          />
          <div
            style={{
              left: `${targets.runner.cx - targets.runner.width / 2}px`,
              top: `${targets.runner.cy - targets.runner.height / 2}px`,
              width: `${targets.runner.width}px`,
              height: `${targets.runner.height}px`,
            }}
            className="fx-entrance-dock-pulse fixed rounded-[3px] border-2 border-pink-500 shadow-[0_0_18px_rgba(255,0,60,0.55)]"
          />
        </>
      )}
    </div>
  );
};
