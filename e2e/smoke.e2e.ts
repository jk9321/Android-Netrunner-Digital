import { expect, test } from '@playwright/test';

// Starts a game against the computer, plays part of a turn, and checks a reload resumes it
test('play against the computer and resume after a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  // Card art and fonts come from other sites; the test doesn't need them
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());

  await page.goto('/');
  await page.getByTestId('mode-computer').click();
  await page.getByTestId('opponent-ai-corp').click();
  await page.getByTestId('start-game').click();

  // The computer keeps or mulligans its hand, then the Runner decides
  await page.getByRole('button', { name: 'Keep hand' }).click({ timeout: 30_000 });

  // The computer's Corp turn, then four clicks for credits
  const gainCredit = page.getByRole('button', { name: '+1 Credit' });
  await expect(gainCredit).toBeEnabled({ timeout: 60_000 });
  const credits = page.getByTestId('runner-credits');
  const before = Number((await credits.innerText()).match(/\d+/)![0]);
  for (let i = 0; i < 4; i++) await gainCredit.click();
  await expect(credits).toContainText(String(before + 4));
  await expect(page.getByText('Runner Actions (0 Clicks):')).toBeVisible();

  // Large cards grow the board cards, and the choice survives the reload below. Read with Auto fit off:
  // on a board that is already full, Auto fit rightly keeps Large at the size that fits (autoFit.e2e.ts covers that)
  const autoFit = page.getByTestId('auto-fit');
  await autoFit.click();
  await expect(autoFit).toHaveAttribute('aria-pressed', 'false');
  const boardCard = page.locator('[data-testid=auto-fit-area] .card-fit').first();
  const cardWidth = () => boardCard.evaluate(el => el.getBoundingClientRect().width);
  // Every area drops its fitted size and finishes any glide, so the width read next is the plain Normal one
  await expect
    .poll(() =>
      page
        .getByTestId('auto-fit-area')
        .evaluateAll(els => els.every(el => !(el as HTMLElement).style.getPropertyValue('--card-w') && el.getAnimations().length === 0)),
    )
    .toBe(true);
  const normalWidth = await cardWidth();
  await page.getByTestId('card-size').getByRole('button', { name: 'Large' }).click();
  await expect.poll(cardWidth).toBeGreaterThan(normalWidth + 10);
  await autoFit.click();
  await expect(autoFit).toHaveAttribute('aria-pressed', 'true');

  // A reload picks up the same game, mid-turn
  await page.reload();
  await expect(page.getByTestId('runner-credits')).toContainText(String(before + 4));
  await expect(page.getByTestId('card-size').getByRole('button', { name: 'Large' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'End Runner Turn' }).click();
  // The stops toggle switches between auto-skip and full control of paid ability windows (no NONE since #63)
  const toggle = page.getByTestId('stops-toggle');
  await expect(toggle).toHaveAttribute('aria-label', 'Stops: auto');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-label', 'Stops: full');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-label', 'Stops: auto');

  // Centerline score counters open the Corp / Runner score area viewers
  await page.getByTestId('header-corp-score').click();
  await expect(page.getByTestId('zone-viewer')).toContainText('CORP SCORE AREA');
  await page.getByTestId('zone-viewer').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('zone-viewer')).toHaveCount(0);
  await page.getByTestId('header-runner-score').click();
  await expect(page.getByTestId('zone-viewer')).toContainText('RUNNER SCORE AREA');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('zone-viewer')).toHaveCount(0);

  expect(errors).toEqual([]);
});

// The start screen asks how to play first, then shows only what that choice needs (chunk 2c)
test('the start screen shows the settings and decks each way of playing needs', async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
  await page.goto('/');
  const slots = page.getByTestId('deck-slots');
  // The site opens on the ways to play alone
  await expect(page.getByTestId('opening-choices')).toBeVisible();
  await expect(slots).toHaveCount(0);
  await page.getByTestId('mode-computer').click();
  await page.getByTestId('opponent-ai-corp').click();
  await expect(slots.locator('h2')).toHaveText(['Computer plays Corp', 'You play Runner']);
  await expect(page.getByTestId('difficulty-normal')).toHaveCount(0);
  await expect(page.getByTestId('difficulty-hard')).toHaveCount(0);
  await page.getByTestId('mode-hotseat').click();
  await expect(slots.locator('h2')).toHaveText(['Corp', 'Runner']);
  await expect(page.getByTestId('difficulty-normal')).toHaveCount(0);
  await page.getByTestId('mode-online').click();
  await page.getByTestId('online-host').click();
  await page.getByTestId('host-side-runner').click();
  await expect(slots.locator('h2')).toHaveText(['You play Runner']);
  await expect(page.getByTestId('create-game')).toBeVisible();
  await page.getByTestId('online-join').click();
  await expect(slots.locator('h2')).toHaveCount(0);
  await expect(page.getByTestId('join-code')).toBeVisible();
  // An invite link opens Join with the code filled in (the preview server has no game server: the lookup fails)
  await page.goto('/play/K7QM-2X');
  await expect(page.getByTestId('opening-choices')).toHaveCount(0);
  await expect(page.getByTestId('join-code')).toHaveValue('K7QM-2X');
  await expect(page.getByTestId('online-error')).toBeVisible();
  // Leaving Join puts the address back to /
  await page.getByTestId('mode-computer').click();
  await expect(page).toHaveURL(/\/$/);
});

