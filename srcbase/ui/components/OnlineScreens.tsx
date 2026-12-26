import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, Share2, Smartphone, WifiOff } from 'lucide-react';
import { FormatId, SideCode, getFormat } from '../../core';
import type { OnlineStatus } from '../../net/client';
import { inviteLink } from '../../net/lobby';
import { displayRoomCode } from '../../net/protocol';

const panel = 'w-full max-w-md bg-[#090d15] border border-slate-700 rounded-[2px] shadow-2xl p-6 text-center space-y-4';
const primary =
  'min-h-[44px] px-6 py-2.5 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold rounded-[2px] border-b-2 border-amber-700 text-sm inline-flex items-center justify-center gap-2 active:translate-y-[1px] active:border-b-[1px]';
const secondary =
  'min-h-[44px] px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 text-sm inline-flex items-center justify-center gap-2 active:translate-y-[1px] active:border-b-[1px]';
const screenShell =
  'min-h-[100dvh] text-slate-100 font-mono flex flex-col items-center px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]';

function Title() {
  return (
    <h1 className="font-cyber font-black tracking-wider text-2xl sm:text-3xl select-none mb-6">
      <span className="text-cyan-400">STACK</span>
      <span className="text-amber-400 mx-1.5 font-mono font-normal">//</span>
      <span className="text-pink-500">HEAP</span>
    </h1>
  );
}

/**
 * The host's screen until the second player joins: the code, the invite link
 * with Copy link / Copy code / native Share, chosen game summary, and Cancel
 * (the room expires on its own). The game starts by itself when its first state arrives.
 */
export function WaitingRoom({
  code,
  connected,
  onCancel,
  side,
  deckName,
  format,
}: {
  code: string;
  connected: boolean;
  onCancel: () => void;
  side?: SideCode;
  deckName?: string;
  format?: FormatId;
}) {
  const link = inviteLink(code);
  const formattedCode = displayRoomCode(code);
  const [copied, setCopied] = useState<'link' | 'code' | 'error' | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    [],
  );

  const scheduleReset = () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(null), 2000);
  };

  const copyText = async (text: string, kind: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      scheduleReset();
    } catch {
      setCopied('error');
    }
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const shareInvite = async () => {
    if (!canShare) return;
    try {
      await navigator.share({
        title: 'STACK // HEAP · Netrunner Invite',
        text: `Join my Netrunner game (${formattedCode})`,
        url: link,
      });
    } catch {
      // User dismissed share sheet or share unavailable; keep screen quiet
    }
  };

  return (
    <div className={screenShell} data-testid="waiting-room">
      <Title />
      <div className={panel}>
        <p className="text-xs uppercase tracking-wider text-slate-400 font-bold">Game code</p>
        <p className="font-cyber font-black text-4xl tracking-[0.2em] text-amber-300 select-all" data-testid="room-code">
          {formattedCode}
        </p>
        {(side || deckName || format) && (
          <div
            data-testid="waiting-room-summary"
            className="flex flex-wrap items-center justify-center gap-1.5 text-xs bg-[#05080e] border border-slate-800 rounded-[2px] px-3 py-2"
          >
            {side && (
              <span className={`font-bold ${side === 'corp' ? 'text-cyan-300' : 'text-pink-300'}`}>
                {side === 'corp' ? 'Corp' : 'Runner'}
              </span>
            )}
            {deckName && (
              <>
                {side && <span className="text-slate-600">·</span>}
                <span className="text-slate-200 truncate max-w-[14rem]">{deckName}</span>
              </>
            )}
            {format && (
              <>
                {(side || deckName) && <span className="text-slate-600">·</span>}
                <span className="text-sky-300 font-bold">{getFormat(format).name}</span>
              </>
            )}
          </div>
        )}
        <p className="text-xs text-slate-400">Send your opponent this link, or the code to type in under Play online, Join with a code.</p>
        <div className="flex items-stretch gap-2">
          <input
            readOnly
            value={link}
            aria-label="Invite link"
            onFocus={e => e.currentTarget.select()}
            className="flex-1 min-w-0 bg-[#05080e] border border-slate-700 rounded-[2px] px-2 py-1.5 text-xs text-slate-200"
            data-testid="invite-link"
          />
          <button type="button" onClick={() => void copyText(link, 'link')} className={secondary} data-testid="copy-link">
            {copied === 'link' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            {copied === 'link' ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={() => void copyText(formattedCode, 'code')} className={secondary} data-testid="copy-code">
            {copied === 'code' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            {copied === 'code' ? 'Code copied' : 'Copy code'}
          </button>
          {canShare && (
            <button type="button" onClick={() => void shareInvite()} className={secondary} data-testid="share-invite">
              <Share2 className="w-4 h-4" /> Share
            </button>
          )}
        </div>
        {copied === 'error' && <p className="text-xs text-amber-400">This browser would not copy automatically: select the link or code and copy it by hand.</p>}
        <p className="text-sm text-slate-200 flex items-center justify-center gap-2" data-testid="waiting-for-opponent">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          {connected ? 'Waiting for opponent' : 'Connecting to the game…'}
        </p>
        <p className="text-[12px] text-slate-400">The game starts by itself when they join.</p>
        <button type="button" onClick={onCancel} className={secondary} data-testid="cancel-host">
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Everyone but a host whose game has not started (a joiner, a reload
 * mid-game) until the first state arrives. Leaving here keeps the seat: a
 * reload comes back to the game; Forget this game clears the saved session.
 */
export function ConnectingScreen({
  code,
  reconnecting = false,
  onLeave,
  onForget,
}: {
  code?: string;
  reconnecting?: boolean;
  onLeave: () => void;
  onForget?: () => void;
}) {
  return (
    <div className={screenShell} data-testid="online-connecting">
      <Title />
      <div className={panel}>
        {code && (
          <p className="text-xs uppercase tracking-wider text-slate-400 font-bold" data-testid="connecting-room-code">
            Game <span className="font-cyber text-amber-300 tracking-[0.15em] ml-1">{displayRoomCode(code)}</span>
          </p>
        )}
        <p className="text-sm text-slate-200 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          {reconnecting ? 'Reconnecting to the game…' : 'Connecting to the game…'}
        </p>
        <div className="flex flex-col items-center gap-2 pt-1">
          <button type="button" onClick={onLeave} className={secondary} data-testid="connecting-back">
            Back to the start screen
          </button>
          {onForget && (
            <button
              type="button"
              onClick={onForget}
              data-testid="connecting-forget"
              className="text-xs text-slate-400 hover:text-pink-300 underline underline-offset-2 py-1"
            >
              Forget this game
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

type NoticeStatus = Extract<OnlineStatus, 'replaced' | 'gone' | 'unseated' | 'refresh'>;

const NOTICES: Record<NoticeStatus, { title: string; text: string }> = {
  replaced: { title: 'This game is open somewhere else', text: 'You opened this game in another tab or on another device. Only one place can play it at a time.' },
  gone: { title: 'This game no longer exists', text: 'The game has ended or expired.' },
  unseated: { title: 'This browser is no longer seated at that game', text: 'The game is still there, but it no longer lets this browser in.' },
  refresh: { title: 'A new version is available', text: 'The game has been updated. Refresh the page to keep playing.' },
};

/** Shown instead of the table when the seat is taken elsewhere or lost, the room is gone, or the page must be refreshed. */
export function OnlineNotice({ status, onTakeOver, onLeave }: { status: NoticeStatus; onTakeOver: () => void; onLeave: () => void }) {
  const n = NOTICES[status];
  return (
    <div className={screenShell} data-testid={`online-${status}`}>
      <Title />
      <div className={panel}>
        <div className="flex justify-center text-amber-300">
          {status === 'replaced' ? <Smartphone className="w-8 h-8" /> : status === 'gone' || status === 'unseated' ? <WifiOff className="w-8 h-8" /> : <RefreshCw className="w-8 h-8" />}
        </div>
        <h2 className="font-cyber font-bold text-lg text-amber-300">{n.title}</h2>
        <p className="text-sm text-slate-300">{n.text}</p>
        <div className="flex flex-col items-center gap-2">
          {status === 'replaced' && (
            <button type="button" onClick={onTakeOver} className={primary} data-testid="play-here">
              Play here instead
            </button>
          )}
          {status === 'refresh' && (
            <button type="button" onClick={() => window.location.reload()} className={primary} data-testid="refresh-page">
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
          )}
          {status !== 'refresh' && (
            <button type="button" onClick={onLeave} className={secondary} data-testid="back-to-start">
              Back to the start screen
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
