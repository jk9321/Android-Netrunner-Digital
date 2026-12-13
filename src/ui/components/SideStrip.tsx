import React from 'react';
import { Ban } from 'lucide-react';
import { CardInstance, GameState, SideCode, cardDef, knownInHandMarked } from '../../core';
import { HandLimit } from './DamageHitFx';
import { canSeeCorpSecrets, canSeeRunnerSecrets, Viewer } from '../viewer';
import { AgendaDiamondIcon, BadPublicityIcon, ClickIcon, CoreDamageIcon, CreditIcon, MuIcon, TagIcon } from './CreditIcon';
import { Keyword } from './Keyword';
import { KnownInHandButton } from './KnownInHandButton';
import { labelKeyword } from '../glossary';
import { ZoneId, removedCardsForSide } from './ZoneViewer';
import { StatTumbler } from './StatTumbler';
import { runCreditPools } from '../liveValues';
import { StatCalloutTag } from './TableFxOverlay';
import { shouldReduceMotion } from '../animations';
import { useBadPubPulse, useClickPulse, useCoreHit, useCreditPulse, useHandHit, useHeldStat, useMuPulse, useTagFx } from '../tableFx';

const MELIES_U = '36036';
const MELIES_SIDES = { hq: 'HQ', rd: 'R&D', archives: 'Archives' } as const;

const pillBaseRunner =
  'h-[26px] px-2 flex items-center gap-1.5 rounded-[2px] text-[12px] font-mono leading-none shadow ![clip-path:none] shrink-0 border';
const pillBaseCorp =
  'h-[26px] px-2.5 flex items-center gap-1.5 rounded-full text-[12px] font-corp tabular-nums leading-none ![clip-path:none] shrink-0 border';

const STYLE: Record<SideCode, { border: string; name: string; stat: string; idle: string; pill: string }> = {
  corp: {
    border: 'border-sky-300/15',
    name: 'text-sky-300',
    stat: 'corp-pill-active text-sky-100',
    idle: 'corp-pill text-slate-300',
    pill: pillBaseCorp,
  },
  runner: {
    border: 'border-pink-950',
    name: 'text-pink-400',
    stat: 'bg-pink-950/80 border-pink-800 text-pink-300',
    idle: 'bg-slate-900 border-slate-800 text-slate-400',
    pill: pillBaseRunner,
  },
};

/** Compact visual card-back fan for the opponent's hidden hand inside their SideStrip. */
function OpponentHandBadge({
  side,
  count,
  limit,
  known,
  onOpenKnown,
  calloutPos,
}: {
  side: SideCode;
  count: number;
  limit: number;
  /** The seen cards, each marked sure or not (knownInHandMarked). */
  known: { sure: boolean }[];
  onOpenKnown: () => void;
  calloutPos: 'above' | 'below';
}) {
  const isCorp = side === 'corp';
  const shown = Math.min(count, 8);
  const lowDanger = !isCorp && count <= 1;
  const overLimit = count > limit;
  const reduced = shouldReduceMotion();
  const handHit = useHandHit(side);
  const frameClass = lowDanger
    ? 'bg-red-950/70 border-red-600/90 text-red-200'
    : overLimit
      ? 'bg-amber-950/60 border-amber-600/80 text-amber-200'
      : isCorp
        ? 'corp-pill text-slate-200'
        : 'bg-pink-950/50 border-pink-800/80 text-pink-200';
  const miniCardClass = isCorp
    ? 'bg-gradient-to-b from-slate-600 to-slate-800 border-sky-300/45 rounded-[2px]'
    : 'bg-gradient-to-b from-pink-600 to-pink-950 border-pink-400/80 rounded-[1.5px]';

  return (
    <div className="inline-flex items-center gap-1 shrink-0">
      <div
        data-testid={`hand-${side}`}
        data-opponent-hand="true"
        className={`relative ${STYLE[side].pill} ${frameClass} ${handHit > 0 && !reduced ? 'fx-hand-recoil' : ''}`}
        title={`${isCorp ? 'Corp HQ Hand' : 'Runner Grip'}: ${count} / ${limit} cards`}
      >
        {handHit > 0 && !reduced && (
          <span
            key={`opp-hand-hit-${handHit}`}
            data-testid="hand-damage-flash"
            aria-hidden="true"
            className="fx-hand-hit-flash pointer-events-none absolute inset-0 rounded-[inherit]"
          />
        )}
        <Keyword id={isCorp ? 'hq' : 'grip'} className={`${isCorp ? 'font-semibold text-[11px] opacity-85' : 'font-bold uppercase text-[11px] opacity-90'}`}>
          {isCorp ? 'HQ' : 'Grip'}
        </Keyword>
        {count === 0 ? (
          <span
            className="inline-block w-[11px] h-[16px] rounded-[1.5px] border border-dashed border-current opacity-40"
            aria-hidden="true"
          />
        ) : (
          <span className="inline-flex items-center px-0.5" aria-hidden="true">
            {Array.from({ length: shown }, (_, i) => {
              const angle = (i - (shown - 1) / 2) * 3.5;
              return (
                <span
                  key={i}
                  data-hand-card
                  className={`inline-block w-[11px] h-[16px] border shadow-sm ${miniCardClass}`}
                  style={{
                    marginLeft: i > 0 ? '-4px' : undefined,
                    transform: `rotate(${angle.toFixed(1)}deg)`,
                  }}
                />
              );
            })}
            {count > shown && <span className="ml-1 text-[10px] font-bold opacity-80">+{count - shown}</span>}
          </span>
        )}
        <span className="font-bold">
          <Keyword id="hand-size">
            <StatTumbler value={count} />/<HandLimit value={limit} runner={!isCorp} />
          </Keyword>
        </span>
        <StatCalloutTag slot={isCorp ? 'corp-hand' : 'runner-hand'} boardSide={side} position={calloutPos} />
      </div>
      <KnownInHandButton count={known.filter(k => k.sure).length} maybe={known.filter(k => !k.sure).length} onOpen={onOpenKnown} />
    </div>
  );
}

/** One side's identity and counters (credits, clicks, scores, opponent hand), along the edge of its half of the table. */
export function SideStrip({
  side,
  edge = side === 'corp' ? 'top' : 'bottom',
  state,
  viewer,
  onInspect,
  onOpenZone,
}: {
  side: SideCode;
  /** Which edge of its board half the strip sits on, so the divider line separates it from the cards. */
  edge?: 'top' | 'bottom';
  state: GameState;
  viewer: Viewer;
  onInspect: (card: CardInstance) => void;
  onOpenZone: (zone: ZoneId) => void;
}) {
  const isCorp = side === 'corp';
  const style = STYLE[side];
  const pillBase = style.pill;
  const stripEdge = edge === 'top' ? `pb-1.5 border-b ${style.border}` : `pt-1.5 border-t ${style.border}`;
  const calloutPos: 'above' | 'below' = edge === 'top' ? 'below' : 'above';
  const player = isCorp ? state.corp : state.runner;
  const { corp, runner } = state;
  const reduced = shouldReduceMotion();
  const creditPulse = useCreditPulse(side);
  const clickPulse = useClickPulse(side);
  const badPubPulse = useBadPubPulse();
  const heldBadPub = useHeldStat('corp-badpub');
  const heldTags = useHeldStat('runner-tags');
  const tagFx = useTagFx();
  const muPulse = useMuPulse();
  const coreHit = useCoreHit();
  const pools = runCreditPools(state);
  const nonBpRunnerSources = pools.runner?.sources.filter(s => s.label !== 'bad publicity') ?? [];
  const nonBpBonus = nonBpRunnerSources.reduce((n, s) => n + s.amount, 0);
  const showOppHand = isCorp ? !canSeeCorpSecrets(viewer) : !canSeeRunnerSecrets(viewer);
  const removedCount = removedCardsForSide(state, side).length;
  const zoneButton = (id: ZoneId, label: string, count: number, icon: React.ReactNode) => (
    <button
      onClick={() => onOpenZone(id)}
      style={{ clipPath: 'none' }}
      data-testid={`zone-${id}`}
      className={`${pillBase} ${
        isCorp
          ? 'corp-pill hover:bg-white/10 hover:border-sky-300/35 text-slate-200'
          : 'bg-slate-900 hover:bg-slate-800 border-slate-800 hover:border-slate-600 text-slate-300'
      } transition-colors`}
      title={`Browse ${label}`}
    >
      {icon}
      <span>
        <Keyword id={labelKeyword(label)}>{label}</Keyword>: <StatTumbler value={count} />
      </span>
    </button>
  );
  const plain = `${pillBase} ${style.idle}`;

  return (
    <div className={`shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${stripEdge} ${isCorp ? 'font-corp tabular-nums' : ''}`}>
      {/* Identity & Header */}
      <div className="flex items-center gap-2 min-w-0">
        {isCorp ? (
          <h2 className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-400/10 border border-sky-400/30 text-sky-300 shrink-0">
            Corp
          </h2>
        ) : (
          <h2 className={`font-cyber font-bold text-xs tracking-wider shrink-0 ${style.name}`}>RUNNER</h2>
        )}
        <button
          type="button"
          onClick={() => onInspect(player.identity)}
          className={`text-xs hover:text-white hover:underline decoration-slate-500 underline-offset-2 truncate max-w-[16rem] text-left transition-colors ${
            isCorp ? 'text-slate-100 font-semibold font-corp' : 'text-slate-300 font-mono font-bold'
          }`}
          title={`Inspect ${cardDef(player.identity).title}`}
        >
          {cardDef(player.identity).title}
        </button>
      </div>

      {/* Stats */}
      <div className={`grow flex items-center justify-center gap-1.5 text-[12px] flex-wrap ${isCorp ? 'font-corp tabular-nums' : 'font-mono'}`} data-testid={`${side}-stats`}>
        <div
          className={`relative ${pillBase} ${style.stat} ${creditPulse > 0 && !reduced ? 'fx-pill-credit-up' : ''}`}
          data-testid={`${side}-credits`}
        >
          <CreditIcon className="w-3.5 h-3.5 text-amber-400" />
          <span>
            <StatTumbler value={player.credits} className="font-bold" /> <Keyword id="credit">Credits</Keyword>
          </span>
          {side === 'runner' && (state.activeRun?.badPublicityCredits ?? 0) > 0 && (
            <span className="text-amber-300 inline-flex items-center gap-1" data-testid="bad-publicity-fund">
              +{state.activeRun!.badPublicityCredits} <BadPublicityIcon className="w-3.5 h-3.5 text-amber-400" /> <Keyword id="bad-publicity">bad publicity</Keyword>
            </span>
          )}
          {side === 'runner' && nonBpBonus > 0 && (
            <span
              className="text-emerald-300 inline-flex items-center gap-1"
              data-testid="run-bonus-credits"
              title={nonBpRunnerSources.map(s => `+${s.amount} ${s.label}`).join(', ')}
            >
              +{nonBpBonus} run ({pools.runner!.total} spendable)
            </span>
          )}
          {side === 'runner' && pools.runner?.poolLocked && (
            <span
              className="text-amber-300 inline-flex items-center gap-1"
              data-testid="run-pool-locked"
              title="Your credit pool cannot be spent during this run"
            >
              (pool locked · {pools.runner.total} spendable)
            </span>
          )}
          {side === 'corp' && pools.corpRez && (
            <span
              className="text-emerald-300 inline-flex items-center gap-1"
              data-testid="corp-rez-bonus"
              title={pools.corpRez.sources.map(s => `+${s.amount} ${s.label}`).join(', ')}
            >
              +{pools.corpRez.bonus} rez ({pools.corpRez.total} on server)
            </span>
          )}
          <StatCalloutTag slot={isCorp ? 'corp-credits' : 'runner-credits'} boardSide={side} position={calloutPos} />
        </div>
        <div
          className={`relative ${pillBase} ${
            state.activePlayer === side && !state.winner ? style.stat : `${style.idle} opacity-75`
          } ${clickPulse?.kind === 'loss' && !reduced ? 'fx-hit-shake' : ''}`}
          data-testid={`${side}-clicks-pill`}
        >
          {clickPulse && !reduced && clickPulse.kind === 'gain' && (
            <>
              <span
                key={`click-gain-fill-${clickPulse.id}`}
                aria-hidden="true"
                className="fx-click-gain-fill pointer-events-none absolute inset-0 rounded-[inherit]"
              />
              <span
                key={`click-gain-ring-${clickPulse.id}`}
                aria-hidden="true"
                className="fx-click-halo pointer-events-none absolute inset-0 rounded-[inherit]"
              />
            </>
          )}
          {clickPulse && !reduced && clickPulse.kind === 'loss' && (
            <>
              <span
                key={`click-loss-fill-${clickPulse.id}`}
                aria-hidden="true"
                className="fx-click-loss-fill pointer-events-none absolute inset-0 rounded-[inherit]"
              />
              <span
                key={`click-loss-ring-${clickPulse.id}`}
                aria-hidden="true"
                className="fx-click-loss-ring pointer-events-none absolute inset-0 rounded-[inherit]"
              />
            </>
          )}
          <ClickIcon className={`w-3.5 h-3.5 ${state.activePlayer === side && !state.winner ? (isCorp ? 'text-sky-300' : 'text-red-400') : 'text-slate-500'}`} />
          <span>
            <StatTumbler value={player.clicks} className="font-bold" /> / {player.maxClicks} <Keyword id="click">Clicks</Keyword>
          </span>
          <StatCalloutTag slot={isCorp ? 'corp-clicks' : 'runner-clicks'} boardSide={side} position={calloutPos} />
        </div>
        {isCorp ? (
          <>
            {zoneButton('corp-score', 'Scored', corp.scoreArea.length, <AgendaDiamondIcon className="w-3.5 h-3.5 text-sky-400" />)}
            <div
              className={`relative ${pillBase} ${
                corp.badPublicity > 0 ? 'bg-amber-950/80 border-amber-700 text-amber-300' : style.idle
              }`}
              data-testid="corp-bad-publicity"
            >
              {badPubPulse > 0 && !reduced && (
                <span
                  key={`badpub-ring-${badPubPulse}`}
                  aria-hidden="true"
                  data-testid="badpub-ring"
                  className="fx-badpub-ring pointer-events-none rounded-[inherit]"
                  style={{ position: 'absolute', inset: 0 }}
                />
              )}
              <BadPublicityIcon className="w-[18px] h-[18px] text-amber-400 shrink-0" />
              <span>
                <StatTumbler value={heldBadPub ?? corp.badPublicity} className="font-bold" /> <Keyword id="bad-publicity">Bad publicity</Keyword>
              </span>
              <StatCalloutTag slot="corp-badpub" boardSide="corp" position={calloutPos} />
            </div>
            {showOppHand && (
              <OpponentHandBadge
                side="corp"
                count={corp.hq.length}
                limit={corp.handSizeLimit}
                known={knownInHandMarked(state, 'corp')}
                onOpenKnown={() => onOpenZone('known-hq')}
                calloutPos={calloutPos}
              />
            )}
            {corp.identity.cardCode === MELIES_U && (
              <div className={plain} data-testid="melies-side" title="Méliès U: the side is set secretly and shown once the identity flips">
                <span>Méliès U: {corp.identity.flipped && corp.secrets?.meliesServer ? `${MELIES_SIDES[corp.secrets.meliesServer]} side` : 'side secret'}</span>
              </div>
            )}
            {removedCount > 0 &&
              zoneButton('corp-removed', 'Removed', removedCount, <Ban className="w-3.5 h-3.5 text-slate-500" />)}
          </>
        ) : (
          <>
            <div
              data-testid="runner-mu-pill"
              className={`relative ${pillBase} ${
                runner.memoryUnitsUsed > runner.memoryUnitsTotal
                  ? 'bg-red-950 border-red-700 text-red-300 font-bold'
                  : runner.memoryUnitsUsed === runner.memoryUnitsTotal && runner.memoryUnitsTotal > 0
                    ? 'bg-amber-950 border-amber-700 text-amber-300 font-bold'
                    : 'bg-slate-900 border-slate-800 text-slate-300'
              } ${muPulse > 0 && !reduced ? 'fx-mu-pulse' : ''}`}
              title={
                runner.memoryUnitsUsed > runner.memoryUnitsTotal
                  ? 'Over memory limit — trash programs to get back within MU'
                  : runner.memoryUnitsUsed === runner.memoryUnitsTotal && runner.memoryUnitsTotal > 0
                    ? 'Memory full — installing another program requires freeing MU'
                    : 'Memory units used / total'
              }
            >
              <MuIcon
                className={`w-3.5 h-3.5 ${
                  runner.memoryUnitsUsed > runner.memoryUnitsTotal
                    ? 'text-red-400'
                    : runner.memoryUnitsUsed === runner.memoryUnitsTotal && runner.memoryUnitsTotal > 0
                      ? 'text-amber-400'
                      : 'text-cyan-400'
                }`}
              />
              <span>
                <Keyword id="mu">MU</Keyword>: <StatTumbler value={runner.memoryUnitsUsed} /> / <StatTumbler value={runner.memoryUnitsTotal} />
              </span>
              <StatCalloutTag slot="runner-mu" boardSide="runner" position={calloutPos} />
            </div>
            {zoneButton('runner-score', 'Stolen', runner.scoreArea.length, <AgendaDiamondIcon className="w-3.5 h-3.5 text-pink-400" />)}
            <div
              className={`relative ${pillBase} ${
                runner.tags > 0 ? 'bg-red-950 border-red-700 text-red-300' : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
              data-testid="runner-tags"
            >
              {tagFx && !reduced && tagFx.kind === 'lock' && (
                <span
                  key={`tag-lock-${tagFx.id}`}
                  data-testid="tag-lock-ring"
                  aria-hidden="true"
                  className="fx-tag-lock pointer-events-none absolute -inset-1.5 rounded-[2px] border-2 border-amber-400 shadow-[0_0_14px_rgba(251,191,36,0.6)]"
                />
              )}
              {tagFx && !reduced && tagFx.kind === 'clear' && (
                <span
                  key={`tag-clear-${tagFx.id}`}
                  data-testid="tag-clear-jam"
                  aria-hidden="true"
                  className="fx-tag-clear pointer-events-none absolute inset-0 rounded-[2px] bg-cyan-400/20"
                />
              )}
              <TagIcon className="w-[18px] h-[18px] text-red-400 shrink-0" />
              <span>
                <StatTumbler value={heldTags ?? runner.tags} className="font-bold" /> <Keyword id="tag">Tag{(heldTags ?? runner.tags) === 1 ? '' : 's'}</Keyword>
              </span>
              <StatCalloutTag slot="runner-tags" boardSide="runner" position={calloutPos} />
            </div>
            {runner.coreDamage > 0 && (
              <div
                key={coreHit > 0 && !reduced ? `core-pill-${coreHit}` : 'core-pill'}
                className={`relative ${pillBase} bg-violet-950 border-violet-700 text-violet-200 ${coreHit > 0 && !reduced ? 'fx-core-stamp' : ''}`}
                data-testid="runner-core-damage"
              >
                {coreHit > 0 && !reduced && (
                  <span
                    key={`core-hit-${coreHit}`}
                    aria-hidden="true"
                    className="fx-core-ring pointer-events-none absolute left-1/2 top-1/2 w-10 h-10 -ml-5 -mt-5 rounded-full border-2 border-violet-400"
                  />
                )}
                <CoreDamageIcon className="w-[18px] h-[18px] text-violet-300 shrink-0" />
                <span>
                  <StatTumbler value={runner.coreDamage} className="font-bold" /> <Keyword id="core-damage">Core damage</Keyword>
                </span>
                <StatCalloutTag slot="runner-core" boardSide="runner" position={calloutPos} />
              </div>
            )}
            {showOppHand && (
              <OpponentHandBadge
                side="runner"
                count={runner.grip.length}
                limit={runner.handSizeLimit}
                known={knownInHandMarked(state, 'runner')}
                onOpenKnown={() => onOpenZone('known-grip')}
                calloutPos={calloutPos}
              />
            )}
            {removedCount > 0 &&
              zoneButton('runner-removed', 'Removed', removedCount, <Ban className="w-3.5 h-3.5 text-slate-500" />)}
          </>
        )}
      </div>
    </div>
  );
}
