/** R-D 2c-2 due diligence: which Corp decks of the self-play pools hold a card with an approach toll entry (holdFacts.approach.toll). */
import { CARDS } from "../../../src/ai/cards";
import { ALL_CARDS } from "../../../src/data/cards";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
const tolls = new Set(
  Object.entries(CARDS)
    .filter(([, a]) => a.holdFacts?.approach?.toll)
    .map(([c]) => c),
);
const titles = new Set(
  [...(ALL_CARDS as { code: string; title: string }[])]
    .filter((c) => tolls.has(c.code))
    .map((c) => c.title),
);
console.log("toll cards", [...titles]);
for (const d of [...ALL_DECKS, ...NRDB_TEST_DECKS].filter(
  (d) => d.side === "corp",
)) {
  const hit = Object.keys(d.cards).filter((t) => titles.has(t));
  if (hit.length) console.log(d.name, hit);
}
