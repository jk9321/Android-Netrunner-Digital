import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CardInstance, SideCode } from '../../core/types/card';
import { findCardAnywhere } from '../../core/engine/helpers';
import { faceCardDef, faceCount, faceImageCode, getCardImageUrl, shownFace } from '../../data/cards';
import { FACTION_COLOR, FACTION_LABEL, typeLine } from '../cardLabels';
import { X, Shield, Trash2, AlertCircle, RefreshCw } from 'lucide-react';
import { cardTextHtml, flavorTextHtml } from '../cardText';
import { GLOSSARY, cardKeywords } from '../glossary';
import { Keyword } from './Keyword';
import { CardArtImage } from './CardArtImage';
import {
  AdvancementIcon,
  AgendaDiamondIcon,
  AgendaIcon,
  CreditIcon,
  Credits,
  MuIcon,
  PowerIcon,
  VirusIcon,
  renderSymbols,
} from './CreditIcon';
import { cardConditionNote, isInstalledCorpCard, liveCardModifiers, liveScriptValue, useLiveGameState } from '../liveValues';
import { useFocusTrap } from '../useFocusTrap';

interface CardZoomModalProps {
  card: CardInstance | null;
  onClose: () => void;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}

export const CardZoomModal: React.FC<CardZoomModalProps> = ({
  card,
  onClose,
  themeSide = 'runner',
}) => {
  const isCorpTheme = themeSide === 'corp';
  const gameState = useLiveGameState();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, !!card);
  // Face picked with the flip button (faceCardDef numbering); null shows the side that is up.
  const [pickedFace, setPickedFace] = useState<{ id: string; face: number } | null>(null);

  useEffect(() => {
    if (!card) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [card, onClose]);

  if (!card) return null;
  const liveCard = gameState ? findCardAnywhere(gameState, card.instanceId) ?? card : card;
  const faces = faceCount(liveCard.cardCode);
  const face = pickedFace?.id === liveCard.instanceId ? pickedFace.face : shownFace(liveCard, gameState);
  const def = faceCardDef(liveCard.cardCode, face);
  const nextFace = (face + 1) % faces;
  const flipLabel = faces > 2 ? `Side ${nextFace + 1} of ${faces}` : nextFace === 0 ? 'View front' : 'View flip side';
  const isCorp = def.side_code === 'corp';
  const showUnrezzed = !!gameState && isInstalledCorpCard(gameState, liveCard) && !liveCard.isRezzed && !liveCard.faceUp;
  const mods = gameState ? liveCardModifiers(gameState, liveCard) : undefined;
  const liveNote = gameState ? (liveScriptValue(gameState, liveCard) ?? (!showUnrezzed ? cardConditionNote(gameState, liveCard) : null)) : null;
  const keywords = def.text ? cardKeywords(def.text) : [];
  const creditTokens = liveCard.tokens?.credit ?? 0;
  const virusTokens = liveCard.tokens?.virus ?? 0;
  const powerTokens = liveCard.tokens?.power ?? 0;
  const agendaTokens = liveCard.tokens?.agenda ?? 0;

  return createPortal(
    <div
      onClick={onClose}
      data-testid="card-zoom-modal"
      className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-4 modal-enter"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={def.title}
        onClick={(e) => e.stopPropagation()}
        className={`relative max-w-2xl w-full max-h-[calc(100dvh-1.25rem)] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto border p-4 sm:p-6 shadow-2xl flex flex-col md:flex-row gap-4 sm:gap-6 text-slate-100 ${
          isCorpTheme
            ? `corp-glass-panel rounded-[12px] font-corp ${isCorp ? 'border-sky-400/50 shadow-cyan-950/50' : 'border-rose-400/50 shadow-pink-950/50'}`
            : `bg-[#090d15] rounded-[2px] font-mono ${isCorp ? 'border-cyan-600/80 shadow-cyan-950/50' : 'border-pink-600/80 shadow-pink-950/50'}`
        }`}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          aria-label="Close card inspect"
          data-testid="close-card-zoom"
          className={`sticky md:absolute top-0 md:top-4 right-0 md:right-4 self-end -mb-8 md:mb-0 p-2 sm:p-1.5 text-slate-300 hover:text-white border active:translate-y-[1px] transition-colors z-20 ${
            isCorpTheme
              ? 'bg-white/[0.06] hover:bg-white/[0.12] rounded-[8px] border-sky-300/25'
              : 'bg-[#0e1422]/95 hover:bg-slate-800 rounded-[2px] border-slate-700 border-b-2 border-b-slate-600 active:border-b-[1px]'
          }`}
          title="Close (Esc)"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Large Crisp Card Image */}
        <div className="w-full md:w-72 shrink-0 flex flex-col items-center justify-center gap-2">
          <CardArtImage
            src={getCardImageUrl(faceImageCode(liveCard.cardCode, face))}
            alt={def.title}
            def={def}
            loading="eager"
            className="w-auto max-w-full h-auto max-h-[36dvh] sm:max-h-[42dvh] md:max-h-[460px] aspect-[63/88] object-contain rounded-[2px] shadow-2xl border border-slate-800"
          />
          {faces > 1 && (
            <button
              type="button"
              data-testid="zoom-flip-face"
              onClick={() => setPickedFace({ id: liveCard.instanceId, face: nextFace })}
              title="Show the other side of this card"
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold uppercase tracking-wider border active:translate-y-[1px] transition-colors ${
                isCorpTheme
                  ? 'bg-white/[0.06] hover:bg-white/[0.12] rounded-[8px] border-sky-300/25 text-sky-200'
                  : 'bg-[#0e1422]/95 hover:bg-slate-800 rounded-[2px] border-slate-700 text-pink-200'
              }`}
            >
              <RefreshCw className="w-4 h-4" /> {flipLabel}
            </button>
          )}
        </div>

        {/* Details & Rules Panel */}
        <div className="flex-1 flex flex-col justify-between md:overflow-y-auto md:max-h-[460px]">
          <div>
            {/* Header info */}
            <div className="flex items-center gap-2 mb-2 text-xs font-bold uppercase tracking-wider pr-8 md:pr-10">
              <span
                className={`px-2 py-0.5 rounded border ${
                  isCorp
                    ? 'bg-cyan-950 border-cyan-700 text-cyan-300'
                    : 'bg-pink-950 border-pink-700 text-pink-300'
                }`}
              >
                {def.side_code} // {def.type_code}
              </span>
              {showUnrezzed && (
                <span
                  data-testid="zoom-unrezzed-badge"
                  className="px-2 py-0.5 rounded border bg-amber-950 border-amber-600 text-amber-300 flex items-center gap-1"
                >
                  <AlertCircle className="w-3 h-3" /> <Keyword id="unrezzed">Unrezzed</Keyword>
                </span>
              )}
            </div>

            <h2 className={`text-xl sm:text-2xl font-cyber font-black ${isCorp ? 'text-cyan-300' : 'text-pink-300'}`}>
              {def.title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 italic mb-3 sm:mb-4">
              {typeLine(def, liveCard)} · <span className={`not-italic ${FACTION_COLOR[def.faction_code]}`}>{FACTION_LABEL[def.faction_code]}</span>
            </p>

            {/* Stats row */}
            <div className="flex flex-wrap gap-1.5 sm:gap-2 mb-3 sm:mb-4 text-xs">
              {def.cost !== null && def.cost !== undefined && (
                <div
                  className={`flex items-center gap-1.5 bg-[#0b101b] border px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px] ${
                    mods?.cost
                      ? mods.cost.current < mods.cost.printed
                        ? 'border-emerald-600/80'
                        : 'border-amber-500/80'
                      : 'border-slate-800'
                  }`}
                >
                  <CreditIcon className="w-4 h-4 text-amber-400" />
                  <Keyword id="credit" className="text-slate-400">Cost:</Keyword>
                  {mods?.cost ? (
                    <span className={`font-bold ${mods.cost.current < mods.cost.printed ? 'text-emerald-300' : 'text-amber-300'}`}>
                      <Credits amount={mods.cost.current} />{' '}
                      <span className="text-slate-400 font-normal">(was {mods.cost.printed})</span>
                    </span>
                  ) : (
                    <span className="font-bold text-amber-300">{def.cost} Credits</span>
                  )}
                </div>
              )}
              {def.strength !== null && def.strength !== undefined && (
                <div
                  className={`flex items-center gap-1.5 bg-[#0b101b] border px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px] ${
                    mods?.strength
                      ? mods.strength.current > mods.strength.printed
                        ? 'border-emerald-600/80'
                        : 'border-amber-500/80'
                      : 'border-slate-800'
                  }`}
                >
                  <Shield className="w-4 h-4 text-cyan-400" />
                  <Keyword id="strength" className="text-slate-400">Strength:</Keyword>
                  {mods?.strength ? (
                    <span className={`font-bold ${mods.strength.current > mods.strength.printed ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {mods.strength.current}{' '}
                      <span className="text-slate-400 font-normal">(was {mods.strength.printed})</span>
                    </span>
                  ) : (
                    <span className="font-bold text-cyan-300">{def.strength}</span>
                  )}
                </div>
              )}
              {def.agenda_points !== undefined && (
                <div className="flex items-center gap-1.5 bg-[#0b101b] border border-slate-800 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]">
                  <AgendaDiamondIcon className="w-4 h-4 text-cyan-400" />
                  <Keyword id="advancement-requirement" className="text-slate-400">Agenda Points:</Keyword>
                  <span className="font-bold text-cyan-300">
                    {def.agenda_points} (Req: {def.advancement_cost || 0})
                  </span>
                </div>
              )}
              {def.memory_cost !== null && def.memory_cost !== undefined && (
                <div className="flex items-center gap-1.5 bg-[#0b101b] border border-slate-800 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]">
                  <MuIcon className="w-4 h-4 text-pink-400" />
                  <Keyword id="mu" className="text-slate-400">Memory:</Keyword>
                  <span className="font-bold text-pink-300 inline-flex items-center gap-[0.15em]">{def.memory_cost}<MuIcon /></span>
                </div>
              )}
              {def.trash_cost !== null && def.trash_cost !== undefined && (
                <div className="flex items-center gap-1.5 bg-[#0b101b] border border-slate-800 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]">
                  <Trash2 className="w-4 h-4 text-red-400" />
                  <Keyword id="trash-cost" className="text-slate-400">Trash:</Keyword>
                  <span className="font-bold text-red-300">{def.trash_cost} Credits</span>
                </div>
              )}
              {liveCard.advancementCounters > 0 && (
                <div
                  data-testid="zoom-advancement-counters"
                  className="flex items-center gap-1.5 bg-amber-950/50 border border-amber-500/60 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]"
                >
                  <AdvancementIcon className="w-4 h-4 text-amber-400" />
                  <span className="text-slate-300">Advancement:</span>
                  <span className="font-bold text-amber-300">{liveCard.advancementCounters}</span>
                </div>
              )}
              {creditTokens > 0 && (
                <div
                  data-testid="zoom-credit-tokens"
                  className="flex items-center gap-1.5 bg-amber-950/40 border border-amber-600/60 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]"
                >
                  <CreditIcon className="w-4 h-4 text-amber-400" />
                  <span className="text-slate-300">Hosted:</span>
                  <span className="font-bold text-amber-300"><Credits amount={creditTokens} /></span>
                </div>
              )}
              {virusTokens > 0 && (
                <div
                  data-testid="zoom-virus-tokens"
                  className="flex items-center gap-1.5 bg-lime-950/40 border border-lime-600/60 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]"
                >
                  <VirusIcon className="w-4 h-4 text-lime-400" />
                  <span className="text-slate-300">Virus:</span>
                  <span className="font-bold text-lime-300">{virusTokens}</span>
                </div>
              )}
              {powerTokens > 0 && (
                <div
                  data-testid="zoom-power-tokens"
                  className="flex items-center gap-1.5 bg-sky-950/40 border border-sky-500/60 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]"
                >
                  <PowerIcon className="w-4 h-4 text-sky-400" />
                  <span className="text-slate-300">Power:</span>
                  <span className="font-bold text-sky-300">{powerTokens}</span>
                </div>
              )}
              {agendaTokens > 0 && (
                <div
                  data-testid="zoom-agenda-tokens"
                  className="flex items-center gap-1.5 bg-cyan-950/40 border border-cyan-500/60 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-[2px]"
                >
                  <AgendaIcon className="w-4 h-4 text-cyan-400" />
                  <span className="text-slate-300">Agenda:</span>
                  <span className="font-bold text-cyan-300">{agendaTokens}</span>
                </div>
              )}
            </div>

            {liveNote && (
              <div
                data-testid="zoom-live-value"
                className="mb-3 sm:mb-4 px-3 py-2 rounded-[2px] bg-amber-950/60 border border-amber-500/60 text-xs sm:text-sm font-mono font-semibold text-amber-200 flex items-center gap-1 flex-wrap"
              >
                {renderSymbols(liveNote)}
              </div>
            )}

            {/* Rules Text */}
            {def.text && (
              <div className="bg-[#0b101b]/90 rounded-[2px] p-3 sm:p-4 border border-slate-800 text-xs sm:text-sm leading-relaxed mb-3 sm:mb-4">
                <div
                  className="card-rules-text space-y-1"
                  dangerouslySetInnerHTML={{
                    __html: cardTextHtml(def.text),
                  }}
                />
              </div>
            )}

            {/* Glossary definitions for terms on the card (shown on mobile/tablet where hover isn't used) */}
            {keywords.length > 0 && (
              <div className="md:hidden mb-3 space-y-1 text-[11px] leading-snug bg-[#06090e]/70 border border-slate-800/80 rounded-[2px] p-2.5" data-testid="zoom-keywords">
                {keywords.map(id => (
                  <div key={id}>
                    <span className="font-bold text-amber-300">{GLOSSARY[id].term}:</span>{' '}
                    <span className="text-slate-400">{GLOSSARY[id].text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Flavor Text */}
          {def.flavor && (
            <div
              className="text-xs text-slate-400 italic border-t border-slate-900 pt-2.5 sm:pt-3 [&_em]:not-italic [&_em]:text-slate-200 [&_strong]:not-italic [&_strong]:font-semibold [&_strong]:text-slate-300"
              dangerouslySetInnerHTML={{ __html: flavorTextHtml(def.flavor) }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
