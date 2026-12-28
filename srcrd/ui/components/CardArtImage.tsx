import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CardDefinition } from '../../core/types/card';
import { FACTION_COLOR, FACTION_LABEL } from '../cardLabels';
import { AgendaDiamondIcon, Credits } from './CreditIcon';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface CardArtImageProps {
  src: string;
  alt: string;
  def?: CardDefinition;
  className?: string;
  /** Compact mode hides rules/extra badges on small thumbnails (e.g., toasts). */
  compact?: boolean;
  loading?: 'lazy' | 'eager';
}

const loadedUrls = new Set<string>();
const preloadedUrls = new Set<string>();

function warmOneImage(url: string, onDone?: () => void): void {
  if (loadedUrls.has(url)) {
    onDone?.();
    return;
  }
  const finish = () => {
    loadedUrls.add(url);
    onDone?.();
  };
  if (preloadedUrls.has(url)) {
    // Already requested; attach a lightweight listener only when progress tracking is needed
    if (!onDone) return;
  }
  preloadedUrls.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (typeof img.decode === 'function') {
      img.decode().then(finish, finish);
    } else {
      finish();
    }
  };
  img.onerror = () => {
    onDone?.();
  };
  img.src = url;
  if (img.complete && img.naturalWidth > 0) {
    finish();
  }
}

/**
 * Warms the browser image cache and pre-decodes bitmaps for a set of card image URLs without blocking rendering.
 * Pass only URLs the current viewer is legally allowed to see.
 */
export function preloadCardImages(urls: Iterable<string>): void {
  if (typeof Image === 'undefined') return;
  for (const url of urls) {
    if (!url || preloadedUrls.has(url) || loadedUrls.has(url)) continue;
    warmOneImage(url);
  }
}

/**
 * Warms and decodes a batch of card image URLs while reporting `(done, total)` progress.
 * Returns a cancel function that stops progress callbacks on unmount without aborting cache warming.
 */
export function preloadCardImagesTracked(
  urls: Iterable<string>,
  onProgress?: (done: number, total: number) => void,
): () => void {
  const unique = [...new Set(urls)].filter(Boolean);
  const total = unique.length;
  if (total === 0 || typeof Image === 'undefined') {
    onProgress?.(total, total);
    return () => {};
  }
  let active = true;
  let done = 0;
  const bump = () => {
    done += 1;
    if (active) onProgress?.(Math.min(done, total), total);
  };
  for (const url of unique) {
    warmOneImage(url, bump);
  }
  return () => {
    active = false;
  };
}

/**
 * Card art image with a calm dark placeholder surface, crisp load fade-in (no shimmer/pulse),
 * instant paint for browser-cached art, and a styled faction-colored fallback frame if external art fails to load.
 */
export const CardArtImage: React.FC<CardArtImageProps> = ({
  src,
  alt,
  def,
  className = 'w-full h-full object-cover object-center rounded-[2px]',
  compact = false,
  loading = 'lazy',
}) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(() =>
    loadedUrls.has(src) ? 'loaded' : 'loading',
  );

  useIsoLayoutEffect(() => {
    if (loadedUrls.has(src)) {
      setStatus('loaded');
      return;
    }
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      loadedUrls.add(src);
      setStatus('loaded');
      return;
    }
    setStatus('loading');
  }, [src]);

  if (status === 'error') {
    const isCorp = def?.side_code === 'corp';
    const factionClass = def?.faction_code ? FACTION_COLOR[def.faction_code] : isCorp ? 'text-cyan-400' : 'text-pink-400';
    const factionName = def?.faction_code ? FACTION_LABEL[def.faction_code] : undefined;
    const borderClass = isCorp ? 'border-cyan-800/70' : 'border-pink-800/70';

    if (compact) {
      return (
        <div
          data-testid="card-art-fallback"
          className={`flex items-center justify-center p-1 bg-slate-900 border ${borderClass} font-mono text-center select-none ${className}`}
        >
          <span className={`text-[9px] font-bold leading-tight line-clamp-3 ${factionClass}`}>
            {def?.title ?? alt}
          </span>
        </div>
      );
    }

    return (
      <div
        data-testid="card-art-fallback"
        className={`flex flex-col justify-between p-2 bg-gradient-to-b from-slate-900 to-[#060a10] border ${borderClass} font-mono text-left select-none ${className}`}
      >
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-start justify-between gap-1">
            <span className={`text-[11px] font-bold leading-tight line-clamp-2 ${factionClass}`}>
              {def?.title ?? alt}
            </span>
            {def?.cost != null && (
              <span className="shrink-0 text-[10px] font-bold text-amber-300">
                <Credits amount={def.cost} />
              </span>
            )}
          </div>
          {def && (
            <div className="text-[9.5px] uppercase tracking-wider text-slate-400 truncate">
              {def.type_code}
              {factionName ? ` · ${factionName}` : ''}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-1 text-[10px] pt-1 border-t border-slate-800/80">
          {def?.strength != null ? (
            <span className="font-bold text-cyan-300">STR {def.strength}</span>
          ) : def?.agenda_points != null ? (
            <span className="font-bold text-amber-300 inline-flex items-center gap-0.5">
              <AgendaDiamondIcon className="w-3 h-3" />
              {def.advancement_cost ?? '?'}/{def.agenda_points}
            </span>
          ) : (
            <span className="text-slate-500 uppercase text-[9px]">{isCorp ? 'Corp' : 'Runner'}</span>
          )}
          {def?.memory_cost != null && <span className="text-slate-400">{def.memory_cost} MU</span>}
        </div>
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      onLoad={() => {
        loadedUrls.add(src);
        setStatus('loaded');
      }}
      onError={() => setStatus('error')}
      className={`${className} transition-opacity duration-150 ${status === 'loaded' ? 'opacity-100' : 'opacity-0 bg-slate-900/90'}`}
    />
  );
};
