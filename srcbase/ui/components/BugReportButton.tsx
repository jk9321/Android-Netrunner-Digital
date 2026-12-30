import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bug, Check, Gamepad2, Send, X } from 'lucide-react';
import { GameForReport, MAX_DESCRIPTION, MIN_DESCRIPTION, ReportScreen, buildReport, sendOnlineReport, sendReport } from '../bugReport';
import { clearFinishedGame } from '../savedGame';
import { useFocusTrap } from '../useFocusTrap';

interface BugReportButtonProps {
  screen: ReportScreen;
  /** The game to attach (deck lists, log, seed, snapshot), read when the report is sent. */
  game?: () => GameForReport | null;
  crash?: { message: string; stack?: string };
  /** An online game: the room attaches the whole game itself (the browser has only its own view). */
  online?: { code: string; token: string };
  /** Hide the "Report a bug" text below this width; the icon always shows. */
  textFrom?: 'always' | 'xl';
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: 'corp' | 'runner';
  className?: string;
}

type Status = { kind: 'editing' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; message: string };

/** The "Report a bug" button and its small form. Shown on every screen next to the title. */
export function BugReportButton({ screen, game, crash, online, textFrom = 'always', themeSide = 'runner', className = '' }: BugReportButtonProps) {
  const [open, setOpen] = useState(false);
  const isCorpTheme = themeSide === 'corp';
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="report-bug"
        title="Report a bug"
        aria-label="Report a bug"
        className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-1 text-[11px] whitespace-nowrap transition-all active:translate-y-[1px] ${
          isCorpTheme
            ? 'rounded-[8px] border border-sky-300/20 bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 hover:text-amber-300 hover:border-amber-400/50 font-corp font-semibold'
            : 'rounded-[2px] border border-slate-700/80 border-b-2 border-b-slate-600 bg-gradient-to-b from-slate-900 to-slate-950 text-slate-400 hover:text-amber-300 hover:border-amber-500/70 font-bold active:border-b-[1px]'
        } ${className}`}
      >
        <Bug className="w-3.5 h-3.5" />
        <span className={textFrom === 'xl' ? 'hidden xl:inline' : ''}>Report a bug</span>
      </button>
      {/* On <body>: the game header is its own stacking context, which would keep the form under the prompt panel */}
      {open && createPortal(<BugReportForm screen={screen} game={game} crash={crash} online={online} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

export function BugReportForm({
  screen,
  game,
  crash,
  online,
  onClose,
}: Pick<BugReportButtonProps, 'screen' | 'game' | 'crash' | 'online'> & { onClose: () => void }) {
  const [text, setText] = useState('');
  const [website, setWebsite] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'editing' });
  const textRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const inGame = !!game;
  // Beta builds only (like the bulk importer): file this game as a playtest game for the AI fixtures
  const canPlaytest = __BETA_TOOLS__ && inGame && !online && !crash;

  useEffect(() => {
    textRef.current?.focus();
  }, []);

  const length = text.trim().length;
  const tooShort = length < MIN_DESCRIPTION;
  const sending = status.kind === 'sending';

  const submit = async (e: React.FormEvent, playtest = false) => {
    e.preventDefault();
    if ((tooShort && !playtest) || sending) return;
    setStatus({ kind: 'sending' });
    if (online) {
      // Online the answer is only sent or failed (the server says no more)
      const ok = await sendOnlineReport(online, { description: text, website });
      setStatus(ok ? { kind: 'sent' } : { kind: 'error', message: 'The report could not be sent. Please try again later.' });
      return;
    }
    const sentGame = game?.() ?? null;
    const payload = await buildReport({ description: text, screen, website, playtest, game: sentGame, crash });
    const error = await sendReport(payload);
    if (!error && playtest && sentGame) clearFinishedGame(sentGame.config.seed);
    setStatus(error ? { kind: 'error', message: error } : { kind: 'sent' });
  };

  return (
    <div
      className="fixed inset-0 z-[10000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !sending) onClose();
      }}
      onKeyDown={e => {
        if (e.key === 'Escape' && !sending) {
          e.preventDefault();
          onClose();
        }
      }}
      data-testid="bug-report-dialog"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-title"
        className="w-full max-w-md bg-[#090d15] border border-amber-400/80 rounded-[2px] shadow-2xl font-mono text-slate-100"
      >
        <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-800 bg-slate-900/80 text-amber-300">
          <Bug className="w-4 h-4 shrink-0" />
          <h2 id="bug-report-title" className="font-cyber font-bold text-xs tracking-[0.2em]">
            REPORT A BUG
          </h2>
          <button type="button" onClick={onClose} disabled={sending} className="ml-auto text-slate-500 hover:text-white" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {status.kind === 'sent' ? (
          <div className="px-5 py-5 space-y-4">
            <p className="text-sm flex items-center gap-2" data-testid="bug-report-sent">
              <Check className="w-4 h-4 text-emerald-400" /> Thanks, report sent.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                autoFocus
                className="px-4 py-2 text-xs font-bold rounded-[2px] border-b-2 border-amber-700 bg-amber-500 hover:bg-amber-400 text-black active:translate-y-[1px] active:border-b-[1px]"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="px-5 py-4 space-y-3">
            <label htmlFor="bug-report-text" className="block text-xs text-slate-300">
              What went wrong? What did you expect to happen?
            </label>
            <textarea
              id="bug-report-text"
              ref={textRef}
              value={text}
              onChange={e => setText(e.target.value)}
              maxLength={MAX_DESCRIPTION}
              rows={5}
              disabled={sending}
              data-testid="bug-report-text"
              className="w-full bg-[#080d15] border border-slate-700 rounded-[2px] px-3 py-2 text-sm focus:outline-none focus:border-amber-400 resize-y"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>{tooShort && length > 0 ? `At least ${MIN_DESCRIPTION} characters` : ''}</span>
              <span data-testid="bug-report-count">
                {text.length} / {MAX_DESCRIPTION}
              </span>
            </div>
            {/* Hidden from people; bots that fill every field get their report dropped */}
            <input
              type="text"
              name="website"
              value={website}
              onChange={e => setWebsite(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="absolute -left-[9999px] w-px h-px opacity-0"
            />
            <p className="text-[11px] text-slate-400 leading-relaxed" data-testid="bug-report-privacy">
              Reports are public. Please don't include your name, email or any other personal details.
              {online
                ? " Your report includes the whole game so the bug can be replayed: every move, the log, both deck lists, and both players' hidden cards (hands, face-down cards and decks). This is sent even if the game isn't over yet."
                : inGame
                ? ' Both deck lists, the game log and the game seed are sent with your report so the bug can be replayed.'
                : ' The report includes which screen you were on and the app version.'}
            </p>
            {status.kind === 'error' && (
              <p className="text-xs text-pink-400" role="alert" data-testid="bug-report-error">
                {status.message}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={sending}
                className="px-4 py-2 text-xs font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 active:translate-y-[1px] active:border-b-[1px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={tooShort || sending}
                data-testid="bug-report-send"
                className="px-4 py-2 text-xs font-bold rounded-[2px] border-b-2 border-amber-700 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 active:translate-y-[1px] active:border-b-[1px]"
              >
                <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send report'}
              </button>
              {canPlaytest && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={e => void submit(e, true)}
                  title="Beta only: files this whole game as a playtest game for the AI team (the note is optional), not as a bug"
                  data-testid="bug-report-playtest"
                  className="px-4 py-2 text-xs font-bold rounded-[2px] border border-cyan-700 border-b-2 border-b-cyan-600 bg-cyan-900/60 hover:bg-cyan-800/60 text-cyan-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 active:translate-y-[1px] active:border-b-[1px]"
                >
                  <Gamepad2 className="w-3.5 h-3.5" /> Submit playtest game
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
