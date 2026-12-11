import { useMemo, useRef } from 'react';
import { CardInstance, GameState, cardDef, findCardAnywhere } from '../../core';
import { canSeeCorpSecrets, canSeeRunnerSecrets, Viewer } from '../viewer';
import { AutoFitArea } from './AutoFitArea';
import { CardView } from './CardView';
import { breakerTypes } from './IceTypeIcons';
import { Pile } from './Pile';
import { RigView } from './RigView';
import { SectorRimTrace } from './SectorRimTrace';
import { SideStrip } from './SideStrip';
import { IdentityPulseRing } from './TableFxOverlay';
import type { ZoneId } from './ZoneViewer';

interface RunnerBoardProps {
  gameState: GameState;
  viewer: Viewer;
  onInspectCard: (card: CardInstance) => void;
  onOpenZone: (zone: ZoneId) => void;
  isShiftActive: boolean;
  /** True when Runner sits on the top half of the tabletop (SideStrip along the top edge, Programs facing Corp ice below). */
  mirrored?: boolean;
  /** Optional centerline HUD (ScoreBoard + PhaseTracker) rendered in the open strip beside the tab when Runner is on the bottom. */
  centerHud?: React.ReactNode;
}

/** Runner sector: full-width RigView with Stack/Heap piles and SideStrip. */
export function RunnerBoard({
  gameState,
  viewer,
  onInspectCard,
  onOpenZone,
  isShiftActive,
  mirrored = false,
  centerHud,
}: RunnerBoardProps) {
  const runnerTabRef = useRef<HTMLDivElement>(null);
  const runnerChassisRef = useRef<HTMLElement>(null);
  const { corp, runner, activePlayer, winner } = gameState;

  // Resolve a Corp ice (or rig card) label for hosted trojans and chosen-ice hardware like Boomerang
  const linkedCardLabel = (targetId: string | undefined): string | undefined => {
    if (!targetId) return undefined;
    const server = Object.values(corp.servers).find(s => s.ice.some(i => i.instanceId === targetId));
    const index = server ? server.ice.findIndex(i => i.instanceId === targetId) : -1;
    if (!server || index < 0) {
      // Hosted on one of the Runner's own cards (Gamdragon Pro on an icebreaker)
      const host = findCardAnywhere(gameState, targetId);
      return host ? cardDef(host).title : undefined;
    }
    const ice = server.ice[index];
    const name = ice.isRezzed || canSeeCorpSecrets(viewer) ? cardDef(ice).title : 'unrezzed ice';
    // Several unrezzed ice in one server look alike, so say which one (ice 1 is innermost)
    return `${server.name} ice ${index + 1} · ${name}`;
  };
  const iceHostLabel = (card: CardInstance): string | undefined => linkedCardLabel(card.hostedOnId);
  const iceChosenLabel = (card: CardInstance): string | undefined => linkedCardLabel(card.chosenCardId);

  const rigView = useMemo(
    () => (
      <RigView
        rig={runner.rig}
        onInspectCard={onInspectCard}
        hostLabel={iceHostLabel}
        chosenLabel={iceChosenLabel}
        breaks={breakerTypes}
        canSeeSecrets={canSeeRunnerSecrets(viewer)}
        mirrored={mirrored}
        aside={
          <>
            <div data-testid="runner-identity" className="relative shrink-0">
              <CardView card={runner.identity} size="fit" notInstalled onInspect={onInspectCard} />
              <IdentityPulseRing side="runner" />
            </div>
            <div className="flex items-start gap-1.5">
              <Pile
                label="Stack"
                count={runner.stack.length}
                side="runner"
                size="fit-sm"
                onClick={gameState.winner ? () => onOpenZone('stack') : undefined}
                testId="pile-stack"
              />
              <Pile
                label="Heap"
                count={runner.heap.length}
                side="runner"
                topCard={runner.heap[runner.heap.length - 1]}
                size="fit-sm"
                onClick={() => onOpenZone('heap')}
                testId="pile-heap"
              />
            </div>
          </>
        }
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gameState, viewer, mirrored],
  );

  return (
    <div className="flex-none lg:max-h-[55%] min-h-0 flex flex-col min-w-0 relative">
      <SectorRimTrace side="runner" isActive={isShiftActive} tabRef={runnerTabRef} chassisRef={runnerChassisRef} />
      <div className="flex items-end justify-between gap-2 min-w-0 z-10">
        <div
          ref={runnerTabRef}
          data-board-tab="runner"
          className={`inline-flex items-center gap-1.5 px-2.5 ${centerHud ? 'h-[28px]' : 'py-0.5'} text-[11px] font-bold tracking-widest uppercase rounded-t-[2px] bg-pink-950/80 border border-pink-800/80 border-b-0 text-pink-400 shrink-0 -mb-[1px] font-mono`}
        >
          <span>// RUNNER RIG</span>
          {activePlayer === 'runner' && !winner && <span className="text-[10px] text-pink-300 font-semibold">[RIG_LINKED]</span>}
        </div>
        {centerHud && (
          <div
            data-testid="centerline-hud"
            className="flex-1 min-w-0 flex items-center justify-between gap-2 pl-2 -mt-[6px] pb-[2px] h-[34px] overflow-hidden"
          >
            {centerHud}
          </div>
        )}
      </div>
      <section
        ref={runnerChassisRef}
        id="runner-board"
        className={`${activePlayer === 'runner' && !winner ? 'turn-active ' : ''}flex-1 min-h-0 flex flex-col gap-1.5 bg-gradient-to-b from-[#0d141e] to-[#080c13] border border-pink-900/60 rounded-[2px] rounded-tl-none hud-frame hud-runner p-2 shadow-2xl relative w-full min-w-0`}
      >
        {mirrored && <SideStrip side="runner" edge="top" state={gameState} viewer={viewer} onInspect={onInspectCard} onOpenZone={onOpenZone} />}

        {/* Runner Rig (Installed Programs, Hardware, Resources) */}
        <AutoFitArea className="flex-1 min-w-0 min-h-0 overflow-auto">
          {rigView}
        </AutoFitArea>

        {!mirrored && <SideStrip side="runner" edge="bottom" state={gameState} viewer={viewer} onInspect={onInspectCard} onOpenZone={onOpenZone} />}
      </section>
    </div>
  );
}
