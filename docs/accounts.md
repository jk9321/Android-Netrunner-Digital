# Optional accounts and deck sync

Signing in backs up a player's saved decks and keeps them the same on every device. Nobody has to: the decks in localStorage are still the ones the game uses. Plan and Jeff's decisions (2026-12-26): https://claude.ai/artifact/DwHVzXJj8aaKg99k1AQAo7

## Where things are
- `src/account/merge.ts`: how a browser's decks and the account's become one set (pure). A deck is deleted only where someone pressed Delete; both edited keeps both.
- `src/account/client.ts`: the page's account store and the sync rounds. `syncState.ts`: what a browser remembers. `protocol.ts`: shared with the Worker.
- `worker/accounts/`: sign-in (`auth.ts`), decks (`decks.ts`), tables and clean-up (`db.ts`), routes and limits (`index.ts`).
- `src/ui/components/AccountButton.tsx`, `public/privacy.html` (keep it true when what is stored changes).
- Tests: `tests/deckSync.test.ts` (several devices against the real Worker code, plus random play), `tests/accounts.test.ts`, and `npm run test:e2e:accounts` (browsers on `wrangler dev`).

## Settings
The site shows no sign-in until all of these exist.
- `wrangler.jsonc`: D1 binding `ACCOUNTS_DB_STAGING` (beta and previews), `ACCOUNTS_DB` (live site); vars `ACCOUNT_EMAIL_FROM`, `TURNSTILE_SITE_KEY`.
- Secrets, added in the Cloudflare dashboard: `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `ACCOUNT_KEY`. Changing `ACCOUNT_KEY` locks everyone out of their account, so Jeff keeps a copy.
- Saving a secret in the dashboard puts the newest uploaded version live, even when it is a beta or branch preview (seen 2026-12-26). Run Deploy for `main` straight after.
- New tables are made on first use. A change to an existing table needs a migration step, which doesn't exist yet.
