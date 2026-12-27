import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Cloud, CloudOff, Loader2, LogOut, Mail, RefreshCw, Trash2, X } from 'lucide-react';
import { accountView, addDecksToThisAccount, clearReturn, deleteAccount, removeSignInWay, requestCode, signOut, signOutOthers, subscribeAccount, syncNow, verifyCode } from '../../account/client';
import type { AccountView } from '../../account/client';
import { AccountError, MAX_DECKS, SignInReturn, SignInWay } from '../../account/protocol';
import { readStorage, writeStorage } from '../storage';
import { useFocusTrap } from '../useFocusTrap';
import { showAlert, showConfirm } from './Dialog';
import { ProviderButtons } from './ProviderButtons';
import { TurnstileCheck } from './TurnstileCheck';

const ERROR_TEXT: Partial<Record<AccountError | 'offline', string>> = {
  email: "That doesn't look like an email address.",
  wait: 'We just sent this address a code. Check your inbox, or try again in a minute.',
  limit: 'Too many codes were asked for today. Please try again tomorrow.',
  busy: "We've sent all the sign-in emails we can for today. Please try again tomorrow. Your decks are still saved in this browser.",
  robot: 'The check that you are human did not go through. Please try again.',
  send: 'The email could not be sent. Please check the address and try again.',
  code: "That code isn't right. Check the newest email and try again.",
  expired: 'That code no longer works. Ask for a new one.',
  recent: 'Remove the newest one first, or wait until it is a week old. That stops someone who borrows your browser from locking you out.',
  offline: "The server can't be reached. Check your connection and try again.",
};
const errorText = (error: AccountError | 'offline') => ERROR_TEXT[error] ?? 'Something went wrong. Please try again later.';

const primary =
  'px-4 py-2 text-xs font-bold rounded-[2px] border-b-2 border-cyan-700 bg-gradient-to-b from-cyan-400 to-cyan-500 hover:from-cyan-300 hover:to-cyan-400 text-black disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 active:translate-y-[1px]';
const secondary =
  'px-4 py-2 text-xs font-bold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 active:translate-y-[1px]';
const field = 'w-full bg-[#080d15] border border-slate-700 rounded-[2px] px-3 py-2 text-base focus:outline-none focus:border-cyan-400';

/** Set once this browser has shown the hint about signing in. */
const HINT_KEY = 'netrunner.signInHintSeen';

/** "Sign in", or how the deck backup is doing. Shows nothing on a site without accounts. */
export function AccountButton({ className = '' }: { className?: string }) {
  const view = useSyncExternalStore(subscribeAccount, accountView, accountView);
  const [open, setOpen] = useState(false);
  // On one visit only, until the player closes it or opens the window
  const [hint, setHint] = useState(() => readStorage(HINT_KEY) === null);
  const { phase } = view;
  useEffect(() => {
    if (phase !== 'off') writeStorage(HINT_KEY, '1');
  }, [phase]);
  // Back from Google or Discord: a plain sign-in needs no window, unless there is something to say or ask
  const showReturn = view.back !== null && view.phase !== 'off' && (view.back !== 'in' || view.otherAccount || view.phase === 'out');
  if (view.phase === 'off') return null;
  const signedIn = view.phase === 'in';
  const trouble = signedIn && (view.sync === 'failed' || view.otherAccount || view.full > 0);
  const label = !signedIn ? 'Sign in' : trouble ? 'Decks not synced' : view.sync === 'syncing' ? 'Syncing' : 'Decks synced';
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => {
          clearReturn();
          setHint(false);
          setOpen(true);
        }}
        data-testid="account-button"
        title={signedIn ? label : 'Sign in to save your decks across devices'}
        className={`${className} inline-flex items-center gap-1.5`}
      >
        {trouble ? <CloudOff className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" /> : <Cloud className={`w-3.5 h-3.5 ${signedIn ? 'text-emerald-400' : ''}`} aria-hidden="true" />}
        <span className={signedIn ? 'max-sm:sr-only' : ''}>{label}</span>
      </button>
      {hint && !signedIn && !open && !showReturn && (
        <>
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[2px] border border-cyan-400 shadow-[0_0_14px_rgba(34,211,238,0.7)] animate-pulse" />
          <span role="status" data-testid="sign-in-hint" className="absolute z-40 top-full right-0 mt-2 w-64 flex items-start gap-2 rounded-[2px] border border-cyan-400/70 bg-[#090d15] px-3 py-2 text-xs leading-relaxed text-slate-100 shadow-2xl">
            <span>New: sign in to keep your decks on every device. It's optional.</span>
            <button type="button" onClick={() => setHint(false)} aria-label="Close" className="-m-1 p-1 shrink-0 text-slate-400 hover:text-white">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </span>
        </>
      )}
      {(open || showReturn) &&
        createPortal(
          <AccountDialog
            view={view}
            onClose={() => {
              clearReturn();
              setOpen(false);
            }}
          />,
          document.body,
        )}
    </span>
  );
}

function AccountDialog({ view, onClose }: { view: AccountView; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const signedIn = view.phase === 'in';
  // The field that had focus goes when the player is signed in; without focus inside, Escape and Tab would act on the page behind
  useEffect(() => {
    if (signedIn) dialogRef.current?.focus();
  }, [signedIn]);
  return (
    <div
      className="fixed inset-0 z-[9000] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') onClose();
      }}
      data-testid="account-dialog"
    >
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="account-title" className="w-full max-w-md max-h-full overflow-y-auto outline-none bg-[#090d15] border border-cyan-400/70 rounded-[2px] shadow-2xl font-mono text-slate-100">
        <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-800 bg-slate-900/80 text-cyan-300">
          <Cloud className="w-4 h-4 shrink-0" aria-hidden="true" />
          <h2 id="account-title" className="font-cyber font-bold text-xs tracking-[0.2em]">
            {signedIn ? 'YOUR ACCOUNT' : 'Sign In'}
          </h2>
          <button type="button" onClick={onClose} className="ml-auto p-1 text-slate-400 hover:text-white" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-4">{signedIn ? <Account view={view} onClose={onClose} /> : <SignIn view={view} onClose={onClose} />}</div>
      </div>
    </div>
  );
}

const Problem = ({ children }: { children: React.ReactNode }) => (
  <p className="text-xs text-pink-300 leading-relaxed" role="alert" data-testid="account-error">
    {children}
  </p>
);

const SECOND = 'Nothing changed: this account already has another sign-in of that kind. Remove that one first.';
/** What to say after a trip to Google or Discord that didn't sign in. */
const returnProblem = (back: SignInReturn | null) => 
  back === 'cancelled' ? 'Nothing changed: you cancelled before it finished.' : back === 'second' ? SECOND : back === 'failed' || back === 'in' ? "That didn't work. Please try again." : null;

/** `add`: proves another address for the account signed in, instead of signing in. */
function SignIn({ view: { turnstileKey, providers, back }, onClose, add = false }: { view: AccountView; onClose: () => void; add?: boolean }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [robot, setRobot] = useState<string | null>(null);
  // A bot check answer works once: a new key asks for a new one
  const [check, setCheck] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(add ? null : returnProblem(back));
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), [step]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await requestCode(email, robot);
    setBusy(false);
    setRobot(null);
    setCheck(n => n + 1);
    if (res.ok) {
      setCode('');
      setStep('code');
    } else setError(errorText(res.error));
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await verifyCode(code, add);
    if (res.ok) {
      // Stays open only to ask about decks last synced with a different account
      if (add || !accountView().otherAccount) onClose();
      return;
    }
    setBusy(false);
    setError(errorText(res.error));
  };

  if (step === 'code') {
    return (
      <form onSubmit={verify} className="space-y-3">
        <label htmlFor="account-code" className="block text-sm leading-relaxed">
          We sent a 6-digit code to <strong className="break-all">{email.trim()}</strong>. It works for 10 minutes. If you don't see it, check your spam folder.
        </label>
        <input
          id="account-code"
          ref={inputRef}
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          data-testid="account-code"
          className={`${field} tracking-[0.4em] font-bold`}
        />
        {error && <Problem>{error}</Problem>}
        <div className="flex justify-between gap-2">
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => {
              setError(null);
              setStep('email');
            }}
          >
            Back
          </button>
          <button type="submit" className={primary} disabled={busy || code.length < 6} data-testid="account-verify">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Check className="w-3.5 h-3.5" aria-hidden="true" />} {add ? 'Add' : 'Sign in'}
          </button>
        </div>
      </form>
    );
  }
  return (
    <form onSubmit={send} className="space-y-3">
      {!add && <p className="text-sm leading-relaxed">Sign in to save your decks across devices</p>}
      {!add && providers.length > 0 && (
        <>
          <ProviderButtons providers={providers} onError={e => setError(errorText(e))} />
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-800" />
            or use your email
            <span className="h-px flex-1 bg-slate-800" />
          </div>
        </>
      )}
      <label htmlFor="account-email" className="block text-xs text-slate-300">
        Your email address
      </label>
      <input id="account-email" ref={inputRef} type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required data-testid="account-email" className={field} />
      {turnstileKey && <TurnstileCheck key={check} siteKey={turnstileKey} onAnswer={setRobot} />}
      {error && <Problem>{error}</Problem>}
      <div className="flex justify-end">
        <button type="submit" className={primary} disabled={busy || !email.trim() || (!!turnstileKey && !robot)} data-testid="account-send">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Mail className="w-3.5 h-3.5" aria-hidden="true" />} Email me a code
        </button>
      </div>
      <p className="text-[11px] text-slate-400 leading-relaxed">
        We use your address to send the code and don't keep it in readable form.{' '}
        <a href="/privacy" target="_blank" rel="noreferrer" className="underline hover:text-white">
          What we store
        </a>
      </p>
    </form>
  );
}

const METHOD_NAMES = { email: 'Email', google: 'Google', discord: 'Discord' };

function Account({ view, onClose }: { view: AccountView; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeDecks, setRemoveDecks] = useState(false);
  const [addingEmail, setAddingEmail] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const has = (method: SignInWay['method']) => view.ways.some(w => w.method === method);
  /** Does `work` with the buttons off. Says whether it worked, and `failed` when not. */
  const run = async (work: () => Promise<boolean>, failed: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setDone(null);
    const ok = await work();
    setBusy(false);
    if (!ok) setError(failed);
    return ok;
  };
  const leave = async () => {
    let kept = false;
    const ok = await run(async () => {
      const result = await signOut(removeDecks);
      kept = result === 'kept';
      return result !== 'failed';
    }, "You couldn't be signed out. Check your connection and try again.");
    if (!ok) return;
    onClose();
    if (kept) await showAlert("You're signed out. Some decks are still on this device, because we couldn't be sure your account has them. If this isn't your computer, delete them from the deck list. That won't touch your account.", { title: 'Decks kept' });
  };
  const remove = async (way: SignInWay) => {
    const sure = await showConfirm(`You won't be able to sign in this way any more. Devices already signed in stay signed in, so if one of them isn't yours, also use "Sign out everywhere else".`, {
      title: `Remove ${METHOD_NAMES[way.method]}`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!sure) return;
    setBusy(true);
    setDone(null);
    const problem = await removeSignInWay(way.id);
    setBusy(false);
    setError(problem && errorText(problem));
  };
  const leaveOthers = async () => {
    if (await run(signOutOthers, 'Your other devices could not be signed out. Please try again.')) setDone('Signed out everywhere but here.');
  };
  const erase = async () => {
    const sure = await showConfirm('This erases your account and the decks saved in it. Decks on this device stay here. It cannot be undone.', {
      title: 'Delete account',
      confirmLabel: 'Delete account',
      danger: true,
    });
    if (sure && (await run(deleteAccount, 'Your account could not be deleted. Please try again.'))) onClose();
  };

  const missing = view.providers.filter(p => !has(p));
  const said = view.back === 'joined' ? 'Your two accounts are now one, with the decks of both.' : view.back === 'added' ? 'Added. You can sign in with it from now on.' : null;
  const problem = view.back === 'in' ? null : returnProblem(view.back);

  if (addingEmail) return <SignIn view={view} add onClose={() => setAddingEmail(false)} />;
  return (
    <>
      {said && (
        <p className="text-sm text-emerald-300" role="status" data-testid="account-said">
          {said}
        </p>
      )}
      {problem && <Problem>{problem}</Problem>}
      {view.otherAccount ? (
        <div className="space-y-2 border border-amber-500/50 rounded-[2px] p-3">
          <p className="text-xs leading-relaxed text-amber-200" data-testid="account-other">
            The decks on this device were last synced with a different account. Add them to this one, or sign out to leave everything as it is.
          </p>
          <button type="button" className={primary} onClick={() => void addDecksToThisAccount()} data-testid="account-add-decks">
            Add them to this account
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-300" data-testid="account-sync" aria-live="polite">
            {view.sync === 'syncing'
              ? 'Syncing your decks…'
              : view.sync === 'failed'
                ? "Your decks couldn't be synced just now. They're safe on this device."
                : `Decks synced${view.syncedAt ? ` at ${new Date(view.syncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.`}
          </p>
          <button type="button" className={secondary} disabled={view.sync === 'syncing'} onClick={() => void syncNow()}>
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Sync
          </button>
        </div>
      )}
      {view.full > 0 && (
        <p className="text-xs text-amber-300 leading-relaxed">
          <AlertTriangle className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />
          Your account is full ({MAX_DECKS} decks). {view.full} {view.full === 1 ? 'deck is' : 'decks are'} saved only on this device. Delete some decks to make room.
        </p>
      )}
      {view.unsyncable > 0 && (
        <p className="text-xs text-amber-300 leading-relaxed">
          {view.unsyncable} saved {view.unsyncable === 1 ? "deck can't" : "decks can't"} be synced and {view.unsyncable === 1 ? 'stays' : 'stay'} only on this device.
        </p>
      )}
      {error && <Problem>{error}</Problem>}
      <div className="border-t border-slate-800 pt-4 space-y-2">
        <h3 className="text-xs text-slate-300">Ways to sign in to this account</h3>
        <ul className="space-y-1" data-testid="account-ways">
          {view.ways.map(way => (
            <li key={way.id} className="flex items-center justify-between gap-3 text-sm">
              <span>
                {METHOD_NAMES[way.method]} <span className="text-xs text-slate-400">added {new Date(way.added).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</span>
              </span>
              {view.ways.length > 1 && (
                <button type="button" disabled={busy} onClick={() => void remove(way)} aria-label={`Remove ${METHOD_NAMES[way.method]}`} className="px-2 py-1 text-xs text-slate-400 hover:text-pink-300 disabled:opacity-40">
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        <button type="button" disabled={busy} onClick={() => void leaveOthers()} data-testid="account-sign-out-others" className="text-xs text-slate-300 underline hover:text-white disabled:opacity-40">
          Sign out everywhere else
        </button>
        {done && (
          <p className="text-xs text-emerald-300" role="status">
            {done}
          </p>
        )}
      </div>
      {(missing.length > 0 || !has('email')) && (
        <div className="border-t border-slate-800 pt-4 space-y-2">
          <p className="text-xs text-slate-300 leading-relaxed">Add another way to sign in, in case you lose this one. If it already has an account here, the two become one and you keep the decks of both.</p>
          <ProviderButtons providers={missing} add onError={e => setError(errorText(e))} />
          {!has('email') && (
            <button type="button" className={`${secondary} w-full`} onClick={() => setAddingEmail(true)} data-testid="account-add-email">
              <Mail className="w-3.5 h-3.5" aria-hidden="true" /> Add an email address
            </button>
          )}
        </div>
      )}
      <div className="border-t border-slate-800 pt-4 space-y-3">
        <label className="flex items-start gap-2 text-xs text-slate-300">
          <input type="checkbox" checked={removeDecks} onChange={e => setRemoveDecks(e.target.checked)} className="mt-0.5 accent-cyan-400" data-testid="account-remove-decks" />
          Also remove my synced decks from this device (for a shared computer)
        </label>
        <div className="flex flex-wrap justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void erase()}
            data-testid="account-delete"
            className="px-2 py-2 text-xs text-slate-400 hover:text-pink-300 disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Delete account
          </button>
          <button type="button" className={secondary} disabled={busy} onClick={() => void leave()} data-testid="account-sign-out">
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> Sign out
          </button>
        </div>
        <a href="/privacy" target="_blank" rel="noreferrer" className="inline-block text-[11px] text-slate-400 underline hover:text-white">
          What we store
        </a>
      </div>
    </>
  );
}
