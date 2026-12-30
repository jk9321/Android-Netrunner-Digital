import { expect, test } from '@playwright/test';

const DECK = { id: 'd4481074-9feb-4d5e-999d-ea123adb4235', name: 'A Week Deck', author: 'tester', date: '2026-12-24', cards: { '30010': 1, '30030': 3 } };

test('a deck of the week is added from the import window and chosen', async ({ page }) => {
  await page.route('**/api/decks-of-the-week*', route => route.fulfill({ json: { decks: [DECK, ...Array.from({ length: 29 }, (_, i) => ({ ...DECK, id: DECK.id.replace(/^../, String(10 + i)), name: `Other ${i}`, cards: { '30010': 1, '30030': 1 + (i % 3) } }))] } }));
  await page.route('https://netrunnerdb.com/**', route => route.fulfill({ status: 403, body: '' }));
  await page.goto('/');
  await page.getByTestId('picker-import-deck').click();
  await page.getByTestId('import-tab-week').click();
  // Only the list scrolls: the filters stay where they are
  const filters = await page.getByTestId('week-side-all').boundingBox();
  await page.getByTestId('week-list').hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.getByTestId('week-list').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.getByTestId('week-side-all').boundingBox()).toEqual(filters);
  await page.getByTestId(`week-deck-${DECK.id}`).getByRole('button', { name: /A Week Deck/ }).first().click();
  await expect(page.getByTestId(`week-cards-${DECK.id}`)).toContainText('3x');
  await page.getByTestId(`week-add-${DECK.id}`).click();
  // The window stays open, and the row says the deck is in
  await expect(page.getByTestId(`week-added-${DECK.id}`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('deck-list-runner').getByRole('button', { name: /A Week Deck/, pressed: true })).toBeVisible();
});

test('the import window says so when the decks of the week cannot be loaded', async ({ page }) => {
  await page.route('**/api/decks-of-the-week*', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await page.getByTestId('picker-import-deck').click();
  await page.getByTestId('import-tab-week').click();
  await expect(page.getByTestId('week-failed')).toBeVisible();
});

test('the new-player text opens the starter decks, and one is added', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('mode-computer').first().click();
  await page.getByTestId('open-starter-decks').click();
  await expect(page.getByTestId('starter-count')).toHaveText('28 decks');
  await page.getByTestId('starter-add-rene-arcemont').click();
  await expect(page.getByTestId('starter-added-rene-arcemont')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('deck-list-runner').getByRole('button', { name: /Party Hard/, pressed: true })).toBeVisible();
});
