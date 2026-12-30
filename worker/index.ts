/**
 * The Cloudflare Worker in front of the static site. Only /api/* reaches
 * this code (run_worker_first in wrangler.jsonc); every other request is
 * served straight from the built assets in dist/.
 */
import { handleBugReport } from './bugReport';
import { ForwardEnv, forwardGames, isGamesPath } from '../server/forward';
import { AccountsEnv, cleanUpAccounts, handleAccounts, isAccountsPath } from './accounts';
import { CardArtEnv, handleCardArt, isArtPath } from './cardArt';
import { handleDecksOfTheWeek, isDecksOfTheWeekPath } from './decksOfTheWeek';

interface Env extends ForwardEnv, CardArtEnv, AccountsEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/bug-report') return handleBugReport(request, env);
    // Online games: forwarded to the game Worker through a service binding (server/forward.ts)
    if (isGamesPath(pathname)) return forwardGames(request, env);
    // Card art from the R2 cache (worker/cardArt.ts)
    if (isArtPath(pathname)) return handleCardArt(request, env, ctx);
    // NetrunnerDB's decks of the week, for the import window (worker/decksOfTheWeek.ts)
    if (isDecksOfTheWeekPath(pathname)) return handleDecksOfTheWeek(request, env, ctx);
    // Optional accounts that keep saved decks (worker/accounts)
    if (isAccountsPath(pathname)) return handleAccounts(request, env);
    if (pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
  /** Once a day (wrangler.jsonc triggers). */
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void> {
    ctx.waitUntil(cleanUpAccounts(env));
  },
};
