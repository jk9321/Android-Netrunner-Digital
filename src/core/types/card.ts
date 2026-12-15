export type SideCode = 'corp' | 'runner';

export type FactionCode =
  // Corp
  | 'haas-bioroid'
  | 'jinteki'
  | 'nbn'
  | 'weyland-consortium'
  | 'neutral-corp'
  // Runner
  | 'anarch'
  | 'criminal'
  | 'shaper'
  | 'neutral-runner';

export type CardTypeCode =
  // Shared / Identity
  | 'identity'
  // Corp
  | 'agenda'
  | 'asset'
  | 'upgrade'
  | 'operation'
  | 'ice'
  // Runner
  | 'event'
  | 'hardware'
  | 'resource'
  | 'program';

export interface CardDefinition {
  code: string;
  title: string;
  pack_code: string;
  side_code: SideCode;
  faction_code: FactionCode;
  type_code: CardTypeCode;
  keywords?: string;
  text?: string;
  cost?: number | null;
  faction_cost?: number;
  deck_limit?: number;
  agenda_points?: number;
  advancement_cost?: number;
  trash_cost?: number | null;
  strength?: number | null;
  memory_cost?: number | null;
  base_link?: number | null;
  minimum_deck_size?: number | null;
  influence_limit?: number | null;
  flavor?: string;
  illustrator?: string;
  stripped_text?: string;
  stripped_title?: string;
  uniqueness?: boolean;
}

/** Where a Corp card was installed from (CardInstance.installedFrom): 'swapped' is a card put in place without an install (8.8.4b). */
export type InstallSource = 'hq' | 'archives' | 'other' | 'swapped';

export interface CardInstance {
  instanceId: string;
  cardCode: string;
  isRezzed: boolean;
  advancementCounters: number;
  tokens: Record<string, number>;
  hostedCardIds: string[];
  hostedOnId?: string;
  /** Turn key (see turnKey()) when this card was installed, for "this turn" checks. */
  installedTurn?: string;
  /** Where this card was installed from (Corp cards; the install is open, rules 4.6.6a). Read by holdRecord's origins. */
  installedFrom?: InstallSource;
  /** An identity turned to its other side (Dewi Subrotoputri, Nebula Talent Management). */
  flipped?: boolean;
  /** An installed Corp card that is faceup without being rezzed (agendas installed with BANGUN). */
  faceUp?: boolean;
  /**
   * An installed Corp card the Runner has seen: they saw it rezzed, accessed it
   * where it is installed, or saw it before it was installed (accessed during
   * the same breach, Poétrï Luxury Brands, rules 7.3.1a; or from faceup
   * Archives). Turned facedown it is the same object (rules 1.12.5) and the
   * Runner may remember it, so the Runner's view keeps showing it, marked
   * Seen. Cleared when the card leaves play or goes back to HQ or R&D, where
   * it becomes a new object (rules 1.12.3).
   */
  runnerKnows?: boolean;
  /** Cards hosted faceup on this card without being installed (Bling, Madani, Detente). */
  hostedCards?: CardInstance[];
  /**
   * A card in a score area worth a different number of agenda points than
   * printed: a non-agenda added as an agenda (Myōshu: 2, Word on the Street:
   * -1), or Let Them Dream in the Runner's score area. See agendaPoints().
   */
  asAgendaPoints?: number;
  /** Turn key (see turnKey()) when this agenda was scored (Witch Hunt). */
  scoredTurn?: string;
  /** Ice subtypes this ice gained when it was rezzed, kept while it stays rezzed (Lycian Multi-Munition). */
  chosenSubtypes?: string[];
  /** The card this one chose when it was rezzed, kept while it stays rezzed (Trieste Model Bioroids: a piece of bioroid ice). */
  chosenCardId?: string;
  /** The server this card chose as it was played, kept while it stays active (Hyoubu Precog Manifold). */
  chosenServerId?: string;
  /** Turn key (see turnKey()) of a turn in which the Corp cannot score this card (A Teia, Warm Reception). */
  cannotScoreTurn?: string;
  /** This card loses all abilities until the end of the Corp turn of this number (Klevetnik; engine/lostAbilities.ts). */
  losesAbilitiesThroughCorpTurn?: number;
  /** Its controller keeps its hosted credits for last: payments take the pool first (rules 1.10.3c; SET_CREDIT_HOLD). */
  holdCredits?: boolean;
}
