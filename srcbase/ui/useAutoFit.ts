import { RefObject, useEffect } from 'react';
import { AUTO_FIT_EVENT, isAutoFitOn } from './cardSize';
import { animationsEnabled } from './animations';

/** Auto fit never shrinks cards below this share of their normal width, or below MIN_PX. */
const AUTO_FIT_FLOOR = 0.5;
const MIN_PX = 44;
/** Ignore sub-1.5px rounding jitter so minor layout noise does not trigger visible glides. */
const GLIDE_EPSILON_PX = 1.5;

/** The smallest card width auto fit may pick for a given normal width. */
export function autoFitFloor(basePx: number): number {
  return Math.min(basePx, Math.max(basePx * AUTO_FIT_FLOOR, MIN_PX));
}

// --card-h is resolved on :root from the page's --card-w, so it has to be overridden along with it
function setSize(el: HTMLElement, widthPx: number): void {
  el.style.setProperty('--card-w', `${widthPx}px`);
  el.style.setProperty('--card-h', `${widthPx * 1.4}px`);
}
function clearSize(el: HTMLElement): void {
  el.style.removeProperty('--card-w');
  el.style.removeProperty('--card-h');
}

// Coordinate sibling AutoFit areas (e.g. RunnerBoard gliding height while CorpBoard shares the same flex column)
// so a sibling's mid-glide height doesn't cause the other board to shrink transiently and then snap back.
const activeGlides = new Set<HTMLElement>();
const glideSettleListeners = new Set<() => void>();

function hasSiblingGlide(el: HTMLElement): boolean {
  for (const other of activeGlides) {
    if (other !== el) return true;
  }
  return false;
}

function finishGlideFor(el: HTMLElement): void {
  if (!activeGlides.delete(el)) return;
  if (activeGlides.size === 0) {
    for (const cb of [...glideSettleListeners]) cb();
  }
}

/**
 * Shrinks --card-w inside one scrolling board area until its contents fit
 * without scrolling (or the floor is reached, when scrolling returns).
 * Text stays the same size; only card art shrinks. The area's own override is
 * removed first on every pass so it can grow back when the board empties.
 */
export function useAutoFit(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    let settleTimer = 0;
    let running = false;
    // A real change (a card added, the size or Auto fit toggled, window resized) that arrives while our own
    // changes settle must not be lost: it re-fits once they have settled
    let pending = false;
    let waitingOnSibling = false;
    let finishSettle: (() => void) | null = null;

    const fit = () => {
      frame = 0;
      waitingOnSibling = false;
      running = true;
      // Freeze transitions on the area AND all descendants (via [data-auto-fit-measuring] in index.css)
      // so child min-width/height transitions cannot lag behind the binary search and cause overshoot.
      const previous = parseFloat(getComputedStyle(el).getPropertyValue('--card-w'));
      el.dataset.autoFitMeasuring = '';
      el.style.transition = 'none';
      clearSize(el);

      const probe = document.createElement('div');
      probe.dataset.autoFitProbe = '';
      probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--card-w);height:0';
      el.appendChild(probe);
      const base = probe.getBoundingClientRect().width;
      probe.style.width = 'var(--card-w-normal)';
      // Below base only while Large is on
      const normal = Math.min(base, probe.getBoundingClientRect().width || base);
      el.removeChild(probe);

      if (isAutoFitOn() && base > 0) {
        const tracks = () => el.querySelectorAll<HTMLElement>('[data-auto-fit-track]');
        const overflows = () => {
          if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) return true;
          for (const track of tracks()) {
            if (track.scrollWidth > track.clientWidth + 1) return true;
          }
          return false;
        };
        setSize(el, base);
        if (overflows()) {
          // Large searches above Normal only once Normal fits. Otherwise it runs the very search Normal
          // would, so in the same space Large never ends up smaller than Normal.
          let lo = autoFitFloor(normal);
          let hi = normal;
          let fits = false;
          if (normal < base) {
            setSize(el, normal);
            fits = !overflows();
            if (fits) {
              lo = normal;
              hi = base;
            }
          }
          if (!fits) {
            setSize(el, lo);
            fits = !overflows();
          }
          if (fits) {
            for (let i = 0; i < 7 && hi - lo > 1; i++) {
              const mid = (lo + hi) / 2;
              setSize(el, mid);
              if (overflows()) hi = mid;
              else lo = mid;
            }
            setSize(el, Math.floor(lo * 2) / 2);
          } else {
            // If even the floor does not fit, stay at the chosen size's floor and let it scroll
            setSize(el, autoFitFloor(base));
          }
        }
      }

      const inlineFinal = parseFloat(el.style.getPropertyValue('--card-w'));
      const target = Number.isFinite(inlineFinal) ? inlineFinal : base;
      const gliding =
        animationsEnabled() &&
        Number.isFinite(previous) &&
        Number.isFinite(target) &&
        target > 0 &&
        Math.abs(previous - target) > GLIDE_EPSILON_PX;

      if (gliding) {
        setSize(el, previous);
        void el.offsetWidth; // commit the starting size while all transitions are frozen
        delete el.dataset.autoFitMeasuring;
        el.style.removeProperty('transition');
        if (Number.isFinite(inlineFinal)) setSize(el, inlineFinal);
        else clearSize(el);
      } else {
        void el.offsetWidth;
        delete el.dataset.autoFitMeasuring;
        el.style.removeProperty('transition');
      }

      // Let observers triggered by our own changes (including the CSS transition) settle before listening again
      const done = () => {
        if (!finishSettle) return;
        finishSettle = null;
        if (settleTimer) {
          window.clearTimeout(settleTimer);
          settleTimer = 0;
        }
        el.removeEventListener('transitionend', onTransitionEnd);
        running = false;
        finishGlideFor(el);
        if (pending) request();
      };
      const onTransitionEnd = (e: TransitionEvent) => {
        if (e.target === el && e.propertyName === '--card-w') done();
      };
      finishSettle = done;
      if (gliding && parseFloat(getComputedStyle(el).transitionDuration) > 0) {
        activeGlides.add(el);
        el.addEventListener('transitionend', onTransitionEnd);
        settleTimer = window.setTimeout(done, 280);
      } else {
        requestAnimationFrame(done);
      }
    };

    // Size changes while we settle are our own doing, so they are dropped
    const schedule = () => {
      if (running || frame) return;
      frame = requestAnimationFrame(fit);
    };
    const scheduleResize = () => {
      if (running) return;
      if (hasSiblingGlide(el)) {
        waitingOnSibling = true;
        return;
      }
      schedule();
    };
    const request = () => {
      if (running) pending = true;
      else {
        pending = false;
        schedule();
      }
    };
    const onSiblingGlideSettled = () => {
      if (!waitingOnSibling) return;
      waitingOnSibling = false;
      request();
    };
    glideSettleListeners.add(onSiblingGlideSettled);

    // Only nodes in the normal flow can change the board's size. Effect badges, glows, toasts, and
    // mutations inside absolutely-positioned overlays or fixed-size pile boxes cannot change layout,
    // so they must not start a refit (each one costs up to ten full-board layouts and can start a glide).
    const outOfFlow = new WeakSet<Node>();
    const isInsideIgnoredSubtree = (node: Node | null): boolean => {
      let cur: Element | null = node instanceof Element ? node : node?.parentElement ?? null;
      while (cur && cur !== el) {
        if (outOfFlow.has(cur) || cur.hasAttribute('data-auto-fit-ignore')) return true;
        const position = getComputedStyle(cur).position;
        if (position === 'absolute' || position === 'fixed') {
          outOfFlow.add(cur);
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };
    const changesLayout = (n: Node, added: boolean): boolean => {
      if (n instanceof HTMLElement && n.dataset.autoFitProbe !== undefined) return false;
      if (n instanceof Element) {
        if (n.hasAttribute('data-auto-fit-ignore')) return false;
        if (!added) return !outOfFlow.has(n);
        const position = getComputedStyle(n).position;
        if (position === 'absolute' || position === 'fixed') {
          outOfFlow.add(n);
          return false;
        }
        return true;
      }
      return n.nodeType === Node.TEXT_NODE;
    };

    const resize = new ResizeObserver(scheduleResize);
    resize.observe(el);
    if (el.parentElement) resize.observe(el.parentElement);
    // The measuring probe's own insert and removal are not changes to the board
    const mutation = new MutationObserver(records => {
      if (
        records.some(
          r =>
            !isInsideIgnoredSubtree(r.target) &&
            ([...r.addedNodes].some(n => changesLayout(n, true)) || [...r.removedNodes].some(n => changesLayout(n, false))),
        )
      ) {
        request();
      }
    });
    mutation.observe(el, { childList: true, subtree: true });
    const settings = new MutationObserver(request);
    settings.observe(document.documentElement, { attributes: true, attributeFilter: ['data-card-size'] });
    window.addEventListener(AUTO_FIT_EVENT, request);
    window.addEventListener('resize', request);
    schedule();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (settleTimer) window.clearTimeout(settleTimer);
      if (finishSettle) finishSettle = null;
      glideSettleListeners.delete(onSiblingGlideSettled);
      finishGlideFor(el);
      resize.disconnect();
      mutation.disconnect();
      settings.disconnect();
      window.removeEventListener(AUTO_FIT_EVENT, request);
      window.removeEventListener('resize', request);
      delete el.dataset.autoFitMeasuring;
      clearSize(el);
      el.style.removeProperty('transition');
    };
  }, [ref]);
}
