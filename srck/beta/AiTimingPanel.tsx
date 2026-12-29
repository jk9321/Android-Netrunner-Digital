import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { SideCode } from '../core';
import { useFocusTrap } from '../ui/useFocusTrap';
import { showConfirm } from '../ui/components/Dialog';
import { AiQuestion, AiTimingRow, clearAiTiming, exportAiTiming, lookAheadStats, timingStats, useAiTiming } from './aiTiming';

/** Beta-only readout of the computer's decision times (aiTiming.ts), with copy and download for pasting the numbers back. */
export function AiTimingPanel({ onClose }: { onClose: () => void }) {
  const session = useAiTiming();
  const [copied, setCopied] = useState<'copied' | 'failed' | 'downloaded' | null>(null);
  // Shown when the clipboard refuses, so the numbers can still be selected and copied by hand
  const [manualText, setManualText] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);

  const groups: { side: SideCode; q: AiQuestion | 'all' }[] = (['corp', 'runner'] as const).flatMap(side => [
    { side, q: 'all' as const },
    ...(['main', 'prompt', 'rez', 'offturn'] as const).map(q => ({ side, q })),
  ]);
  const of = (side: SideCode, q: AiQuestion | 'all'): AiTimingRow[] => session.rows.filter(r => r.side === side && (q === 'all' || r.q === q));
  const shown = groups.map(g => ({ ...g, stats: timingStats(of(g.side, g.q).map(r => r.ms)), look: lookAheadStats(of(g.side, g.q)) })).filter(g => g.stats.n > 0);
  const slowest = [...session.rows].sort((a, b) => b.ms - a.ms).slice(0, 10);
  const recent = session.rows.slice(-10).reverse();

  // The async clipboard API can be missing or refused (insecure origin, browser policy), so fall back to a selected textarea + execCommand
  const copyBySelection = (text: string): boolean => {
    const host = dialogRef.current ?? document.body;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    host.appendChild(ta);
    ta.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    host.removeChild(ta);
    return ok;
  };
  const copy = async () => {
    const text = exportAiTiming();
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = copyBySelection(text);
    setCopied(ok ? 'copied' : 'failed');
    setManualText(ok ? null : text);
  };
  const download = () => {
    const text = exportAiTiming();
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-timing-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
      // Some browsers ignore a click on a detached link
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setCopied('downloaded');
    } catch {
      setCopied('failed');
      setManualText(text);
    }
  };
  const s = (ms: number) => (ms >= 10000 ? `${(ms / 1000).toFixed(0)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
  const gameName = (i: number) => {
    const g = session.games[i];
    return g ? `${g.corp} v ${g.runner}` : '';
  };
  const btn = 'px-3 py-1.5 text-xs font-bold rounded-[2px] border-b-2 active:translate-y-[1px] active:border-b-[1px]';

  return createPortal(
    <div
      onMouseDown={e => e.target === e.currentTarget && onClose()}
      onKeyDown={e => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-3"
      data-testid="ai-timing-panel"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-timing-title"
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#090d15] border border-fuchsia-500/80 rounded-[2px] p-4 sm:p-6 shadow-2xl font-mono text-slate-100"
      >
        <button
          onClick={onClose}
          className="absolute top-3 right-3 p-1.5 bg-[#0e1422] hover:bg-slate-800 rounded-[2px] text-slate-400 hover:text-white border border-slate-700"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
        <h2 id="ai-timing-title" className="font-cyber font-bold tracking-wider text-fuchsia-300 mb-1">
          AI TIMING (BETA ONLY)
        </h2>
        <p className="text-xs text-slate-400 mb-3 pr-10">
          How long the board waited for each computer decision on this device, across your games here. It only measures; the AI plays exactly
          as it would without it. Copy or download to send the numbers back.
        </p>

        <div className="flex flex-wrap gap-2 mb-4">
          <button type="button" onClick={copy} disabled={!session.rows.length} data-testid="ai-timing-copy" className={`${btn} border-fuchsia-700 bg-fuchsia-500 hover:bg-fuchsia-400 text-black disabled:opacity-40`}>
            {copied === 'copied' ? 'Copied' : 'Copy numbers'}
          </button>
          <button type="button" onClick={download} disabled={!session.rows.length} data-testid="ai-timing-download" className={`${btn} border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-40`}>
            {copied === 'downloaded' ? 'Download started' : 'Download .txt'}
          </button>
          <button
            type="button"
            onClick={async () => (await showConfirm('Clear all recorded AI timings on this device?', { title: 'Clear AI timing', confirmLabel: 'Clear' })) && clearAiTiming()}
            disabled={!session.rows.length}
            className={`${btn} ml-auto border-pink-800 bg-pink-950 hover:bg-pink-900 text-pink-200 disabled:opacity-40`}
          >
            Clear
          </button>
        </div>

        <div role="status" aria-live="polite" className="text-xs mb-2 min-h-[1rem]" data-testid="ai-timing-status">
          {copied === 'copied' && <span className="text-emerald-300">Copied to the clipboard. Paste it into the chat.</span>}
          {copied === 'downloaded' && <span className="text-emerald-300">Download started. Check your Downloads folder for ai-timing-*.txt.</span>}
          {copied === 'failed' && <span className="text-pink-300">This browser blocked the copy. The numbers are selected below: press Ctrl+C (or long-press and Copy).</span>}
        </div>
        {manualText !== null && (
          <textarea
            readOnly
            value={manualText}
            onFocus={e => e.currentTarget.select()}
            autoFocus
            data-testid="ai-timing-text"
            className="w-full h-32 mb-4 p-2 text-[11px] bg-[#05080e] border border-slate-700 rounded-[2px] text-slate-200"
          />
        )}

        {!session.rows.length ? (
          <p className="text-sm text-slate-300">No decisions yet. Play a game against the computer and open this again.</p>
        ) : (
          <>
            <div className="text-xs text-slate-400 mb-1">
              {session.rows.length} decisions in {session.games.length} game{session.games.length === 1 ? '' : 's'}
            </div>
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-xs tabular-nums">
                <thead className="text-slate-400">
                  <tr className="text-right">
                    <th className="text-left font-normal pr-2">Side / asked</th>
                    <th className="font-normal px-1">n</th>
                    <th className="font-normal px-1">mean</th>
                    <th className="font-normal px-1">median</th>
                    <th className="font-normal px-1">p90</th>
                    <th className="font-normal px-1">max</th>
                    <th className="font-normal px-1">&gt;5 s</th>
                    <th className="font-normal px-1">total</th>
                    <th className="font-normal px-1" title="Mean ms per decision spent outside the look-ahead (AI call minus look-ahead)">
                      outside
                    </th>
                    <th className="font-normal pl-1" title="Look-ahead ms per 1000 work units">
                      ms/1k work
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ side, q, stats, look }) => (
                    <tr key={`${side}-${q}`} className={`text-right ${q === 'all' ? 'text-slate-100 font-bold border-t border-slate-800' : 'text-slate-300'}`}>
                      <td className="text-left pr-2 py-0.5">{q === 'all' ? (side === 'corp' ? 'Corp' : 'Runner') : `  ${q}`}</td>
                      <td className="px-1">{stats.n}</td>
                      <td className="px-1">{s(stats.mean)}</td>
                      <td className="px-1">{s(stats.median)}</td>
                      <td className="px-1">{s(stats.p90)}</td>
                      <td className="px-1">{s(stats.max)}</td>
                      <td className="px-1">{stats.over5s}</td>
                      <td className="px-1">{s(stats.total)}</td>
                      <td className="px-1">{look.outsideMean === null ? '-' : s(look.outsideMean)}</td>
                      <td className="pl-1">{look.msPer1kWork === null ? '-' : Math.round(look.msPer1kWork)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <RowList title="Slowest" rows={slowest} fmt={s} gameName={gameName} />
            <RowList title="Latest" rows={recent} fmt={s} gameName={gameName} />
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function RowList({ title, rows, fmt, gameName }: { title: string; rows: AiTimingRow[]; fmt: (ms: number) => string; gameName: (i: number) => string }) {
  return (
    <div className="mb-3">
      <div className="text-[11px] font-cyber font-bold text-slate-400 tracking-wider mb-1">{title.toUpperCase()}</div>
      <ul className="text-xs space-y-0.5">
        {rows.map((r, i) => (
          <li key={i} className="flex gap-2 tabular-nums">
            <span className="w-14 shrink-0 text-right text-fuchsia-200">{fmt(r.ms)}</span>
            <span className="w-28 shrink-0 whitespace-nowrap text-slate-300">
              {r.side} {r.q}
            </span>
            <span className="w-32 shrink-0 whitespace-nowrap text-slate-400">
              turn {r.turn}, {r.clicks} clk
            </span>
            {r.work !== undefined && (
              <span className="shrink-0 whitespace-nowrap text-slate-400">
                {r.work} work, {r.lines} lines, {r.samples} samples{r.capped ? ', capped' : ''}
              </span>
            )}
            <span className="truncate text-slate-500">{gameName(r.game)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
