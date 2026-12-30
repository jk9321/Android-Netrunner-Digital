import React, { useMemo } from 'react';
import { RunnerRig } from '../../core/types/state';
import { CardInstance } from '../../core/types/card';
import { CardView } from './CardView';
import { getCardScript } from '../../core';
import { Cpu, Crosshair, HardDrive, Link2, Users } from 'lucide-react';
import { clearHostLink, lightHostLink, useHostLinkLit } from '../hostLinks';
import type { IceSubtype } from '../../core/scripts/types';
import { ScrollEdgeContainer } from './ScrollEdgeCue';
import { shouldReduceMotion } from '../animations';
import { useVirusPurge } from '../tableFx';

interface RigViewProps {
  rig: RunnerRig;
  onInspectCard?: (card: CardInstance) => void;
  /** The Runner's identity, Stack and Heap, shown beside the rig. */
  aside?: React.ReactNode;
  /** What a hosted card sits on: Corp ice (Botulus, "R&D ice 1 · Ice Wall") or a rig card (Gamdragon Pro on a breaker). */
  hostLabel?: (card: CardInstance) => string | undefined;
  /** What a targeting card chose on install (Boomerang, "R&D ice 1 · Biawak"). */
  chosenLabel?: (card: CardInstance) => string | undefined;
  /** The ice types an icebreaker breaks, shown as icons on it. */
  breaks?: (card: CardInstance) => IceSubtype[];
  /** May the viewer see cards hosted facedown (Read-Write Share)? */
  canSeeSecrets?: boolean;
  /** True when the Runner board sits on the top half: Hardware/Resources on top, Programs along the bottom facing Corp ice. */
  mirrored?: boolean;
}

/** An installed card, with any cards hosted faceup on it (Bling, Madani, Detente) tucked beneath. */
const RigCard: React.FC<{
  card: CardInstance;
  onInspect?: (card: CardInstance) => void;
  hostLabel?: string;
  chosenLabel?: string;
  breaks?: IceSubtype[];
  canSeeSecrets?: boolean;
}> = ({ card, onInspect, hostLabel, chosenLabel, breaks = [], canSeeSecrets = true }) => {
  const hosted = card.hostedCards ?? [];
  const faceDown = !!getCardScript(card.cardCode)?.hostedFaceDown;
  const lit = useHostLinkLit(card.instanceId);
  // Hover a hosted card, its host, or a targeting card (Boomerang) and both outline together
  const linkedIds = [
    ...(card.hostedOnId ? [card.hostedOnId] : []),
    ...(card.chosenCardId ? [card.chosenCardId] : []),
    ...card.hostedCardIds,
  ];
  const link = linkedIds.length > 0 ? [card.instanceId, ...linkedIds] : null;
  const linkProps = link
    ? { onMouseEnter: () => lightHostLink(link), onMouseLeave: clearHostLink }
    : {};
  const hostBadge = card.hostedOnId ? (
    <div
      data-tip={`Hosted on ${hostLabel ?? 'another card'}`}
      className="pointer-events-auto max-w-full min-w-0 flex items-center gap-[0.2em] rounded bg-pink-950/95 border border-pink-500 px-[0.2em] text-[0.8em] leading-[1.3em] font-bold text-pink-100"
    >
      <Link2 className="w-[1.1em] h-[1.1em] shrink-0" />
      <span className="truncate">{hostLabel ? `On ${hostLabel}` : 'Hosted'}</span>
    </div>
  ) : null;
  const chosenBadge = card.chosenCardId ? (
    <div
      data-testid={`chosen-target-${card.instanceId}`}
      data-tip={`Chosen ice: ${chosenLabel ?? 'installed ice'}`}
      className="pointer-events-auto max-w-full min-w-0 flex items-center gap-[0.2em] rounded bg-amber-950/95 border border-amber-400 px-[0.2em] text-[0.8em] leading-[1.3em] font-bold text-amber-100"
    >
      <Crosshair className="w-[1.1em] h-[1.1em] shrink-0 text-amber-300" />
      <span className="truncate">{chosenLabel ?? 'Chosen ice'}</span>
    </div>
  ) : null;
  const tag =
    hostBadge && chosenBadge ? (
      <div className="flex flex-col gap-[0.2em] max-w-full min-w-0">
        {hostBadge}
        {chosenBadge}
      </div>
    ) : (
      hostBadge ?? chosenBadge ?? undefined
    );
  const face = (
    <div
      className={`relative rounded-[2px] ${lit ? 'host-link-lit' : ''}`}
      {...linkProps}
      data-testid={card.hostedOnId ? `on-host-${card.instanceId}` : undefined}
    >
      <CardView
        card={card}
        size="fit"
        onInspect={onInspect}
        typeIcons={breaks}
        tag={tag}
      />
    </div>
  );
  if (hosted.length === 0) return face;
  const grid = hosted.length >= 2;
  return (
    <div className="flex items-end gap-0.5 shrink-0" data-testid={`hosted-on-${card.instanceId}`}>
      {face}
      <div
        className={grid ? 'grid grid-rows-2 grid-flow-col gap-0.5' : 'flex flex-col gap-0.5'}
        title={`Hosted (${hosted.length})`}
      >
        {hosted.map(h => (
          <CardView
            key={h.instanceId}
            card={h}
            size={grid ? 'fit-xs' : 'fit-sm'}
            notInstalled
            onInspect={onInspect}
            isFaceDown={faceDown}
            canPeek={canSeeSecrets}
            typeIcons
          />
        ))}
      </div>
    </div>
  );
};

/** Width weight of a rig bucket so wide multi-bucket rows share horizontal space proportionally (hosted cards sit in a fit-sm column or 2-row fit-xs grid). */
function bucketWeight(cards: CardInstance[]): number {
  return cards.reduce((sum, c) => {
    const n = c.hostedCards?.length ?? 0;
    if (n === 0) return sum + 1;
    if (n === 1) return sum + 1.65;
    return sum + 1 + Math.ceil(n / 2) * 0.52;
  }, 0);
}

const Row: React.FC<{
  icon: React.ReactNode;
  label: string;
  color: string;
  cards: CardInstance[];
  onInspect?: (card: CardInstance) => void;
  hostLabel?: (card: CardInstance) => string | undefined;
  chosenLabel?: (card: CardInstance) => string | undefined;
  breaks?: (card: CardInstance) => IceSubtype[];
  className?: string;
  style?: React.CSSProperties;
  /** Compact inline chip for an empty bucket: 'always' when a sibling on the same row has cards, 'wide' when only a bucket on the 1400px+ single row has cards. */
  compactEmpty?: false | 'always' | 'wide';
  canSeeSecrets?: boolean;
}> = ({ icon, label, color, cards, onInspect, hostLabel, chosenLabel, breaks, className = '', style, compactEmpty = false, canSeeSecrets }) => {
  const empty = cards.length === 0;
  const itemSignatures = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) {
      const tok = Object.entries(c.tokens ?? {}).map(([k, v]) => `${k}:${v}`).join(',');
      map.set(c.instanceId, `${c.cardCode}:${c.hostedCards?.length ?? 0}:${c.chosenCardId ?? ''}:${tok}`);
    }
    return map;
  }, [cards]);

  if (empty && compactEmpty === 'always') {
    return (
      <div data-rig-bucket={label.toLowerCase()} className={`shrink-0 flex flex-col gap-0.5 ${className}`} style={style}>
        <div className={`flex items-center gap-1 text-[11px] font-mono font-bold uppercase tracking-wider ${color}`}>
          {icon}
          <span>
            {label} (0)
          </span>
        </div>
        <div className="flex-1 flex items-center justify-center px-3 py-1.5 bg-black/30 rounded-[2px] border border-dashed border-slate-800/80 text-[11px] text-slate-400 italic whitespace-nowrap">
          None
        </div>
      </div>
    );
  }
  return (
    <div data-rig-bucket={label.toLowerCase()} className={`min-w-0 flex flex-col gap-0.5 ${className}`} style={style}>
      <div className={`flex items-center gap-1 text-[11px] font-mono font-bold uppercase tracking-wider ${color}`}>
        {icon}
        <span>
          {label} ({cards.length})
        </span>
      </div>
      {empty ? (
        <div
          className={
            compactEmpty === 'wide'
              ? 'flex gap-1.5 p-1 bg-black/40 rounded-[2px] border border-slate-800/80 items-center min-h-[2rem] min-[1400px]:flex-1 min-[1400px]:justify-center min-[1400px]:px-3 min-[1400px]:py-1.5 min-[1400px]:bg-black/30 min-[1400px]:border-dashed whitespace-nowrap'
              : 'flex gap-1.5 p-1 bg-black/40 rounded-[2px] border border-slate-800/80 items-center min-h-[2rem] min-[1400px]:flex-1'
          }
        >
          <span className="text-[11px] text-slate-400 italic m-auto">None</span>
        </div>
      ) : (
        <ScrollEdgeContainer
          axis="x"
          tone="runner"
          itemSignatures={itemSignatures}
          autoFitTrack
          testId={`rig-scroll-${label.toLowerCase()}`}
          scrollClassName="flex gap-1.5 p-1 bg-black/40 rounded-[2px] border border-slate-800/80 overflow-x-auto items-center"
          scrollStyle={{ minHeight: 'calc(var(--card-h) + 0.5rem)' }}
        >
          {cards.map(card => (
            <div key={card.instanceId} data-scroll-item-id={card.instanceId} className="shrink-0">
              <RigCard card={card} onInspect={onInspect} hostLabel={hostLabel?.(card)} chosenLabel={chosenLabel?.(card)} breaks={breaks?.(card)} canSeeSecrets={canSeeSecrets} />
            </div>
          ))}
        </ScrollEdgeContainer>
      )}
    </div>
  );
};

export const RigView: React.FC<RigViewProps> = ({ rig, onInspectCard, aside, hostLabel, chosenLabel, breaks, canSeeSecrets, mirrored = false }) => {
  const progCount = rig.programs.length;
  const hwCount = rig.hardware.length;
  const resCount = rig.resources.length;
  const bothHwRes = hwCount > 0 && resCount > 0;
  const anyPopulated = progCount > 0 || hwCount > 0 || resCount > 0;
  const populatedBuckets = (progCount > 0 ? 1 : 0) + (hwCount > 0 ? 1 : 0) + (resCount > 0 ? 1 : 0);

  const wideCompactClass = 'min-[1400px]:w-auto min-[1400px]:basis-auto min-[1400px]:grow-0 min-[1400px]:shrink-0';
  const wideShareClass =
    populatedBuckets >= 2
      ? 'min-[1400px]:basis-0 min-[1400px]:shrink min-[1400px]:[flex-grow:var(--rig-wide-grow)]'
      : 'min-[1400px]:basis-0 min-[1400px]:shrink min-[1400px]:grow';

  const wideGrowStyle = (cards: CardInstance[]): React.CSSProperties | undefined =>
    cards.length > 0 && populatedBuckets >= 2 ? ({ '--rig-wide-grow': bucketWeight(cards) } as React.CSSProperties) : undefined;

  const hwResStyle = (cards: CardInstance[], count: number): React.CSSProperties | undefined => {
    const style: Record<string, number> = {};
    if (bothHwRes) style['--rig-sm-grow'] = count;
    if (cards.length > 0 && populatedBuckets >= 2) style['--rig-wide-grow'] = bucketWeight(cards);
    return Object.keys(style).length > 0 ? (style as React.CSSProperties) : undefined;
  };

  const programsClass =
    progCount === 0
      ? anyPopulated
        ? wideCompactClass
        : 'min-[1400px]:basis-0 min-[1400px]:shrink min-[1400px]:grow'
      : wideShareClass;

  const hwClass = [
    bothHwRes
      ? 'w-full sm:basis-0 sm:shrink sm:[flex-grow:var(--rig-sm-grow)]'
      : hwCount === 0 && resCount > 0
        ? 'w-full sm:w-auto'
        : 'w-full sm:basis-0 sm:shrink sm:grow',
    hwCount === 0 ? (anyPopulated ? wideCompactClass : 'min-[1400px]:basis-0 min-[1400px]:shrink min-[1400px]:grow') : wideShareClass,
  ].join(' ');

  const resClass = [
    bothHwRes
      ? 'w-full sm:basis-0 sm:shrink sm:[flex-grow:var(--rig-sm-grow)]'
      : resCount === 0 && hwCount > 0
        ? 'w-full sm:w-auto'
        : 'w-full sm:basis-0 sm:shrink sm:grow',
    resCount === 0 ? (anyPopulated ? wideCompactClass : 'min-[1400px]:basis-0 min-[1400px]:shrink min-[1400px]:grow') : wideShareClass,
  ].join(' ');

  const programsRow = (
    <Row
      icon={<Cpu className="w-3 h-3" />}
      label="Programs"
      color="text-cyber-neonCyan"
      cards={rig.programs}
      onInspect={onInspectCard}
      hostLabel={hostLabel}
      chosenLabel={chosenLabel}
      breaks={breaks}
      canSeeSecrets={canSeeSecrets}
      compactEmpty={progCount === 0 && anyPopulated ? 'wide' : false}
      className={programsClass}
      style={wideGrowStyle(rig.programs)}
    />
  );
  const hwResRow = (
    <div className="flex flex-col sm:flex-row min-[1400px]:contents gap-1 sm:gap-2 min-w-0">
      <Row
        icon={<HardDrive className="w-3 h-3" />}
        label="Hardware"
        color="text-amber-400"
        cards={rig.hardware}
        onInspect={onInspectCard}
        hostLabel={hostLabel}
        chosenLabel={chosenLabel}
        canSeeSecrets={canSeeSecrets}
        compactEmpty={resCount > 0 ? 'always' : progCount > 0 ? 'wide' : false}
        className={hwClass}
        style={hwResStyle(rig.hardware, hwCount)}
      />
      <Row
        icon={<Users className="w-3 h-3" />}
        label="Resources"
        color="text-cyber-neonPink"
        cards={rig.resources}
        onInspect={onInspectCard}
        hostLabel={hostLabel}
        chosenLabel={chosenLabel}
        canSeeSecrets={canSeeSecrets}
        compactEmpty={hwCount > 0 ? 'always' : progCount > 0 ? 'wide' : false}
        className={resClass}
        style={hwResStyle(rig.resources, resCount)}
      />
    </div>
  );
  const virusPurge = useVirusPurge();
  const showPurgeSweep = Boolean(virusPurge && !shouldReduceMotion());

  return (
    // Wide desktop (1400px+): single row (Identity + Stack/Heap beside Programs | Hardware | Resources) so Corp ice gets maximum vertical room.
    // Standard desktop / laptop (< 1400px): 2-row rig with Programs nearest the center line facing Corp ice, Hardware and Resources below.
    // Mobile (< sm): hardware and resources stack so neither gets squeezed on narrow screens.
    <div className="flex gap-2 min-w-0">
      {aside && (
        <div className="flex flex-col gap-0.5 shrink-0">
          {/* Match the top row heading + border/padding so the identity card top aligns flush with the top row cards */}
          <div className="text-[11px] font-mono font-bold uppercase tracking-wider invisible select-none" aria-hidden="true">
            &nbsp;
          </div>
          <div className="flex flex-col min-[1400px]:flex-row items-center min-[1400px]:items-end gap-3 min-[1400px]:gap-2 pt-[5px]">{aside}</div>
        </div>
      )}
      <div className="relative flex flex-col min-[1400px]:flex-row gap-1 min-[1400px]:gap-2 flex-1 min-w-0 overflow-hidden">
        {mirrored ? (
          <>
            {hwResRow}
            {programsRow}
          </>
        ) : (
          <>
            {programsRow}
            {hwResRow}
          </>
        )}
        {showPurgeSweep && virusPurge && (
          <div
            key={virusPurge.id}
            data-testid="virus-purge-sweep"
            aria-hidden="true"
            className="fx-purge-sweep pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-cyan-400/25 to-transparent border-r-2 border-cyan-300/80 z-30"
          />
        )}
      </div>
    </div>
  );
};
