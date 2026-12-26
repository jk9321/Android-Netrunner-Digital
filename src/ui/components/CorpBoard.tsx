import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { CardInstance, GameAction, GameState, cardDef, iceSubtypes, knownInRd } from '../../core';
import { shouldReduceMotion } from '../animations';
import type { Seat } from '../seatLegality';
import { useIncomingCard, useLockdownPulse, useRemoteCollapses } from '../tableFx';
import { canSeeCorpSecrets, canSeeRunnerSecrets, Viewer } from '../viewer';
import { useAutoFit } from '../useAutoFit';
import { useStickToBottom } from '../useStickToBottom';
import { CardView } from './CardView';
import { Pile } from './Pile';
import { ScrollEdgeContainer } from './ScrollEdgeCue';
import { buildCorpScurvePaths, SectorRimTrace } from './SectorRimTrace';
import { ServerColumn } from './ServerColumn';
import { SideStrip } from './SideStrip';
import { IdentityPulseRing } from './TableFxOverlay';
import type { ZoneId } from './ZoneViewer';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Reversed: Archives sorts first; remotes (-1) keep their order after HQ. */
const CENTRAL_ORDER = ['hq', 'rd', 'archives'];

interface ServerSlotSnapshot {
  name: string;
  width: number;
  height: number;
  afterId: string;
}

function formatLockdownServer(state: GameState, serverId: string | undefined): string | null {
  if (!serverId) return null;
  const srv = state.corp.servers[serverId];
  if (srv?.name) return srv.name.replace(/^Remote Server\b/, 'Remote');
  if (serverId === 'hq') return 'HQ';
  if (serverId === 'rd') return 'R&D';
  if (serverId === 'archives') return 'Archives';
  return serverId;
}

/** Dedicated faceup Lockdown slot (Left of Archives) while a Corp Lockdown operation persists in play (rules 3.5.1c). */
function CorpLockdownSlot({
  lockdown,
  chosenServerLabel,
  mirrored,
  onInspectCard,
}: {
  lockdown: CardInstance;
  chosenServerLabel: string | null;
  mirrored: boolean;
  onInspectCard: (card: CardInstance) => void;
}) {
  const reduced = shouldReduceMotion();
  const incoming = useIncomingCard(lockdown.instanceId);
  const pulse = useLockdownPulse();

  const headerEl = (
    <div className="w-full flex flex-col items-center gap-0.5 px-1">
      <div className="inline-flex items-center gap-1 px-1.5 py-[2px] rounded-full bg-amber-950/85 border border-amber-400/70 text-[10px] leading-none font-mono font-bold uppercase tracking-wider text-amber-300 shadow-sm">
        <Lock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        <span>Lockdown</span>
      </div>
      {chosenServerLabel && (
        <span
          data-testid="corp-lockdown-server"
          className="text-[10px] leading-tight font-mono text-amber-200/90 truncate max-w-full"
          title={`Active on ${chosenServerLabel}`}
        >
          → {chosenServerLabel}
        </span>
      )}
    </div>
  );

  const cardEl = (
    <div className={incoming && !reduced ? 'opacity-0' : 'opacity-100 transition-opacity duration-100'}>
      <CardView card={lockdown} size="fit" notInstalled onInspect={onInspectCard} />
    </div>
  );

  return (
    <div className="flex items-start gap-2 shrink-0">
      <div
        data-testid="corp-lockdown"
        data-card-id={lockdown.instanceId}
        title={`${cardDef(lockdown).title} — active lockdown until the Corp's next turn begins`}
        className={`relative shrink-0 rounded-[10px] border border-amber-400/80 bg-[#141008]/85 p-1.5 flex flex-col items-center gap-1.5 shadow-[0_6px_20px_rgba(251,191,36,0.16)] ${
          !reduced ? 'fx-lockdown-open' : ''
        }`}
      >
        {pulse && !reduced && (
          <div
            key={`lockdown-pulse-${pulse.id}`}
            data-testid={`lockdown-pulse-${pulse.kind}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[10px] z-20 ${
              pulse.kind === 'trigger' ? 'fx-lockdown-trigger' : 'fx-lockdown-lock'
            }`}
          />
        )}
        {mirrored ? (
          <>
            {cardEl}
            {headerEl}
          </>
        ) : (
          <>
            {headerEl}
            {cardEl}
          </>
        )}
      </div>
      <div aria-hidden="true" className="w-px self-stretch my-2 bg-amber-400/25 shrink-0" />
    </div>
  );
}

interface CorpBoardProps {
  gameState: GameState;
  seat: Seat;
  viewer: Viewer;
  corpCanAct: boolean;
  runnerCanAct: boolean;
  onInspectCard: (card: CardInstance) => void;
  onOpenZone: (zone: ZoneId) => void;
  onAction: (action: GameAction) => void;
  isShiftActive: boolean;
  /** True when Corp sits on the bottom half of the tabletop (ice grows upward toward Runner, SideStrip sits along the bottom edge). */
  mirrored?: boolean;
  /** Optional centerline HUD (ScoreBoard + PhaseTracker) rendered in the open strip beside the tab when Corp is on the bottom. */
  centerHud?: React.ReactNode;
}

/** Corp sector: SideStrip and central & remote servers at full width. */
export function CorpBoard({
  gameState,
  seat,
  viewer,
  corpCanAct,
  runnerCanAct,
  onInspectCard,
  onOpenZone,
  onAction,
  isShiftActive,
  mirrored = false,
  centerHud,
}: CorpBoardProps) {
  const corpWrapRef = useRef<HTMLDivElement>(null);
  const corpTabRef = useRef<HTMLDivElement>(null);
  const corpChassisRef = useRef<HTMLElement>(null);
  const serversScrollRef = useRef<HTMLDivElement>(null);
  const serverSnapshotRef = useRef<Map<string, ServerSlotSnapshot>>(new Map());
  const svgId = useId().replace(/:/g, '');
  useAutoFit(serversScrollRef);
  // Corp at the bottom: servers grow up from their roots, so a board too tall for its box keeps the roots in view
  useStickToBottom(serversScrollRef, mirrored);
  const { corp, runner, activePlayer, activeRun, winner } = gameState;
  const isCorpTurn = activePlayer === 'corp' && !winner;
  const remoteCollapses = useRemoteCollapses();

  const [shellPaths, setShellPaths] = useState<{ topRim: string; fullPath: string } | null>(null);

  useEffect(() => {
    const wrap = corpWrapRef.current;
    const tab = corpTabRef.current;
    if (!wrap || !tab) return;
    const measure = () => {
      const w = wrap.offsetWidth;
      const h = wrap.offsetHeight;
      const tw = tab.offsetWidth;
      const th = tab.offsetHeight;
      if (w < 40 || h < 40 || tw < 20 || th < 10) return;
      const next = buildCorpScurvePaths(w, h, tw, th);
      setShellPaths(prev => (prev && prev.fullPath === next.fullPath ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    ro.observe(tab);
    return () => ro.disconnect();
  }, [isCorpTurn]);

  const sortedServers = useMemo(
    () =>
      // Central servers left to right: Archives, R&D, HQ, then remotes
      Object.values(corp.servers).sort((a, b) => CENTRAL_ORDER.indexOf(b.id) - CENTRAL_ORDER.indexOf(a.id)),
    [corp.servers],
  );

  // Snapshot live server widths & predecessor order so a collapsing remote holds its exact slot in-flow
  useIsoLayoutEffect(() => {
    const scroller = serversScrollRef.current;
    for (let i = 0; i < sortedServers.length; i++) {
      const s = sortedServers[i];
      const afterId = sortedServers[i - 1]?.id ?? 'hq';
      const el = scroller?.querySelector<HTMLElement>(`[data-server-id="${s.id}"]`);
      const rect = el?.getBoundingClientRect();
      const prev = serverSnapshotRef.current.get(s.id);
      serverSnapshotRef.current.set(s.id, {
        name: s.name,
        width: rect && rect.width > 0 ? Math.round(rect.width) : (prev?.width ?? 112),
        height: rect && rect.height > 0 ? Math.round(rect.height) : (prev?.height ?? 140),
        afterId,
      });
    }
  }, [sortedServers]);

  // Track server changes so new/updated off-screen servers trigger the pulsing ScrollEdgeContainer alert
  const serverSignatures = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sortedServers) {
      const iceSig = s.ice.map(c => `${c.instanceId}:${c.isRezzed ? 1 : 0}:${c.advancementCounters}`).join(',');
      const rootSig = s.root.map(c => `${c.instanceId}:${c.isRezzed ? 1 : 0}:${c.advancementCounters}`).join(',');
      const runSig = activeRun?.server === s.id ? `${activeRun.phase}:${activeRun.icePosition ?? 'r'}` : '';
      map.set(s.id, `${iceSig}|${rootSig}|${runSig}`);
    }
    return map;
  }, [sortedServers, activeRun]);

  // Runner cards installed on Corp ice (trojans), for ServerColumn host badges
  const allRunnerRig = [...runner.rig.programs, ...runner.rig.hardware, ...runner.rig.resources];
  const onIce = allRunnerRig.filter(c => c.hostedOnId);
  // Installed cards targeting a specific piece of ice via chosenCardId (Boomerang, Trieste Model Bioroids)
  const allCorpRoot = Object.values(corp.servers).flatMap(s => s.root);
  const chosenOnIce = [...allRunnerRig, ...allCorpRoot].filter(c => c.chosenCardId);
  const chosenIceLabel = (card: CardInstance): string | undefined => {
    if (!card.chosenCardId) return undefined;
    const server = Object.values(corp.servers).find(s => s.ice.some(i => i.instanceId === card.chosenCardId));
    const index = server ? server.ice.findIndex(i => i.instanceId === card.chosenCardId) : -1;
    if (!server || index < 0) return undefined;
    const ice = server.ice[index];
    const name = ice.isRezzed || canSeeCorpSecrets(viewer) ? cardDef(ice).title : 'unrezzed ice';
    return `${server.name} ice ${index + 1} · ${name}`;
  };
  const rezAction = (card: CardInstance): GameAction => ({ type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId });

  // The servers only change with the game state or who is looking, so selecting a
  // card, opening a zone or resizing cards reuses them instead of redrawing the whole table.
  // (Their buttons call onAction, which always works on the latest state.)
  const serversView = useMemo(() => {
    const activeCollapses = shouldReduceMotion()
      ? []
      : remoteCollapses.filter(c => !corp.servers[c.serverId]);
    const liveIds = new Set(sortedServers.map(s => s.id));
    const afterMap = new Map<string, typeof activeCollapses>();
    const trailing: typeof activeCollapses = [];
    for (const collapse of activeCollapses) {
      const snap = serverSnapshotRef.current.get(collapse.serverId);
      const afterId = snap?.afterId ?? 'hq';
      if (liveIds.has(afterId)) {
        const list = afterMap.get(afterId) ?? [];
        list.push(collapse);
        afterMap.set(afterId, list);
      } else {
        trailing.push(collapse);
      }
    }

    const renderCollapseGhost = (collapse: (typeof activeCollapses)[number]) => {
      const snap = serverSnapshotRef.current.get(collapse.serverId);
      const w = snap?.width ?? 112;
      const h = snap?.height ?? 140;
      const label = snap?.name ?? collapse.serverId;
      return (
        <div
          key={`collapse-${collapse.id}`}
          data-testid={`remote-collapse-${collapse.serverId}`}
          data-auto-fit-ignore=""
          aria-hidden="true"
          style={{ ['--collapse-w' as string]: `${w}px`, height: `${h}px` }}
          className="fx-remote-collapse-slot shrink-0 pointer-events-none overflow-hidden rounded-[9px] border-2 border-dashed border-sky-400/60 bg-sky-950/20 flex flex-col items-center justify-center gap-0.5 text-[10px] font-mono uppercase tracking-wider text-sky-300/80"
        >
          <span className="truncate max-w-full px-2">{label}</span>
          <span className="text-[9px] text-sky-400/75">Closed</span>
        </div>
      );
    };

    const visualRunServer =
      activeRun && activeRun.phase === 'access' && activeRun.breachInstead && activeRun.breachInstead !== 'none'
        ? activeRun.breachInstead
        : activeRun?.server ?? null;

    return (
      <>
        {sortedServers.map(server => (
          <Fragment key={server.id}>
            <ServerColumn
              server={server}
              activePlayer={activePlayer}
              perspective={viewer}
              mirrored={mirrored}
              run={visualRunServer === server.id ? activeRun : null}
              onInitiateRun={
                runnerCanAct
                  ? (sId) => onAction({ type: 'INITIATE_RUN', player: 'runner', targetServerId: sId })
                  : undefined
              }
              onRezCard={(cId) =>
                onAction({ type: 'REZ_CARD', player: 'corp', cardInstanceId: cId })
              }
              onAdvanceCard={(cId, sId) =>
                onAction({ type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: cId, serverId: sId })
              }
              onScoreCard={(cId) =>
                onAction({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: cId })
              }
              canRez={(card) => corpCanAct && seat.can(rezAction(card))}
              canAdvance={(card) =>
                corpCanAct &&
                seat.can({ type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: card.instanceId, serverId: server.id })
              }
              canScore={(card) =>
                corpCanAct && seat.can({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: card.instanceId })
              }
              onInspectCard={(card) => onInspectCard(card)}
              hostedOnIce={(ice) => onIce.filter(c => c.hostedOnId === ice.instanceId)}
              chosenForIce={(ice) => chosenOnIce.filter(c => c.chosenCardId === ice.instanceId)}
              chosenLabel={chosenIceLabel}
              iceTypes={(ice) => iceSubtypes(ice, gameState)}
              anchor={
                server.id === 'hq' ? (
                  <div data-testid="corp-identity" className="relative shrink-0">
                    <CardView card={corp.identity} size="fit" notInstalled onInspect={onInspectCard} />
                    <IdentityPulseRing side="corp" />
                  </div>
                ) : server.id === 'rd' ? (
                  <Pile
                    label="R&D"
                    count={corp.rd.length}
                    side="corp"
                    size="fit"
                    hideLabel
                    // Nobody may look through the decks during play; once the game is over anyone can (rules 1.7.1).
                    // During play it opens the cards the Runner has seen in R&D.
                    onClick={
                      gameState.winner || (canSeeRunnerSecrets(viewer) && knownInRd(gameState).length > 0)
                        ? () => onOpenZone('rd')
                        : undefined
                    }
                    seenCount={canSeeRunnerSecrets(viewer) ? knownInRd(gameState).length : undefined}
                    testId="pile-rd"
                  />
                ) : server.id === 'archives' ? (
                  <Pile
                    label="Archives"
                    count={corp.archives.faceUp.length + corp.archives.faceDown.length}
                    side="corp"
                    topCard={corp.archives.faceUp[corp.archives.faceUp.length - 1]}
                    size="fit"
                    hideLabel
                    onClick={() => onOpenZone('archives')}
                    testId="pile-archives"
                  />
                ) : undefined
              }
            />
            {afterMap.get(server.id)?.map(renderCollapseGhost)}
          </Fragment>
        ))}
        {trailing.map(renderCollapseGhost)}
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, seat, viewer, corpCanAct, runnerCanAct, mirrored, remoteCollapses]);

  const gradId = `corp-glass-${svgId}`;
  const sheenId = `corp-sheen-${svgId}`;

  return (
    <div ref={corpWrapRef} className="flex-1 min-h-0 flex flex-col min-w-0 relative font-corp tabular-nums">
      {/* Unified Smooth S-Curve Obsidian Glass silhouette behind both tab and board */}
      {shellPaths && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none z-0 overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#111824" />
              <stop offset="100%" stopColor="#0a0f17" />
            </linearGradient>
            <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity={isCorpTurn ? 0.68 : 0.48} />
              <stop offset="42%" stopColor="#ffffff" stopOpacity={0.16} />
              <stop offset="100%" stopColor="#ffffff" stopOpacity={0.04} />
            </linearGradient>
          </defs>
          <path d={shellPaths.fullPath} fill={`url(#${gradId})`} />
          <path
            d={shellPaths.fullPath}
            fill="none"
            stroke={isCorpTurn ? 'rgba(56, 189, 248, 0.68)' : 'rgba(135, 192, 238, 0.27)'}
            strokeWidth={isCorpTurn ? 1.35 : 1}
          />
          <path d={shellPaths.topRim} fill="none" stroke={`url(#${sheenId})`} strokeWidth={1.3} />
        </svg>
      )}
      <SectorRimTrace side="corp" isActive={isShiftActive} tabRef={corpTabRef} chassisRef={corpChassisRef} />
      <div className="flex items-end justify-between gap-2 min-w-0 z-10">
        <div
          ref={corpTabRef}
          data-board-tab="corp"
          className={`inline-flex items-center gap-1.5 px-3.5 ${centerHud ? 'h-[28px]' : 'h-[25px]'} text-[11px] font-semibold tracking-wide shrink-0 select-none ${
            shellPaths ? '' : 'rounded-t-[11px] bg-[#111824] border border-b-0 border-sky-300/25 -mb-[1px]'
          }`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{
              backgroundColor: '#38bdf8',
              boxShadow: isCorpTurn ? '0 0 8px #38bdf8' : undefined,
            }}
          />
          <span className={isCorpTurn ? 'text-slate-100' : 'text-slate-300'}>Corporate Network</span>
          {isCorpTurn && (
            <span className="text-[10px] font-medium px-1.5 py-[1px] rounded-full bg-sky-400/15 border border-sky-400/35 text-sky-300">
              Online
            </span>
          )}
        </div>
        {centerHud && (
          <div
            data-testid="centerline-hud"
            className="flex-1 min-w-0 flex items-center justify-between gap-2 pl-8 -mt-[6px] pb-[2px] h-[34px] overflow-hidden"
          >
            {centerHud}
          </div>
        )}
      </div>
      <section
        ref={corpChassisRef}
        id="corp-board"
        className={`flex-1 min-h-0 flex flex-col gap-1.5 p-2.5 pt-2 relative z-10 w-full min-w-0 ${
          shellPaths ? '' : 'corp-glass-panel border rounded-[12px] rounded-tl-none shadow-2xl'
        }`}
      >
        {!mirrored && <SideStrip side="corp" edge="top" state={gameState} viewer={viewer} onInspect={onInspectCard} onOpenZone={onOpenZone} />}

        {/* Servers Grid */}
        <ScrollEdgeContainer
          axis="x"
          tone="corp"
          itemSignatures={serverSignatures}
          scrollRef={serversScrollRef}
          className="flex-1 min-w-0 min-h-0"
          scrollClassName={`auto-fit-area ${
            // Corp at the bottom: one grid row as tall as the tallest server, servers on its floor, so when the
            // board is taller than its box every root sits at the bottom edge together (useStickToBottom)
            mirrored ? 'grid grid-flow-col auto-cols-max items-end' : 'flex items-start'
          } gap-2 overflow-auto pt-2 pb-1`}
          testId="auto-fit-area"
        >
          {corp.lockdown && (
            <CorpLockdownSlot
              lockdown={corp.lockdown}
              chosenServerLabel={formatLockdownServer(gameState, corp.lockdown.chosenServerId)}
              mirrored={mirrored}
              onInspectCard={onInspectCard}
            />
          )}
          {serversView}
        </ScrollEdgeContainer>

        {mirrored && <SideStrip side="corp" edge="bottom" state={gameState} viewer={viewer} onInspect={onInspectCard} onOpenZone={onOpenZone} />}
      </section>
    </div>
  );
}
