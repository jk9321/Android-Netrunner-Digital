import { RefObject, useEffect } from 'react';

/**
 * Keeps a scrolling area that is taller than its box scrolled to the bottom while `enabled`: when the window is
 * short, the Corp's own board (servers growing up from their roots) shows the roots, server names and innermost
 * ice, and the outermost ice is what scrolls off the top. Scrolling up unpins it until scrolled back down.
 * Content changes (cards added, Auto fit resizing cards) and box resizes re-pin.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || typeof ResizeObserver === 'undefined') return;
    let pinned = true;
    let lastTop = el.scrollTop;
    const atBottom = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    const stick = () => {
      if (pinned && !atBottom()) el.scrollTop = el.scrollHeight;
    };
    const onScroll = () => {
      const top = el.scrollTop;
      if (atBottom()) pinned = true;
      // Only the reader scrolling up unpins: a scroll caused by the content shrinking must not
      else if (top < lastTop) pinned = false;
      lastTop = top;
    };
    const observer = new ResizeObserver(stick);
    const observeChildren = () => {
      for (const child of Array.from(el.children)) observer.observe(child);
    };
    observer.observe(el);
    observeChildren();
    // A server opened or closed adds or removes a child
    const mutations = new MutationObserver(() => {
      observeChildren();
      stick();
    });
    mutations.observe(el, { childList: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    stick();
    return () => {
      observer.disconnect();
      mutations.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [ref, enabled]);
}
