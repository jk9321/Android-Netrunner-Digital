import { type Page, expect, test } from '@playwright/test';

/** Moves and turn of the game in progress, as autosaved. */
const savedProgress = (page: Page) =>
  page.evaluate(() => {
    const saved = JSON.parse(window.localStorage.getItem('netrunner.savedGame.v1') ?? 'null');
    return saved && { seed: saved.config.seed, turn: saved.state.turnNumber, moves: saved.table.moves.length };
  });

// A new version is out while the page is open: the files the open page would load next are gone (the site answers
// index.html for them) and the page reloads into the new build. Neither a finished nor a running game may be lost.
test('a new version reloading the page keeps a running game, and a finished one until it is submitted', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
  let staleBuild = false;
  await context.route(/\/assets\/(worker|ai|askTiming|AiTimingPanel)-.*\.js/, route =>
    staleBuild ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.continue(),
  );
  const reports: { playtest?: boolean; game?: { seed: number; snapshot?: string } }[] = [];
  await page.route('**/api/bug-report', route => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  /** Runs what makes the open page ask for a file the new version replaced, and waits for the reload. */
  const reloadedBy = async (act: () => Promise<void>) => {
    staleBuild = true;
    // A second reload within 30 s is held back (chunkReload.ts); this one stands for a later version
    await page.evaluate(() => window.sessionStorage.removeItem('netrunner.chunkReloadAt'));
    const reloaded = page.waitForEvent('framenavigated').then(() => (staleBuild = false));
    await act();
    await reloaded;
    await expect(page.getByTestId('reload-notice')).toContainText('new version');
    await page.getByTestId('reload-notice').getByRole('button').click();
  };

  const finish = async () => {
    await page.getByTestId('mobile-menu-button').click();
    await page.getByRole('button', { name: 'Forfeit' }).click();
    await page.getByRole('button', { name: /^(forfeit|concede|yes)/i }).last().click();
    await expect(page.getByTestId('game-over')).toBeVisible();
  };

  await page.goto('/');
  // The kept games and their offer are in beta builds only, like the bulk importer
  test.skip((await page.getByTestId('bulk-import').count()) === 0, 'beta builds only');
  await page.goto('/?seed=5&ai=runner');
  await page.getByRole('button', { name: 'Keep hand' }).click();
  await expect.poll(async () => (await savedProgress(page))?.moves ?? 0).toBeGreaterThan(1);
  await page.waitForTimeout(1500);

  // Mid-game: the same game goes on after the reload (from /, not from the ?seed= link)
  await page.evaluate(() => window.history.replaceState(null, '', '/'));
  const before = await savedProgress(page);
  await page.getByTestId('mobile-menu-button').click();
  await reloadedBy(() => page.getByTestId('ai-timing-open').click());
  await expect(page.getByTestId('mobile-game-shell')).toBeVisible();
  expect(await savedProgress(page)).toEqual(before);

  // Finished: Play again reloads into the new game, and the finished one is still offered on the deck picker
  await finish();
  await reloadedBy(() => page.getByTestId('rematch').click());
  // The rematch is finished too: both wait on the deck picker, the newest first
  await page.getByRole('button', { name: 'Keep hand' }).click();
  await finish();
  await page.getByTestId('deck-select').click();
  await expect(page.getByTestId('finished-game')).toHaveCount(2);

  await page.getByTestId('finished-game-submit').last().click();
  await page.getByTestId('bug-report-playtest').click();
  await expect(page.getByTestId('bug-report-sent')).toBeVisible();
  expect(reports).toHaveLength(1);
  expect(reports[0].playtest).toBe(true);
  expect(reports[0].game?.seed).toBe(5);
  expect(reports[0].game?.snapshot).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId('app-title')).toBeVisible();
  await expect(page.getByTestId('finished-game')).toHaveCount(1);
  await page.getByTestId('finished-game-dismiss').click();
  await expect(page.getByTestId('finished-game-offer')).toHaveCount(0);
  await context.close();
});
