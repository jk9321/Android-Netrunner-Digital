import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DeckList } from '../../data/decks';
import { ImportResult, fetchNetrunnerDbDeck, importDeckText, parseNetrunnerDbUrl, resolveImport } from '../../data/deckImport';
import { groupMissingBySet } from '../../data/deckPlayability';
import { CARD_SETS } from '../../data/cards';
import { useFocusTrap } from '../useFocusTrap';
import { AlertTriangle, CheckCircle2, Download, FileUp, Pencil, Save, X } from 'lucide-react';

interface ImportDeckModalProps {
  onSave: (deck: DeckList) => void;
  onEdit: (deck: DeckList) => void;
  onClose: () => void;
}

/** Paste a NetrunnerDB export or link, or load a .txt/.o8d file, and save it as a custom deck. */
export const ImportDeckModal: React.FC<ImportDeckModalProps> = ({ onSave, onEdit, onClose }) => {
  const [text, setText] = useState('');
  const [fetched, setFetched] = useState<{ url: string; result: ImportResult } | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const lastAutoFetched = useRef<string | null>(null);

  useFocusTrap(dialogRef, true);

  const link = parseNetrunnerDbUrl(text) && text.trim().split(/\s+/).length === 1 ? text.trim() : null;
  const result = useMemo<ImportResult | null>(() => {
    if (link) return fetched?.url === link ? fetched.result : null;
    return text.trim() ? importDeckText(text) : null;
  }, [text, link, fetched]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changeText = (value: string) => {
    setText(value);
    setName(null);
    setFetchError(null);
  };

  const fetchLink = async (target = link) => {
    if (!target) return;
    setFetching(true);
    setFetchError(null);
    try {
      setFetched({ url: target, result: resolveImport(await fetchNetrunnerDbDeck(target)) });
    } catch (e) {
      setFetchError((e as Error).message || 'Could not reach NetrunnerDB.');
    } finally {
      setFetching(false);
    }
  };

  // Auto-fetch once whenever a new NetrunnerDB decklist URL is pasted/entered
  useEffect(() => {
    if (!link) {
      lastAutoFetched.current = null;
      return;
    }
    if (lastAutoFetched.current === link || fetched?.url === link) return;
    lastAutoFetched.current = link;
    void fetchLink(link);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    changeText(await file.text());
  };

  const deck = result?.deck ? { ...result.deck, name: (name ?? result.deck.name).trim() || result.deck.name } : null;
  const cardCount = deck ? Object.values(deck.cards).reduce((a, b) => a + b, 0) : 0;
  const missingCopies = result?.missing.reduce((n, m) => n + m.count, 0) ?? 0;

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      data-testid="import-modal"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-deck-title"
        onClick={e => e.stopPropagation()}
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#090d15] border border-indigo-500/80 rounded-[2px] p-6 shadow-2xl font-mono text-slate-100"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 bg-[#0e1422] hover:bg-slate-800 rounded-[2px] text-slate-400 hover:text-white border border-slate-700 border-b-2 border-b-slate-600 active:translate-y-[1px] active:border-b-[1px]"
          title="Close (Esc)"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
        <h2 id="import-deck-title" className="font-cyber font-bold tracking-wider text-indigo-300 mb-1">IMPORT A DECK</h2>
        <p className="text-xs text-slate-400 mb-3 pr-10">
          Paste a NetrunnerDB export (Download → Text file, or a Markdown or BBCode copy), a jinteki.net list, or a NetrunnerDB
          decklist link. You can also load a .txt or OCTGN .o8d file. Cards are matched by title against{' '}
          {CARD_SETS.map(c => c.name).join(', ')}; once pasted, a check below will show whether the deck is fully playable.
        </p>
        <textarea
          value={text}
          onChange={e => changeText(e.target.value)}
          placeholder={'My deck\n\nThe Catalyst: Convention Breaker (System Gateway)\n\nEvent (3)\n3x Sure Gamble (System Gateway)\n…'}
          rows={9}
          autoFocus
          data-testid="import-text"
          className="w-full bg-[#080d15] border border-slate-700 rounded-[2px] p-2 text-xs focus:outline-none focus:border-indigo-400"
        />
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <input
            ref={fileInput}
            type="file"
            accept=".txt,.o8d,.md,.xml,text/plain"
            className="hidden"
            data-testid="import-file"
            onChange={e => {
              void loadFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileInput.current?.click()}
            className="px-2.5 py-1 rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 bg-slate-900 hover:bg-slate-800 text-xs flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px]"
          >
            <FileUp className="w-3.5 h-3.5" /> Load a file
          </button>
          {link && (
            <button
              onClick={() => void fetchLink()}
              disabled={fetching}
              data-testid="import-fetch"
              className="disabled:opacity-50 px-2.5 py-1 rounded-[2px] border border-indigo-500 border-b-2 border-b-indigo-700 bg-indigo-950 hover:bg-indigo-900 text-xs flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px]"
            >
              <Download className="w-3.5 h-3.5" /> {fetching ? 'Fetching…' : 'Fetch from NetrunnerDB'}
            </button>
          )}
        </div>
        {fetchError && <p className="mt-2 text-xs text-red-400">{fetchError}</p>}

        {result && (
          <div className="mt-4 border-t border-slate-800 pt-4 text-xs" data-testid="import-preview">
            {deck ? (
              <>
                <label className="block text-[12px] uppercase tracking-wider text-slate-500 font-bold mb-1">Deck name</label>
                <input
                  value={name ?? deck.name}
                  onChange={e => setName(e.target.value)}
                  maxLength={200}
                  data-testid="import-name"
                  className="w-full bg-[#080d15] border border-slate-700 rounded-[2px] px-2 py-1 mb-2 focus:outline-none focus:border-indigo-400"
                />
                <div className={deck.side === 'corp' ? 'text-cyan-300' : 'text-pink-300'}>
                  {deck.side === 'corp' ? 'Corp' : 'Runner'} · {deck.identity} · {cardCount} cards
                </div>
              </>
            ) : null}
            {result.notes.map(n => (
              <p key={n} className="mt-2 text-slate-300">
                {n}
              </p>
            ))}
            {deck && result.playable && (
              <p className="mt-2 text-emerald-400 flex items-center gap-1" data-testid="import-playable">
                <CheckCircle2 className="w-3.5 h-3.5" /> Fully playable: every card is in this game
              </p>
            )}
            {result.missing.length > 0 && (
              <div className="mt-2 text-amber-400" data-testid="import-missing">
                <div className="flex items-center gap-1 font-bold">
                  <AlertTriangle className="w-3.5 h-3.5" /> Not fully playable: {result.missing.length} card
                  {result.missing.length === 1 ? '' : 's'} ({missingCopies} {missingCopies === 1 ? 'copy' : 'copies'}) not in this game, left out
                </div>
                {groupMissingBySet(result.missing).map(g => (
                  <div key={g.set} className="mt-1">
                    <div className="text-amber-300 text-[12px] uppercase tracking-wider">
                      {g.set} · {g.copies}
                    </div>
                    <ul className="ml-5 list-disc text-amber-300/90">
                      {g.cards.map(m => (
                        <li key={m.title}>
                          {m.count}x {m.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {deck &&
              (result.problems.length === 0 ? (
                <p className="mt-2 text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Legal deck
                </p>
              ) : (
                <div className="mt-2 text-amber-400" data-testid="import-problems">
                  <div className="font-bold">Not legal yet (it saves, but can't start a game until fixed):</div>
                  <ul className="ml-5 list-disc text-amber-300/90">
                    {result.problems.map(p => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 bg-slate-900 hover:bg-slate-800 text-xs active:translate-y-[1px] active:border-b-[1px]">
            Cancel
          </button>
          <button
            onClick={() => deck && onEdit(deck)}
            disabled={!deck}
            data-testid="import-edit"
            className="disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 bg-slate-900 hover:bg-slate-800 text-xs flex items-center gap-1 active:translate-y-[1px] active:border-b-[1px]"
          >
            <Pencil className="w-3.5 h-3.5" /> Open in deckbuilder
          </button>
          <button
            onClick={() => deck && onSave(deck)}
            disabled={!deck}
            data-testid="import-save"
            className="disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 rounded-[2px] bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-bold text-xs flex items-center gap-1 border-b-2 border-amber-700 active:translate-y-[1px] active:border-b-[1px]"
          >
            <Save className="w-3.5 h-3.5" /> Save deck
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
