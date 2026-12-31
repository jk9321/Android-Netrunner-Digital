import { validateDeck } from '../core/deckValidation';
import { DeckList, deckCodes } from './decks';
import type { OfferedDeck } from './deckImport';
import { NSG_SAMPLE_DECKS } from './testDecks/nsgSamples';

/** Null Signal Games' ready-made decks for new players, offered in the import window. */

export const SAMPLE_DECKS_URL = 'https://nullsignal.games/players/getting-started-sample-decklists/';

/** Each deck's NetrunnerDB decklist, where its author explains how to play it; in the order of Null Signal's page. */
const NRDB_IDS: Record<string, string> = {
  'rene-arcemont': '4d5bc20d-5ff2-4792-bc79-226d3bb2de8f',
  'zahya-sadeghi': 'e6cfb890-c28d-453b-a8aa-57cda3a7ebf8',
  'tao-salonga': 'd14197a6-74dd-47d0-a6e7-886d75153d8d',
  'hb-precision-design': '2e178470-fafa-4dfd-b797-b2413b5cc613',
  'jinteki-restoring-humanity': 'c0122ed3-c9b7-446c-bf2b-01e207f22982',
  'nbn-reality-plus': 'c8f08617-26df-4deb-8fab-415c9dddd9e1',
  'weyland-built-to-last': '5c7d19c1-ce7b-40ab-811e-e4481078751c',
  'core-bowel-movements': '81c60189-b0b9-429b-83a8-0cd6611fcff1',
  'core-dashing-mad': '074c32b0-6429-49ec-91c1-46dcddba9e4b',
  'core-prick-thyself': 'bbcf997a-3ec6-4728-9813-82df335db2f3',
  'core-tickets-please': '96ef311d-5a55-43e3-be41-28b072994e30',
  'core-shootin-n-lootin': 'a9c9e074-d20a-40ca-8030-f5d0d1ce677f',
  'core-professional-opportunities': 'aca8a765-6c5b-4f3a-81c8-16c4dde32fdd',
  'core-flow-and-ebb': '1bf875a5-4138-40d3-87f0-de874f63135e',
  'core-enthusiasm': '14966eb5-a65c-4578-83bb-345e566df203',
  'core-sabbatical': '9727f883-4edd-4f1a-aabc-e1f94fd63834',
  'core-brutal-efficiency': 'b441510e-00e7-42b7-a559-a7eba52b31a4',
  'core-agency': '8b2c2754-48c2-4375-a124-e1eebba9a95e',
  'core-fashion-lab': '8d182470-77e1-4d5e-b55e-19f08dc44470',
  'core-hidden-funds': 'fd9af10d-4c0f-4b70-ad5d-83aa51903a16',
  'core-peculiarity': '568d1eb8-340c-4bb1-bf77-54c21b514833',
  'core-glyph-of-warding': 'da28fae5-8c7c-4354-8ed3-6ce6e5769cec',
  'core-fine-print': 'abc6721f-4680-40fe-b189-cdf19f416bd1',
  'core-not-so-subtle': '170f1c2f-e063-415a-ab06-7ef49763da04',
  'core-gimbatul': '19db2c28-8521-4b86-a45e-e46cb9830243',
  'core-brick-stack': '51804cff-8a01-4b85-b1cc-a140935cf81c',
  'core-pork-chops': 'f315fb7f-798b-4b4a-b515-675590b3f258',
  'core-quick-returns': '1f9d8054-4993-4a09-91ba-4fca5fff3747',
};

/** The System Gateway decks first: they are the simplest to learn with. */
export function sampleDecks(): OfferedDeck[] {
  return Object.entries(NRDB_IDS).map(([id, nrdb]) => {
    const sample = NSG_SAMPLE_DECKS.find(d => d.id === id);
    if (!sample) throw new Error(`Unknown sample deck ${id}`);
    const core = id.startsWith('core-');
    const author = core ? 'Girometics' : 'CritHitD20';
    const deck: DeckList = { ...sample, source: 'custom', credit: `${author}, for Null Signal Games` };
    return {
      id,
      deck,
      result: { deck, missing: [], notes: [], problems: validateDeck(deckCodes(deck)), playable: true },
      url: `https://netrunnerdb.com/en/decklist/${nrdb}`,
      author,
      note: core ? 'System Gateway + Elevation' : 'System Gateway only',
    };
  });
}
