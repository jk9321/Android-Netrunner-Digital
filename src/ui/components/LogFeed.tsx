import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, Search, X } from 'lucide-react';
import { SideCode } from '../../core/types/card';
import { LogEntry } from '../../core/types/state';
import { CardNameText } from './CardNameText';
import { Viewer } from '../viewer';
import { shouldReduceMotion } from '../animations';

interface LogFeedProps {
  logs: LogEntry[];
  /** Lines kept secret from this side show their public wording. */
  viewer: Viewer;
  /** Height classes (default h-48). */
  className?: string;
  /** Chrome theme: sleek Obsidian Glass Activity Log for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
}

/** Matches search query tokens against log text, aliasing "rd" to "R&D" without matching "card". */
function matchesSearch(message: string, player: string, query: string): boolean {
  const fullText = `${player} ${message}`.toLowerCase();
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  return tokens.every(token => {
    if (token === 'rd' || token === 'r&d' || token === 'r and d') {
      return fullText.includes('r&d') || fullText.includes('r & d') || /\brd\b/.test(fullText);
    }
    return fullText.includes(token);
  });
}

/**
 * Memoized, as is each line: the log only grows, so a re-render of the table
 * (a card selected, a zone opened) draws nothing here, and a new move draws
 * only its new lines.
 */
export const LogFeed: React.FC<LogFeedProps> = React.memo(({ logs, viewer, className = 'h-48', themeSide = 'runner' }) => {
  const isCorpTheme = themeSide === 'corp';
  const listRef = useRef<HTMLDivElement>(null);
  const seenCountRef = useRef(logs.length);
  const prevLenRef = useRef(logs.length);
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    seenCountRef.current = logs.length;
  }, [logs.length]);

  const isFiltering = searchQuery.trim().length > 0;

  const filteredLogs = isFiltering
    ? logs.filter(log => {
        const message = log.secret?.from === viewer ? log.secret.publicMessage : log.message;
        return matchesSearch(message, log.player, searchQuery);
      })
    : logs;

  const pinnedToBottomRef = useRef(true);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastHeightRef = useRef<number | null>(null);

  const jumpToLatest = () => {
    const list = listRef.current;
    pinnedToBottomRef.current = true;
    setUnreadCount(0);
    if (!list) return;
    const behavior = shouldReduceMotion() ? 'instant' : 'smooth';
    list.scrollTo({ top: list.scrollHeight, behavior });
  };

  // Track whether the user is reading at the bottom; ignore scroll events caused by container resizes.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    lastHeightRef.current = list.clientHeight;
    let lastTop = list.scrollTop;
    const onScroll = () => {
      const top = list.scrollTop;
      const movedUp = top < lastTop;
      lastTop = top;
      if (lastHeightRef.current !== null && list.clientHeight !== lastHeightRef.current) return;
      const atBottom = list.scrollHeight - top - list.clientHeight <= 24;
      if (atBottom) {
        pinnedToBottomRef.current = true;
        setUnreadCount(0);
      } else if (movedUp) {
        // Only the reader scrolling up unpins: our own smooth scroll toward the bottom (still short of it) must not
        pinnedToBottomRef.current = false;
      }
    };
    list.addEventListener('scroll', onScroll, { passive: true });
    return () => list.removeEventListener('scroll', onScroll);
  }, []);

  // When bottom panels appear or grow and shrink the log above them, stay anchored on the newest entry.
  useEffect(() => {
    if (isFiltering || typeof ResizeObserver === 'undefined') return;
    const list = listRef.current;
    if (!list) return;
    lastHeightRef.current = list.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextHeight = list.clientHeight;
      if (nextHeight !== lastHeightRef.current) {
        lastHeightRef.current = nextHeight;
        if (pinnedToBottomRef.current) {
          list.scrollTop = list.scrollHeight;
        }
      }
    });
    observer.observe(list);
    // The sidebar log has a fixed height, so a newest line that keeps growing after the scroll (the typewriter
    // reveal wrapping onto more lines) changes only the content's height: follow it to the true bottom.
    const content = contentRef.current;
    let lastContentHeight = content?.offsetHeight ?? 0;
    const contentObserver = new ResizeObserver(() => {
      if (!content) return;
      const h = content.offsetHeight;
      const grew = h > lastContentHeight;
      lastContentHeight = h;
      if (grew && pinnedToBottomRef.current) list.scrollTop = list.scrollHeight;
    });
    if (content) contentObserver.observe(content);
    return () => {
      observer.disconnect();
      contentObserver.disconnect();
    };
  }, [isFiltering]);

  // Keep the newest entry in view when new logs arrive — unless the user has scrolled up to read earlier turns.
  useEffect(() => {
    const added = Math.max(0, logs.length - prevLenRef.current);
    prevLenRef.current = logs.length;
    if (isFiltering) return;
    const list = listRef.current;
    if (!list) return;
    if (!pinnedToBottomRef.current) {
      if (added > 0) setUnreadCount(c => c + added);
      return;
    }
    const behavior = shouldReduceMotion() ? 'instant' : 'smooth';
    list.scrollTo({ top: list.scrollHeight, behavior });
    const timer = setTimeout(() => {
      if (pinnedToBottomRef.current) list.scrollTo({ top: list.scrollHeight, behavior });
    }, 135);
    return () => clearTimeout(timer);
  }, [logs.length, isFiltering]);

  return (
    <div
      data-testid="log-feed"
      className={`flex flex-col ${className} border overflow-hidden text-xs relative ${
        isCorpTheme
          ? 'corp-glass-panel rounded-[12px] font-corp tabular-nums'
          : 'bg-[#070b12] border-slate-800 rounded-[2px] font-mono shadow-inner'
      }`}
    >
      <div
        className={`flex items-center gap-2 px-3 py-1.5 border-b text-[11px] text-slate-400 z-10 min-w-0 ${
          isCorpTheme ? 'bg-white/[0.025] border-sky-300/15' : 'bg-[#0c121d] border-slate-800'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            isCorpTheme ? 'bg-sky-400' : 'bg-emerald-400 animate-pulse'
          }`}
        />
        <span
          className={`min-w-0 truncate ${
            isCorpTheme ? 'font-semibold text-slate-100' : 'font-bold tracking-wider uppercase text-slate-200'
          }`}
        >
          {isCorpTheme ? 'Activity Log' : 'SYS.TRACE // STACKHEAP'}
        </span>
        <span
          className={`ml-auto text-[10px] text-slate-500 shrink-0 whitespace-nowrap ${
            isCorpTheme ? 'font-medium' : 'font-mono tracking-wider uppercase'
          }`}
        >
          {isCorpTheme
            ? isFiltering
              ? `${filteredLogs.length} of ${logs.length}`
              : `${logs.length} events`
            : isFiltering
              ? `${filteredLogs.length} OF ${logs.length} EVT`
              : `PORT:443 // ${logs.length} EVT`}
        </span>
      </div>

      <div className="relative flex-1 min-h-0 flex flex-col">
        <div ref={listRef} className="flex-1 overflow-y-auto p-2.5 z-10">
          <div ref={contentRef} className="space-y-1.5">
            {filteredLogs.length === 0 && isFiltering ? (
              <div className="text-[11px] text-slate-500 italic py-2 text-center">
                No matching log entries found for "{searchQuery}".
              </div>
            ) : (
              (() => {
                let lastTurn: number | null = null;
                return filteredLogs.map((log, index) => {
                  const message = log.secret?.from === viewer ? log.secret.publicMessage : log.message;
                  if (!message) return null;
                  const showTurnDivider = log.turnNumber !== lastTurn;
                  lastTurn = log.turnNumber;
                  const isNew = !isFiltering && index >= seenCountRef.current;
                  const turnLabel = log.turnNumber <= 0 ? 'Setup' : `Turn ${log.turnNumber}`;
                  return (
                    <React.Fragment key={log.id}>
                      {showTurnDivider && (
                        <div
                          data-testid="log-turn-divider"
                          data-turn={log.turnNumber}
                          className={`flex items-center gap-2 pt-1.5 pb-0.5 first:pt-0 select-none ${
                            isCorpTheme ? 'font-corp' : 'font-mono'
                          }`}
                        >
                          <span className={`h-px flex-1 ${isCorpTheme ? 'bg-sky-300/15' : 'bg-slate-800'}`} />
                          <span
                            className={`text-[10px] tracking-wider ${
                              isCorpTheme
                                ? 'font-semibold text-sky-300/80'
                                : 'font-bold uppercase text-slate-400'
                            }`}
                          >
                            {isCorpTheme ? turnLabel : `// ${turnLabel}`}
                          </span>
                          <span className={`h-px flex-1 ${isCorpTheme ? 'bg-sky-300/15' : 'bg-slate-800'}`} />
                        </div>
                      )}
                      <LogLine player={log.player} message={message} animate={isNew} isCorpTheme={isCorpTheme} />
                    </React.Fragment>
                  );
                });
              })()
            )}
          </div>
        </div>
        {!isFiltering && unreadCount > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            data-testid="log-jump-latest"
            className={`absolute bottom-2 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] shadow-lg transition-colors ${
              isCorpTheme
                ? 'rounded-full bg-[#0e1a29]/95 hover:bg-sky-950 text-sky-200 hover:text-white border border-sky-400/50 font-corp font-semibold'
                : 'rounded-[2px] bg-[#0c1524]/95 hover:bg-cyan-950 text-cyan-300 hover:text-white border border-cyan-500/80 font-mono font-bold'
            }`}
          >
            <ArrowDown className="w-3 h-3" />
            {unreadCount} new {unreadCount === 1 ? 'entry' : 'entries'}
          </button>
        )}
      </div>

      {/* Log Search Bar */}
      <div
        className={`flex items-center gap-1.5 px-2.5 py-1.5 border-t text-[11px] text-slate-400 z-10 ${
          isCorpTheme ? 'bg-white/[0.025] border-sky-300/15' : 'bg-[#0c121d] border-slate-800'
        }`}
      >
        {isCorpTheme ? (
          <Search className="w-3 h-3 text-slate-500 shrink-0" />
        ) : (
          <span className="text-cyan-400 font-bold select-none">&gt;</span>
        )}
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') setSearchQuery('');
          }}
          placeholder={isCorpTheme ? 'Filter activity… (Esc to clear)' : 'search log... (Esc to clear)'}
          className={`bg-transparent flex-1 outline-none text-slate-200 placeholder:text-slate-400 text-[11px] ${
            isCorpTheme ? 'font-corp' : 'font-mono'
          }`}
        />
        {isFiltering && (
          <div className="flex items-center gap-2">
            <span className={`text-[10px] font-semibold ${isCorpTheme ? 'text-sky-300 font-corp' : 'text-cyan-400 font-mono'}`}>
              {filteredLogs.length} {filteredLogs.length === 1 ? (isCorpTheme ? 'match' : 'MATCH') : isCorpTheme ? 'matches' : 'MATCHES'}
            </span>
            <button
              onClick={() => setSearchQuery('')}
              className={`text-slate-400 hover:text-slate-200 bg-slate-800 hover:bg-slate-700 p-0.5 ${isCorpTheme ? 'rounded-full' : 'rounded-[2px]'}`}
              title="Clear search (Esc)"
              aria-label="Clear search"
              type="button"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

interface LogLineProps {
  player: LogEntry['player'];
  message: string;
  animate?: boolean;
  isCorpTheme?: boolean;
}

const LogLine = React.memo(({ player, message, animate = false, isCorpTheme = false }: LogLineProps) => {
  const shouldAnimate = animate && !shouldReduceMotion();
  const [displayedLength, setDisplayedLength] = useState(() => (shouldAnimate ? 0 : message.length));

  useEffect(() => {
    if (!shouldAnimate || displayedLength >= message.length) return;
    const totalLen = message.length;
    const stepMs = Math.max(4, Math.floor(120 / totalLen));
    const timer = setInterval(() => {
      setDisplayedLength(prev => {
        if (prev + 1 >= totalLen) {
          clearInterval(timer);
          return totalLen;
        }
        return prev + 1;
      });
    }, stepMs);
    return () => clearInterval(timer);
  }, [shouldAnimate, message.length]);

  const isTyping = shouldAnimate && displayedLength < message.length;
  const currentText = isTyping ? message.slice(0, displayedLength) : message;

  const colorClass = isCorpTheme
    ? player === 'corp'
      ? 'text-sky-300 border-sky-400/30 bg-sky-400/10'
      : player === 'runner'
        ? 'text-rose-300 border-rose-400/30 bg-rose-400/10'
        : 'text-amber-300 border-amber-400/30 bg-amber-400/10'
    : player === 'corp'
      ? 'text-cyan-400 border-cyan-800/60 bg-cyan-950/40'
      : player === 'runner'
        ? 'text-pink-400 border-pink-800/60 bg-pink-950/40'
        : 'text-amber-400 border-amber-800/60 bg-amber-950/40';

  return (
    <div className="leading-snug flex items-start gap-1.5 text-[11.5px] text-slate-300">
      <span
        className={`text-[10px] border shrink-0 ${
          isCorpTheme
            ? `capitalize font-semibold px-1.5 py-0.5 rounded-full ${colorClass}`
            : `uppercase font-bold px-1 py-0.5 rounded-[2px] ${colorClass}`
        }`}
      >
        {player}
      </span>
      <span className="flex-1">
        <CardNameText text={currentText} nameClassName="text-slate-100 font-medium underline decoration-slate-600/50 underline-offset-2" />
        {isTyping && !isCorpTheme && (
          <span className="inline-block w-[6px] h-[11px] bg-cyan-400 ml-0.5 align-middle animate-pulse" aria-hidden="true" />
        )}
      </span>
    </div>
  );
});
