import type { DeckList } from '../../src/data/decks';

/**
 * Run-only test decks: two public Standard core damage lists, as published, credited to their authors. Read by play.ts and
 * record.ts; apart from the Standard pool, so its deals and baselines stay as they are, and not in any picker.
 */
export const CORE_DAMAGE_DECKS: DeckList[] = [
  {
    "id": "core-98204",
    "name": "Submersion Blender v1.1 (7th at APAC Online Conts 4-1) [nrdb 98204]",
    "side": "corp",
    "identity": "Thule Subsea: Safety Below",
    "source": "netrunnerdb",
    "format": "standard",
    "credit": "By ChipsTheNerd on NetrunnerDB: Submersion Blender v1.1 (7th at APAC Online Conts 4-1) (netrunnerdb.com/en/decklist/98204)",
    "cards": {
      "Nanoetching Matrix": 3,
      "Megaprix Qualifier": 3,
      "Spin Doctor": 2,
      "Regolith Mining License": 3,
      "Hedge Fund": 2,
      "Élivágar Bifurcation": 3,
      "Ontological Dependence": 3,
      "Nightmare Archive": 3,
      "Distributed Tracing": 3,
      "Hypoxia": 3,
      "Djupstad Grid": 2,
      "Mr. Hendrik": 3,
      "End of the Line": 1,
      "Jaguarundi": 3,
      "M.I.C.": 1,
      "Behold!": 1,
      "Aggressive Trendsetting": 2,
      "Byte!": 2,
      "Caveat Emptor": 3,
      "Let Them Dream": 3
    }
  },
  {
    "id": "core-98174",
    "name": "Cultivating Randomness - 1st @Montreal CTK 2026-08-29 [nrdb 98174]",
    "side": "corp",
    "identity": "Haas-Bioroid: Precision Design",
    "source": "netrunnerdb",
    "format": "standard",
    "credit": "By Diogene on NetrunnerDB: Cultivating Randomness - 1st @Montreal CTK 2026-08-29 (netrunnerdb.com/en/decklist/98174)",
    "cards": {
      "Sprint": 3,
      "Spin Doctor": 3,
      "Hedge Fund": 3,
      "Élivágar Bifurcation": 3,
      "Big Deal": 3,
      "Ontological Dependence": 3,
      "Nightmare Archive": 3,
      "Distributed Tracing": 3,
      "Hypoxia": 2,
      "End of the Line": 1,
      "Salvo Testing": 3,
      "Jaguarundi": 3,
      "Your Digital Life": 3,
      "Corporate Hospitality": 3,
      "Petty Cash": 3,
      "Cultivate": 2
    }
  }
];
