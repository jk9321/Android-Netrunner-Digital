import React from 'react';
import { Loader2, Search } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import { shouldReduceMotion } from '../animations';
import { getCardImageUrl } from '../../data/cards';
import { LobbyFailure } from '../../net/lobby';
import { ONLINE_FORMATS, displayRoomCode, parseRoomCode } from '../../net/protocol';
import type { LobbyInfo } from '../../net/protocol';
import { SideToggle } from './SideToggle';
import {
  FORMAT_HINTS,
  HOST_FORMAT_KEY,
  MODES,
  OnlineRole,
  Opponent,
  PlayMode,
  choiceClass,
  goClass,
  identityTitle,
  other,
  remember,
  sideName,
} from '../deckPickerUtils';

/**
 * Extracts a formatted room code (e.g. `K7QM-2X`) when a player pastes a full invite URL
 * (`https://stackheap.run/play/K7QM-2X`) or whitespace-padded code into the Join Code input,
 * while leaving partial manual typing untouched.
 */
export function extractJoinCode(raw: string): string {
  const pathMatch = /\/play\/([^/?#\s]+)/i.exec(raw);
  if (pathMatch) {
    try {
      const parsed = parseRoomCode(decodeURIComponent(pathMatch[1]));
      if (parsed) return displayRoomCode(parsed);
    } catch {
      // Fall through to raw input if percent-decoding fails
    }
  }
  const trimmed = raw.trim();
  if (trimmed !== raw) {
    const parsed = parseRoomCode(trimmed);
    if (parsed) return displayRoomCode(parsed);
  }
  return raw;
}

interface OnlineLobbyPanelProps {
  mode: PlayMode;
  onChooseMode: (id: PlayMode) => void;
  opponent: Exclude<Opponent, 'people'>;
  onChooseOpponent: (id: Exclude<Opponent, 'people'>) => void;
  role: OnlineRole;
  onChooseRole: (id: OnlineRole) => void;
  hostSide: SideCode;
  onHostSide: (side: SideCode) => void;
  hostFormat: FormatId;
  onHostFormat: (format: FormatId) => void;
  codeText: string;
  onCodeTextChange: (text: string) => void;
  lobby: LobbyInfo | null;
  onlineError: LobbyFailure | null;
  busy: 'create' | 'find' | 'join' | null;
  onFindGame: () => void;
  selectedProblemsCount: number;
  hostProblemsCount: number;
  joinProblemsCount: number;
  onStartLocal: () => void;
  onCreateGame: () => void;
  onJoinGame: () => void;
  /** The chosen decks, between the settings and the go button. */
  children?: React.ReactNode;
}

/** Play-mode tabs, the online settings (host or join) with lobby preview and errors, the chosen decks, then the side switch and the go button. */
export const OnlineLobbyPanel: React.FC<OnlineLobbyPanelProps> = ({
  mode,
  onChooseMode,
  opponent,
  onChooseOpponent,
  role,
  onChooseRole,
  hostSide,
  onHostSide,
  hostFormat,
  onHostFormat,
  codeText,
  onCodeTextChange,
  lobby,
  onlineError,
  busy,
  onFindGame,
  selectedProblemsCount,
  hostProblemsCount,
  joinProblemsCount,
  onStartLocal,
  onCreateGame,
  onJoinGame,
  children,
}) => (
  <div className="w-full max-w-6xl mb-4 flex flex-col items-center gap-3 md:gap-4" data-testid="game-settings">
    <div className="w-full flex justify-between md:justify-center md:gap-7 border-b border-slate-800" role="radiogroup" aria-label="How do you want to play?">
      {MODES.map(m => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={mode === m.id}
          aria-label={m.label}
          onClick={() => onChooseMode(m.id)}
          title={m.hint}
          data-testid={`mode-${m.id}`}
          className={`min-h-[44px] px-0.5 -mb-px border-b-2 text-sm md:text-[15px] ${
            mode === m.id ? 'border-slate-100 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className="md:hidden">{m.short}</span>
          <span className="max-md:hidden">{m.label}</span>
        </button>
      ))}
    </div>

    {mode === 'online' && (
      <div key={role} className={`flex flex-col items-center gap-2.5 ${shouldReduceMotion() ? '' : 'animate-mode-slide'}`}>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="flex flex-wrap justify-center gap-2" role="radiogroup" aria-label="Host or join">
            <button
              role="radio"
              aria-checked={role === 'host'}
              onClick={() => onChooseRole('host')}
              data-testid="online-host"
              className={choiceClass(role === 'host')}
            >
              Host a game
            </button>
            <button
              role="radio"
              aria-checked={role === 'join'}
              onClick={() => onChooseRole('join')}
              data-testid="online-join"
              className={choiceClass(role === 'join')}
            >
              Join with a code
            </button>
          </div>
          {role === 'join' && (
            <form
              className="flex items-stretch gap-2"
              onSubmit={e => {
                e.preventDefault();
                onFindGame();
              }}
            >
              <input
                id="join-code"
                aria-label="Game code or invite link"
                value={codeText}
                onChange={e => onCodeTextChange(extractJoinCode(e.target.value))}
                placeholder="K7QM-2X"
                autoComplete="off"
                spellCheck={false}
                data-testid="join-code"
                className="w-36 bg-[#05080e] border border-slate-700 rounded-[2px] px-3 py-1.5 text-sm font-bold tracking-[0.2em] uppercase text-amber-200 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                disabled={busy === 'find' || codeText.trim().length === 0}
                data-testid="find-game"
                className="disabled:opacity-40 px-3 py-1.5 rounded-[3px] border border-slate-700 bg-[#080d14] hover:border-slate-500 text-sm text-slate-200 flex items-center gap-1"
              >
                {busy === 'find' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Find game
              </button>
            </form>
          )}
        </div>

        {role === 'host' && (
          <div className="flex flex-col items-center gap-2">
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
              <div className="flex flex-wrap items-center justify-center gap-1.5" role="radiogroup" aria-label="Format">
                <span className="text-sm text-slate-200 mr-2">Format</span>
                {ONLINE_FORMATS.map(f => (
                  <button
                    key={f}
                    role="radio"
                    aria-checked={hostFormat === f}
                    onClick={() => {
                      onHostFormat(f);
                      remember(HOST_FORMAT_KEY, f);
                    }}
                    title={FORMAT_HINTS[f]}
                    data-testid={`host-format-${f}`}
                    className={choiceClass(hostFormat === f)}
                  >
                    {getFormat(f).name}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-slate-400 text-center max-w-md" data-testid="host-format-hint">
              {FORMAT_HINTS[hostFormat]}
            </p>
          </div>
        )}
      </div>
    )}

    {mode === 'online' && role === 'join' && lobby && (
      <div className="flex items-center gap-3 p-3 rounded-[2px] border border-slate-700 bg-[#080d14]" data-testid="lobby-info">
        <img src={getCardImageUrl(lobby.hostIdentity)} alt="" className="w-14 h-20 object-cover rounded-[2px] border border-slate-700 shrink-0" />
        <div className="text-xs space-y-1">
          <div>
            The host plays the{' '}
            <span className={lobby.hostSide === 'corp' ? 'text-cyan-300 font-bold' : 'text-pink-300 font-bold'}>{sideName(lobby.hostSide)}</span>:{' '}
            <span className="font-bold text-slate-100" data-testid="lobby-identity">
              {identityTitle(lobby.hostIdentity)}
            </span>
          </div>
          <div>
            Format: <span className="font-bold text-sky-300" data-testid="lobby-format">{getFormat(lobby.format).name}</span>
          </div>
          <div>
            You play the{' '}
            <span className={other(lobby.hostSide) === 'corp' ? 'text-cyan-300 font-bold' : 'text-pink-300 font-bold'} data-testid="lobby-your-side">
              {sideName(other(lobby.hostSide))}
            </span>
            . Pick your deck below.
          </div>
        </div>
      </div>
    )}

    {mode === 'online' && onlineError && (
      <div className="text-xs text-pink-300 text-center max-w-md" role="alert" data-testid="online-error">
        <p className="font-bold">{onlineError.message}</p>
        {onlineError.reasons && onlineError.reasons.length > 0 && (
          <ul className="mt-1 text-pink-200/90 list-disc list-inside text-left">
            {onlineError.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
        {onlineError.refresh && (
          <button onClick={() => window.location.reload()} className="mt-2 px-3 py-1 rounded-[2px] bg-amber-500 text-black font-bold" data-testid="lobby-refresh">
            Refresh
          </button>
        )}
      </div>
    )}

    {children}

    {mode !== 'online' && selectedProblemsCount > 0 && (
      <p className="text-xs text-amber-400 text-center max-w-xs">A selected deck is not legal yet. Fix it in the deckbuilder to play it.</p>
    )}
    <div className="w-full flex flex-col md:flex-row md:flex-wrap items-center justify-center gap-3 md:gap-4">
      {mode === 'computer' && (
        <SideToggle
          side={opponent === 'ai-runner' ? 'corp' : 'runner'}
          onChange={side => onChooseOpponent(side === 'corp' ? 'ai-runner' : 'ai-corp')}
          testIds={{ corp: 'opponent-ai-runner', runner: 'opponent-ai-corp' }}
        />
      )}
      {mode === 'online' && role === 'host' && (
        <SideToggle side={hostSide} onChange={onHostSide} testIds={{ corp: 'host-side-corp', runner: 'host-side-runner' }} />
      )}
      {/* Phones have their own Start, fixed below the deck list */}
      {mode !== 'online' && (
        <button onClick={onStartLocal} disabled={selectedProblemsCount > 0} data-testid="start-game" className={`${goClass} max-md:hidden`}>
          Start game
        </button>
      )}
      {mode === 'online' && role === 'host' && (
        <>
          {hostProblemsCount > 0 && (
            <p className="text-xs text-amber-400 text-center md:order-first md:basis-full" data-testid="host-deck-illegal">
              Your deck is not legal in {getFormat(hostFormat).name}. Pick a legal one, or another format.
            </p>
          )}
          <button
            onClick={onCreateGame}
            disabled={hostProblemsCount > 0 || busy !== null}
            data-testid="create-game"
            className={goClass}
          >
            {busy === 'create' ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Create game
          </button>
        </>
      )}
      {mode === 'online' && role === 'join' && lobby && (
        <>
          {joinProblemsCount > 0 && (
            <p className="text-xs text-amber-400 text-center md:order-first md:basis-full" data-testid="join-deck-illegal">
              Your deck is not legal in {getFormat(lobby.format).name}. Pick a legal one.
            </p>
          )}
          <button
            onClick={onJoinGame}
            disabled={joinProblemsCount > 0 || busy !== null}
            data-testid="join-game"
            className={goClass}
          >
            {busy === 'join' ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Join game
          </button>
        </>
      )}
    </div>
  </div>
);
