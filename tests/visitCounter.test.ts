import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { visitCounter } from '../src/ui/visitCounter';

it('counts visits to the live site only, and not from browsers driven by a script', () => {
  for (const host of ['beta-android-netrunner-digital.jk9321.workers.dev', 'android-netrunner-digital.jk9321.workers.dev', 'localhost']) expect(visitCounter(host, false)).toBeNull();
  expect(visitCounter('stackheap.run', true)).toBeNull();
  expect(JSON.parse(visitCounter('stackheap.run', false)!.settings)).toEqual({ token: expect.stringMatching(/^\w{32}$/), spa: false });
});

it('is allowed through the security headers', () => {
  const headers = readFileSync('public/_headers', 'utf8');
  expect(headers).toMatch(new RegExp(`script-src [^;]*${new URL(visitCounter('stackheap.run', false)!.src).origin}`));
  expect(headers).toMatch(/connect-src [^;]*https:\/\/cloudflareinsights\.com/);
});
