import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Issue #104: on a short window (1280x720, the smallest the page fits without page scrolling) the Corp's board is
// taller than its box with two ice on a remote. The servers stay scrolled to the bottom, so every root (here the
// faceup Sacrifice Zone Expansion and its Adv button) and every server name stays in view; the ice scrolls off the top.
test('short window: the Corp board keeps its roots in view and the agenda can be advanced', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
  await page.setViewportSize({ width: 1280, height: 720 });
  const saved = readFileSync(new URL('./fixtures/issue-104-save.json', import.meta.url), 'utf8');
  await page.goto('/');
  await page.evaluate(s => window.localStorage.setItem('netrunner.savedGame.v1', s), saved);
  await page.reload();

  const advance = page.getByRole('button', { name: /Adv \(0/ });
  await expect(advance).toBeVisible({ timeout: 30_000 });
  // The button is the top element at its centre, inside the servers' box (not scrolled under the Corp's stats bar)
  await expect
    .poll(() =>
      advance.evaluate(btn => {
        const r = btn.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === btn;
      }),
    )
    .toBe(true);
  for (const name of ['Archives', 'R&D', 'HQ', 'Remote 1']) {
    const label = page.locator('#corp-board').getByText(name, { exact: true });
    await expect(label).toBeInViewport({ ratio: 1 });
  }

  await advance.click();
  await expect(page.getByRole('button', { name: /Adv \(1/ })).toBeVisible();
  const corp = await page.evaluate(() => JSON.parse(window.localStorage.getItem('netrunner.savedGame.v1')!).state.corp);
  expect(corp.servers['remote-1'].root[0].advancementCounters).toBe(1);
  // 3 - 1 to advance + 3 from Sacrifice Zone Expansion's first advance this turn
  expect(corp.credits).toBe(5);
  expect(errors).toEqual([]);
});
