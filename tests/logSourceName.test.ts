import { describe, expect, it } from 'vitest';
import { createCardInstance, newViewIds, viewFor } from '../src/core';
import { addLog, withCardName } from '../src/core/engine/log';
import { withSource } from '../src/core/engine/signals';
import { cardDef } from '../src/core/cards';
import { installCorpForTest, newGame } from './helpers';

// addLog names the card whose script is resolving (signals.ts withSource) so the log alone tells what paid out or
// fired; a side that may not see that card gets the line without its name (rules 4.6.3, 7.1.2).

const PALISADE = '30072';
const SURE_GAMBLE = '30030';

const lastFor = (s: ReturnType<typeof newGame>, side: 'corp' | 'runner') => viewFor(s, side, newViewIds(), 'g').view.log.at(-1)?.message;

describe('log lines name their source card', () => {
  it('puts the title before the closing full stop', () => {
    expect(withCardName('Corp gained 2 [credit].', 'Tucana')).toBe('Corp gained 2 [credit] (Tucana).');
    expect(withCardName('Corp gained 2 [credit]', 'Tucana')).toBe('Corp gained 2 [credit] (Tucana)');
  });

  it('a rezzed card is named to both sides; a line already naming it is unchanged', () => {
    const s = newGame();
    const id = installCorpForTest(s, PALISADE, 'remote1', true);
    const card = s.corp.servers.remote1.root.find(c => c.instanceId === id)!;
    const title = cardDef(card).title;
    withSource(card, () => addLog(s, 'corp', 'Corp gained 2 [credit].'));
    expect(s.log.at(-1)).toMatchObject({ message: `Corp gained 2 [credit] (${title}).` });
    expect(s.log.at(-1)!.secret).toBeUndefined();
    withSource(card, () => addLog(s, 'corp', `${title} fired.`));
    expect(s.log.at(-1)!.message).toBe(`${title} fired.`);
  });

  it("an unrezzed card is named in the Corp's log and the full log, not the Runner's", () => {
    const s = newGame();
    const id = installCorpForTest(s, PALISADE, 'remote1');
    const card = s.corp.servers.remote1.root.find(c => c.instanceId === id)!;
    const title = cardDef(card).title;
    withSource(card, () => addLog(s, 'corp', 'Corp gained 1 [credit].'));
    expect(s.log.at(-1)!.message).toBe(`Corp gained 1 [credit] (${title}).`);
    expect(lastFor(s, 'corp')).toBe(`Corp gained 1 [credit] (${title}).`);
    expect(lastFor(s, 'runner')).toBe('Corp gained 1 [credit].');
  });

  it("a card in the Runner's grip is not named to the Corp", () => {
    const s = newGame();
    const card = createCardInstance(s, SURE_GAMBLE);
    s.runner.grip.push(card);
    withSource(card, () => addLog(s, 'runner', 'Runner gained 1 [credit].'));
    expect(lastFor(s, 'runner')).toBe('Runner gained 1 [credit] (Sure Gamble).');
    expect(lastFor(s, 'corp')).toBe('Runner gained 1 [credit].');
  });

  it('a card unseen in R&D is named to neither side', () => {
    const s = newGame();
    const card = s.corp.rd[0];
    withSource(card, () => addLog(s, 'corp', 'Something happened.'));
    expect(s.log.at(-1)!.message).toBe('Something happened.');
  });
});
