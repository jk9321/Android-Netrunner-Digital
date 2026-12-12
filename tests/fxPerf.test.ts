import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * RULE-FX-PERF: CSS animations move only opacity and transform, which the browser composites without repainting.
 * A glow is a static box-shadow on a pseudo-element or overlay whose opacity animates.
 *
 * The keyframes below animate something else. Each is short and one-shot (or an SVG stroke the wire needs) and is
 * kept on purpose; this list may only shrink.
 */
const ALLOWED: Record<string, { props: string[]; why: string }> = {
  'tumbler-up': { props: ['filter'], why: '110 ms digit tick on one counter' },
  'tumbler-down': { props: ['filter'], why: '110 ms digit tick on one counter' },
  'corp-log-enter': { props: ['background-color'], why: 'one log row as it enters' },
  'fx-conduit-wire': { props: ['stroke-dasharray', 'stroke-dashoffset'], why: 'SVG run wire draws in' },
  'fx-conduit-retract': { props: ['stroke-dasharray', 'stroke-dashoffset'], why: 'SVG run wire draws out' },
  'fx-conduit-sever': { props: ['stroke', 'stroke-width'], why: 'SVG run wire snaps on ETR' },
  'fx-conduit-beam': { props: ['stroke-dasharray', 'stroke-dashoffset'], why: 'SVG beam along the run wire' },
  'fx-damage-backfeed': { props: ['stroke-dasharray', 'stroke-dashoffset'], why: 'SVG damage wire' },
  'fx-tag-laser': { props: ['stroke-dasharray', 'stroke-dashoffset'], why: 'SVG tag beam' },
  'fx-sub-broken-flash': { props: ['background-color'], why: 'one subroutine row, one-shot' },
  'fx-sub-gained': { props: ['border-color', 'background-color'], why: 'one subroutine row, one-shot' },
  'fx-remote-collapse-slot': { props: ['width', 'margin-left', 'border-color', 'border-width'], why: 'the emptied remote slot closes up (layout on purpose)' },
  'fx-remote-open': { props: ['clip-path'], why: 'a new remote unfolds, 360 ms once' },
  'fx-gameover-aperture': { props: ['clip-path'], why: 'Game Over panel opens, once a game' },
  'fx-gameover-banner-text': { props: ['letter-spacing'], why: 'Game Over banner text, once a game' },
  'fx-charge-badge-impact': { props: ['box-shadow', 'filter'], why: 'power-counter badge, 420 ms once' },
};

const COMPOSITED = new Set(['opacity', 'transform']);

/** Each @keyframes in the stylesheet with the properties it animates other than opacity and transform. */
function uncomposited(css: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const head = /@keyframes\s+([\w-]+)\s*\{/g;
  for (let m = head.exec(css); m; m = head.exec(css)) {
    let i = head.lastIndex;
    for (let depth = 1; depth > 0; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
    const body = css.slice(head.lastIndex, i - 1).replace(/\/\*[\s\S]*?\*\//g, '');
    const props = [...new Set([...body.matchAll(/([a-z-]+)\s*:/g)].map(p => p[1]))].filter(p => !COMPOSITED.has(p));
    if (props.length > 0) out[m[1]] = props.sort();
  }
  return out;
}

describe('animation speed rule (RULE-FX-PERF)', () => {
  const found = uncomposited(readFileSync('src/index.css', 'utf8'));

  it('animates only opacity and transform outside the listed keyframes', () => {
    const extra = Object.entries(found)
      .filter(([name, props]) => !ALLOWED[name] || props.some(p => !ALLOWED[name].props.includes(p)))
      .map(([name, props]) => `${name}: ${props.join(', ')}`);
    expect(extra, 'animate opacity/transform only; put a glow as a static box-shadow on an overlay and fade its opacity').toEqual([]);
  });

  it('lists only keyframes that still animate those properties (the list only shrinks)', () => {
    const stale = Object.keys(ALLOWED).filter(name => !found[name]);
    expect(stale, 'take these off ALLOWED').toEqual([]);
  });

  it('catches a keyframe that animates box-shadow', () => {
    expect(uncomposited('@keyframes x { 0% { opacity: 0; box-shadow: 0 0 4px red; } 100% { transform: scale(1); } }')).toEqual({ x: ['box-shadow'] });
  });
});
