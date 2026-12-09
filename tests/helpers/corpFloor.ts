/**
 * F241 (Reading.floor): the Corp reading's floor cut is exact only while every value its walk makes is at least 0
 * (`floor: 0` in src/ai/corp/hold.ts corpReading). This hook wraps the Corp reading's folds and terms (the one reading
 * object every Corp Walk shares) and throws on a value below 0 or not a number, so a test file that installs it checks
 * the invariant on every board its walks see, the single-run and the retry walk alike. The Runner's readings are not
 * touched.
 */
import { walkBoard, walkStart, Walk } from '../../src/ai/corp/hold';
import { newGame } from '../helpers';

/** The values checked since the hook was installed (a test asserts the hook ran). */
export const corpFloorChecks = { values: 0 };

function check(name: string, v: unknown): void {
  if (typeof v !== 'number') return;
  corpFloorChecks.values++;
  if (!(v >= 0)) throw new Error(`F241 Corp reading below its floor: ${name} gave ${v}`);
}

/** The Corp reading (the object every Corp Walk is built on). */
export function corpReadingOf(): Record<string, unknown> {
  const s = newGame(1);
  const start = walkStart(s, true);
  return (new Walk(walkBoard(s, start, []), []) as unknown as { r: Record<string, unknown> }).r;
}

/** Installs the check on the Corp reading; returns the function that takes it off. */
export function installCorpFloorCheck(): () => void {
  const r = corpReadingOf();
  const saved = new Map<string, unknown>();
  for (const [k, f] of Object.entries(r)) {
    if (typeof f !== 'function') {
      check(k, f);
      continue;
    }
    saved.set(k, f);
    r[k] = (...args: unknown[]) => {
      // The folds' options are values: each checked as it comes in, and what the fold keeps
      if (k === 'runner' || k === 'corp') args.forEach(a => check(`${k} option`, a));
      // The amounts a pool term moves (red team #6: the guarantee where it can break, on boards no test builds too)
      if (k === 'payPool' || k === 'lose' || k === 'gain') check(`${k} amount`, args[1]);
      const v = (f as (...a: unknown[]) => unknown)(...args);
      check(k, v);
      return v;
    };
  }
  return () => {
    for (const [k, f] of saved) r[k] = f;
  };
}
