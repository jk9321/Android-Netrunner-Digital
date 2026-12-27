import { readFileSync } from 'node:fs';
import { Browser, BrowserContext, Page, expect, test } from '@playwright/test';
import { LOG } from './accounts.config';

const DECKS = 'netrunner.customDecks.v1';
const deck = (id: string, name: string, copies = 3) => ({ id, name, side: 'runner', identity: 'The Catalyst: Convention Breaker', cards: { 'Sure Gamble': copies }, source: 'custom' });

/** A device: its own storage and cookies, with these decks already saved. */
async function device(browser: Browser, decks: unknown[] = []): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: 'http://localhost:8788', viewport: { width: 1280, height: 850 } });
  const page = await context.newPage();
  await page.goto('/privacy');
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [DECKS, JSON.stringify(decks)]);
  await page.goto('/');
  return { context, page };
}

const names = (page: Page) => page.evaluate(k => (JSON.parse(localStorage.getItem(k) ?? '[]') as { name: string }[]).map(d => d.name).sort(), DECKS);

/** The local Worker, like the real one, sends a connection few codes a minute, so the tests share their sign-ins. */
async function signIn(page: Page, email: string, wrongFirst = false) {
  const count = () => readFileSync(LOG, 'utf8').split(`Account code for ${email}: `).length;
  const before = count();
  await page.getByTestId('account-button').click();
  await page.getByTestId('account-email').fill(email);
  await page.getByTestId('account-send').click();
  await expect(page.getByTestId('account-code')).toBeVisible();
  await expect.poll(count).toBeGreaterThan(before);
  if (wrongFirst) {
    await page.getByTestId('account-code').fill('000000');
    await page.getByTestId('account-verify').click();
    await expect(page.getByTestId('account-error')).toContainText("isn't right");
  }
  await page.getByTestId('account-code').fill(readFileSync(LOG, 'utf8').split(`Account code for ${email}: `).at(-1)!.slice(0, 6));
  await page.getByTestId('account-verify').click();
}

/** Signing in closed the window by itself; the account window says the decks are synced. */
async function syncedAfterSignIn(page: Page) {
  await expect(page.getByTestId('account-dialog')).toBeHidden();
  await expect(page.getByTestId('account-button')).toHaveText('Decks synced');
  await page.getByTestId('account-button').click();
  await synced(page);
}
/** Google itself is out of reach here: the player cancels there at once. */
const cancelAtGoogle = (page: Page) =>
  page.route('https://accounts.google.com/**', route => {
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({ status: 302, headers: { Location: `${q.get('redirect_uri')}?error=access_denied&state=${q.get('state')}` } });
  });
const synced = (page: Page) => expect(page.getByTestId('account-sync')).toContainText('Decks synced');
/** What coming back to the tab does. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('decks follow the player between devices', async ({ browser }) => {
  const laptop = await device(browser, [deck('d1', 'First'), deck('d2', 'Second')]);
  await signIn(laptop.page, 'player@example.com');
  await syncedAfterSignIn(laptop.page);
  await laptop.page.keyboard.press('Escape');

  // One code a minute per address: the phone borrows the laptop's sign-in
  const phone = await device(browser, [deck('p1', 'First'), deck('p2', 'Phone only')]);
  await phone.context.addCookies(await laptop.context.cookies());
  await phone.page.reload();
  await expect.poll(() => names(phone.page)).toEqual(['First', 'Phone only', 'Second']);
  await comeBack(laptop.page);
  await expect.poll(() => names(laptop.page)).toEqual(['First', 'Phone only', 'Second']);

  // Delete with the real button on the laptop; the phone hears of it
  await laptop.page.getByText('Play the computer').first().click();
  await laptop.page.getByTestId('deck-d2').click();
  await laptop.page.getByTestId('more-runner').click();
  await laptop.page.getByTestId('delete-d2').click();
  await laptop.page.getByTestId('dialog-confirm').click();
  await expect.poll(() => names(laptop.page)).toEqual(['First', 'Phone only']);
  await expect
    .poll(async () => {
      await comeBack(phone.page);
      return names(phone.page);
    })
    .toEqual(['First', 'Phone only']);

  // A cleared browser gets everything back
  await phone.page.evaluate(() => localStorage.clear());
  await phone.page.reload();
  await expect.poll(() => names(phone.page)).toEqual(['First', 'Phone only']);

  // Shared computer: signing out can take the decks along
  await phone.page.getByTestId('account-button').click();
  await phone.page.getByTestId('account-remove-decks').check();
  await phone.page.getByTestId('account-sign-out').click();
  await expect(phone.page.getByTestId('account-button')).toHaveText('Sign in');
  expect(await names(phone.page)).toEqual([]);
});

test('another account is asked about, and deleting an account leaves the decks here', async ({ browser }) => {
  const { page } = await device(browser, [deck('d1', 'Mine')]);
  await signIn(page, 'one@example.com');
  await syncedAfterSignIn(page);
  await page.getByTestId('account-sign-out').click();
  await signIn(page, 'two@example.com', true);
  await expect(page.getByTestId('account-other')).toBeVisible();
  // Leaving without adding them: they stay, and the page says so
  await page.getByTestId('account-remove-decks').check();
  await page.getByTestId('account-sign-out').click();
  await expect(page.getByText('Some decks are still on this device')).toBeVisible();
  await page.getByTestId('dialog-confirm').click();
  expect(await names(page)).toEqual(['Mine']);
  await signIn(page, 'three@example.com');
  await expect(page.getByTestId('account-other')).toBeVisible();
  await page.getByTestId('account-add-decks').click();
  await synced(page);

  // Adding a way to sign in: the page leaves, and comes back to the account window
  await cancelAtGoogle(page);
  await page.getByTestId('account-google').click();
  await expect(page.getByTestId('account-error')).toContainText('cancelled');
  await page.goto('/?account=in');
  await expect(page.getByTestId('account-button')).toHaveText('Decks synced');
  await expect(page.getByTestId('account-dialog')).toBeHidden();
  await page.goto('/?account=second');
  await expect(page.getByTestId('account-error')).toContainText('already has another');
  await page.goto('/?account=joined');
  await expect(page.getByTestId('account-said')).toContainText('now one');
  await expect(page.getByTestId('account-ways')).toContainText('Email added');
  await page.getByTestId('account-sign-out-others').click();
  await expect(page.getByText('Signed out everywhere but here.')).toBeVisible();
  await page.getByTestId('account-delete').click();
  await page.getByTestId('dialog-confirm').click();
  await expect(page.getByTestId('account-button')).toHaveText('Sign in');
  expect(await names(page)).toEqual(['Mine']);
});

test('leaving for Google and cancelling comes back with a word about it', async ({ browser }) => {
  const { page } = await device(browser);
  await cancelAtGoogle(page);
  await page.getByTestId('account-button').click();
  await expect(page.getByTestId('account-discord')).toBeVisible();
  await page.getByTestId('account-google').click();
  await expect(page.getByTestId('account-error')).toContainText('cancelled');
  await expect(page).toHaveURL('/');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('account-dialog')).toBeHidden();
});

test('a new visitor is told about signing in once', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://localhost:8788', viewport: { width: 1280, height: 850 } });
  const page = await context.newPage();
  await page.goto('/');
  const hint = page.getByTestId('sign-in-hint');
  await expect(hint).toBeVisible();
  await hint.getByRole('button').click();
  await expect(hint).toBeHidden();
  await page.reload();
  await expect(page.getByTestId('account-button')).toBeVisible();
  await expect(hint).toBeHidden();
});
