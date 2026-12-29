import { useEffect, useRef, useState } from 'react';

interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<Turnstile> | null = null;

/** Loaded only when someone opens the sign-in form, so nobody else's browser ever contacts it. */
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => {
      const api = (window as unknown as { turnstile?: Turnstile }).turnstile;
      if (api) resolve(api);
      else reject(new Error('no turnstile'));
    };
    script.onerror = () => reject(new Error('blocked'));
    document.head.appendChild(script);
  }).catch(e => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Cloudflare's check that a person is asking for the code. Usually passes by itself; `onAnswer` gets its token, or null when it lapses. */
export function TurnstileCheck({ siteKey, onAnswer }: { siteKey: string; onAnswer: (token: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let id: string | undefined;
    let api: Turnstile | undefined;
    let gone = false;
    loadTurnstile()
      .then(t => {
        if (gone || !ref.current) return;
        api = t;
        id = t.render(ref.current, {
          sitekey: siteKey,
          theme: 'dark',
          callback: (token: string) => onAnswer(token),
          'expired-callback': () => onAnswer(null),
          'error-callback': () => {
            onAnswer(null);
            setFailed(true);
            return true;
          },
        });
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      if (id) api?.remove(id);
    };
  }, [siteKey, onAnswer]);
  return (
    <div>
      <div ref={ref} />
      {failed && <p className="text-xs text-amber-300">The check that you're human couldn't load. An ad blocker may be stopping it.</p>}
    </div>
  );
}
