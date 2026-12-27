import { defineConfig } from '@playwright/test';

/**
 * Optional accounts on a real Workers runtime: the built site and its Worker
 * under `wrangler dev` with a local D1 database, driven by
 * e2e/accounts.workerd.ts as two devices. `npm run test:e2e:accounts`. Not in
 * CI, for the reason in online.config.ts. ACCOUNTS_LOCAL prints codes to the
 * log instead of emailing them; the Worker ignores it off localhost. An empty
 * TURNSTILE_SITE_KEY leaves out the bot check.
 */
const wrangler = process.env.WRANGLER ?? 'npx --yes wrangler@4.155.0';
export const LOG = '/tmp/netrunner-accounts-dev.log';

export default defineConfig({
  testDir: '.',
  testMatch: 'accounts.workerd.ts',
  timeout: 90_000,
  workers: 1,
  use: { baseURL: 'http://localhost:8788', viewport: { width: 1280, height: 850 }, actionTimeout: 10_000 },
  webServer: {
    command: `npm run build && rm -rf .wrangler/accounts-test && ${wrangler} dev -c wrangler.jsonc -c wrangler.games.staging.jsonc --port 8788 --persist-to .wrangler/accounts-test --var ACCOUNTS_LOCAL:1 --var ACCOUNT_KEY:local-test-key --var TURNSTILE_SITE_KEY: --var GOOGLE_CLIENT_ID:test --var GOOGLE_CLIENT_SECRET:test --var DISCORD_CLIENT_ID:test --var DISCORD_CLIENT_SECRET:test > ${LOG} 2>&1`,
    cwd: '..',
    url: 'http://localhost:8788/',
    timeout: 240_000,
    reuseExistingServer: false,
  },
});
