import { expect, test } from '@playwright/test';

// Auto fit shrinks board cards (down to a floor) so a cramped board needs no scrolling, and the toggle turns it off
test('auto fit shrinks cards to avoid scrolling and can be switched off', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
  await page.setViewportSize({ width: 1366, height: 768 });

  await page.goto('/');
  await page.getByTestId('mode-computer').click();
  await page.getByTestId('opponent-ai-corp').click();
  await page.getByTestId('start-game').click();
  await page.getByRole('button', { name: 'Keep hand' }).click({ timeout: 30_000 });
  await expect(page.getByTestId('runner-credits')).toBeVisible({ timeout: 60_000 });
  // Wait for the Runner's own turn: while the Corp is still playing its turn every install
  // re-fits the board and starts a new glide, and mid-glide the area can overflow for a moment
  // (a local stress run failed 2 of 60 that way, with each check landing in a fresh glide)
  await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 60_000 });

  // Populate a 3-ice HQ stack so Large cards without Auto fit genuinely overflow even with the spacious layout
  await page.evaluate(() => {
    const key = 'netrunner.savedGame.v1';
    const saved = JSON.parse(window.localStorage.getItem(key)!);
    const corp = saved.state.corp;
    while (corp.servers.hq.ice.length < 3 && corp.rd.length > 0) {
      const ice = corp.rd.pop();
      Object.assign(ice, { cardCode: '30072', isRezzed: true, faceUp: true });
      corp.servers.hq.ice.push(ice);
    }
    window.localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 30_000 });

  const size = page.getByTestId('card-size');
  await size.getByRole('button', { name: 'Large' }).click();
  const cardWidth = () => page.locator('[data-testid=auto-fit-area] .card-fit').first().evaluate(el => el.getBoundingClientRect().width);
  const overflowing = () =>
    page.locator('[data-testid=auto-fit-area]').evaluateAll(els => els.some(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1));

  const auto = page.getByTestId('auto-fit');
  await expect(auto).toHaveAttribute('aria-pressed', 'true');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-pressed', 'false');
  // Turning auto fit off glides the cards back to full size: read the size once the glide ends,
  // not at its start (a local stress run read the fitted size there and failed 1 of 60)
  const gliding = () =>
    page.locator('[data-testid=auto-fit-area]').evaluateAll(els => els.some(el => el.getAnimations().length > 0));
  // Turning auto fit off clears inline --card-w overrides on the next animation frame: wait until
  // every area has dropped its override, finished any glide, and genuinely overflows at full Large size
  const cleared = () =>
    page.locator('[data-testid=auto-fit-area]').evaluateAll(els => els.every(el => !el.style.getPropertyValue('--card-w')));
  await expect.poll(async () => (await cleared()) && (await overflowing()) && !(await gliding())).toBe(true); // too cramped without auto fit
  const unfit = await cardWidth();

  // The shrink glides: sizes between the start and the end are seen on the way. Sampled inside
  // the page every animation frame from before the click (sampling from here through Playwright
  // calls was too slow and missed the glide on busy CI runners).
  await page.evaluate(() => {
    const w = window as unknown as { __widths: number[]; __sampling: boolean };
    w.__widths = [];
    w.__sampling = true;
    const tick = () => {
      const el = document.querySelector('[data-testid=auto-fit-area] .card-fit');
      if (el) w.__widths.push(el.getBoundingClientRect().width);
      if (w.__sampling) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await auto.click();
  await expect.poll(cardWidth).toBeLessThan(unfit);
  // Scrolling is gone, unless the deal built a board too big even at the floor (half the
  // normal width), when auto fit stops there and lets it scroll (CI 2026-11-08 hit such a deal)
  const floor = unfit * 0.5;
  // Checked in one page call once the glides have finished, so no reading lands mid-glide.
  // Each area on its own: it fits, or it stopped at the floor because even that did not fit.
  await expect
    .poll(() =>
      page.locator('[data-testid=auto-fit-area]').evaluateAll(
        (els, floorPx) =>
          els.every(el => {
            if (el.getAnimations().length > 0) return false;
            if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return true;
            const card = el.querySelector('.card-fit');
            return !!card && Math.abs(card.getBoundingClientRect().width - floorPx) <= 1;
          }),
        floor,
      ),
    )
    .toBe(true);
  // Never below the floor of the Normal size, which is as far as Large shrinks when that makes the board fit
  const normalFloor = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.width = 'var(--card-w-normal)';
    document.body.appendChild(probe);
    const normal = probe.getBoundingClientRect().width;
    probe.remove();
    return Math.max(normal * 0.5, 44);
  });
  expect(await cardWidth()).toBeGreaterThanOrEqual(normalFloor - 1);

  // Stop sampling only once the shrink has settled, so the whole glide was recorded
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __widths: number[]; __sampling: boolean };
    w.__sampling = false;
    return new Set(w.__widths.map(x => Math.round(x * 10))).size;
  });
  // A deal that is only slightly cramped shrinks by a pixel or two, too little to show a glide
  const shrink = unfit - (await cardWidth());
  if (shrink > 8) expect(seen).toBeGreaterThan(2);

  expect(errors).toEqual([]);
});

// Resolution-scaled cards start larger on 1080p than 768p, and wide desktop screens (1400px+)
// lay out the Runner rig on one row so Corp ice stacks stay full-size without shrinking early
test('cards start larger on 1080p with a single-row rig, while narrower screens keep the two-row rig', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
  await page.setViewportSize({ width: 1920, height: 1080 });

  await page.goto('/');
  await page.getByTestId('mode-computer').click();
  await page.getByTestId('opponent-ai-corp').click();
  await page.getByTestId('start-game').click();
  await page.getByRole('button', { name: 'Keep hand' }).click({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 60_000 });

  // Seed 2 ice on HQ, 1 card in each Runner rig bucket, and 4 hosted cards on Hardware (like Madani)
  // so both boards are active and we verify hosted stacks don't grow vertically and crush Corp space
  await page.evaluate(() => {
    const key = 'netrunner.savedGame.v1';
    const saved = JSON.parse(window.localStorage.getItem(key)!);
    const { corp, runner } = saved.state;
    corp.servers.hq.ice = [];
    for (let i = 0; i < 2 && corp.rd.length > 0; i++) {
      const ice = corp.rd.pop();
      Object.assign(ice, { cardCode: '30072', isRezzed: true, faceUp: true });
      corp.servers.hq.ice.push(ice);
    }
    for (const bucket of [runner.rig.programs, runner.rig.hardware, runner.rig.resources]) {
      if (bucket.length === 0 && runner.stack.length > 0) bucket.push(runner.stack.pop());
    }
    const host = runner.rig.hardware[0];
    if (host) {
      host.hostedCards = [];
      for (let i = 0; i < 4 && runner.stack.length > 0; i++) {
        host.hostedCards.push(runner.stack.pop());
      }
    }
    window.localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 30_000 });

  const waitSettled = async () => {
    await expect
      .poll(() => page.locator('[data-testid=auto-fit-area]').evaluateAll(els => els.every(el => el.getAnimations().length === 0)))
      .toBe(true);
  };
  await waitSettled();

  const cardWidth = () => page.locator('[data-testid=auto-fit-area] .card-fit').first().evaluate(el => el.getBoundingClientRect().width);
  const rigTops = () =>
    Promise.all([
      page.getByTestId('rig-scroll-programs').evaluate(el => el.getBoundingClientRect().top),
      page.getByTestId('rig-scroll-hardware').evaluate(el => el.getBoundingClientRect().top),
      page.getByTestId('rig-scroll-resources').evaluate(el => el.getBoundingClientRect().top),
    ]);

  // At 1920x1080: cards stay large (~110px+ even with 2 ice + 4 hosted cards on Hardware) and all 3 rig buckets sit on one row
  const wideCardW = await cardWidth();
  expect(wideCardW).toBeGreaterThan(105);
  const [progTopWide, hwTopWide, resTopWide] = await rigTops();
  expect(Math.abs(progTopWide - hwTopWide)).toBeLessThan(4);
  expect(Math.abs(hwTopWide - resTopWide)).toBeLessThan(4);

  // The 4 hosted cards form a 2x2 grid that stays flush with the host card's height
  const hostMetrics = await page.locator('[data-testid^="hosted-on-"]').first().evaluate(el => {
    const hostCard = el.querySelector('.card-fit')!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { hostHeight: hostCard.height, groupHeight: box.height };
  });
  expect(hostMetrics.groupHeight).toBeLessThanOrEqual(hostMetrics.hostHeight + 4);

  // Shrink viewport to 1366x768: cards scale down and the rig falls back to the 2-row layout
  await page.setViewportSize({ width: 1366, height: 768 });
  // Wait for ResizeObserver -> rAF auto-fit -> CSS glide to shrink cards (don't read on frame 0 before the glide starts)
  await expect.poll(cardWidth).toBeLessThan(wideCardW - 20);
  await waitSettled();
  const [progTopNarrow, hwTopNarrow] = await rigTops();
  expect(hwTopNarrow).toBeGreaterThan(progTopNarrow + 40);

  expect(errors).toEqual([]);
});

// Under Auto fit the hand strip and the Runner's rig keep their Normal height on Large, so they never take
// room from the Corp's servers: Large grows the servers when there is room and leaves a full board alone
for (const { ice, grows } of [
  { ice: 0, grows: true },
  { ice: 2, grows: false },
  { ice: 4, grows: false },
]) {
  test(`Large never shrinks the board cards under auto fit (${ice} ice on HQ)`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!localhost)/, route => route.abort());
    await page.goto('/');
    await page.getByTestId('mode-computer').click();
    await page.getByTestId('opponent-ai-corp').click();
    await page.getByTestId('start-game').click();
    await page.getByRole('button', { name: 'Keep hand' }).click({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 60_000 });
    // The same board every time: only HQ has ice, whatever the Corp just did
    await page.evaluate(count => {
      const key = 'netrunner.savedGame.v1';
      const saved = JSON.parse(window.localStorage.getItem(key)!);
      const { corp, runner } = saved.state;
      for (const bucket of [runner.rig.programs, runner.rig.hardware, runner.rig.resources]) {
        if (bucket.length === 0) bucket.push(runner.stack.pop());
      }
      for (const id of Object.keys(corp.servers)) {
        if (corp.servers[id].isRemote) delete corp.servers[id];
        else corp.servers[id].ice = [];
      }
      corp.servers.hq.ice = corp.rd.splice(0, count);
      for (const card of corp.servers.hq.ice) Object.assign(card, { cardCode: '30072', isRezzed: true, faceUp: true });
      window.localStorage.setItem(key, JSON.stringify(saved));
    }, ice);
    await page.reload();
    await expect(page.getByRole('button', { name: '+1 Credit' })).toBeEnabled({ timeout: 30_000 });

    const read = () =>
      page.evaluate(() => {
        const areas = [...document.querySelectorAll<HTMLElement>('[data-testid=auto-fit-area]')];
        return {
          widths: areas.map(el => parseFloat(getComputedStyle(el).getPropertyValue('--card-w'))),
          hand: document.querySelector('[data-testid=hand-dock-runner]')!.getBoundingClientRect().height,
        };
      });
    // Settled: the same reading twice, each taken 0.6 s after the one before (a refit and its glide take about 0.3 s)
    const settled = async () => {
      let last = await read();
      await expect(async () => {
        const before = last;
        await page.waitForTimeout(600);
        last = await read();
        expect(last).toEqual(before);
      }).toPass({ timeout: 15_000, intervals: [0] });
      return last;
    };
    const size = page.getByTestId('card-size');
    await size.getByRole('button', { name: 'Normal' }).click();
    const normal = await settled();
    await size.getByRole('button', { name: 'Large' }).click();
    await expect(size.getByRole('button', { name: 'Large' })).toHaveAttribute('aria-pressed', 'true');
    const large = await settled();

    expect(large.hand).toBe(normal.hand);
    expect(large.widths).toHaveLength(2);
    large.widths.forEach((w, i) => expect(w).toBeGreaterThanOrEqual(normal.widths[i] - 0.01));
    if (grows) expect(large.widths[0]).toBeGreaterThan(normal.widths[0] + 10);
  });
}
