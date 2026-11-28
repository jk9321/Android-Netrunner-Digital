/**
 * R-115: the asked-board freeze's throws, named (the fuzzer and the batch scripts). With valueModel askedFreeze on, a write
 * to a board the AI was asked on throws V8's TypeError for a frozen object, which reads like any other error; these name
 * it, so a batch's crashed deal or a fuzz failure says it is the freeze.
 */
import { askedFreeze } from '../../src/ai/valueModel';

/** Whether an error's text is a write to a frozen object (V8's wording). */
export const freezeWrite = (text: string): boolean => /read only property|is not extensible|Cannot (delete|define) property/.test(text);

/** A throw's message, prefixed when it is a write to a frozen asked board. */
export function freezeNamed(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return askedFreeze.on && e instanceof TypeError && freezeWrite(text) ? `asked-board write (askedFreeze, R-115): ${text}` : text;
}
