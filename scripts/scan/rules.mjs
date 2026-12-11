/**
 * The misplay scanner's reading rules, in one place (design step0-design.md 3D: thresholds are reading rules for the
 * scanner, never numbers the AI plays by). scan.mjs reads READING; the alarms it reads come from scripts/alarms.ts.
 */
export const READING = {
  /** A Runner win on points by this engine turnNumber (one Corp + one Runner turn) is a 'fast Corp loss'. */
  fastLossTurn: 4,
  /** Per-deck rates flagged at this many standard errors over the pool rate. */
  z: 2,
  /** Ranked suspects listed. */
  top: 300,
  /** At most this many suspects per (Corp deck, Runner deck, leading signal), so one matchup can't fill the list. */
  perPairing: 2,
};

/**
 * Signals that are already tracked (`RULE-ONE-TRACKER`): a suspect carrying only these ranks after the unknown ones, and
 * its line names the row so triage doesn't redo it. `detail` narrows the match to a substring of the signal's detail.
 */
export const KNOWN = [
  { kind: 'Corp decked', id: 'F236/F237' },
  { kind: 'Corp trashed own card from HQ', detail: 'ice', id: 'F229' },
  // sabotagePick took agendas from HQ ahead of non-agendas; fixed on beta bd982178 (Corp coordinator 2026-12-09): games
  // played before it still show this, later ones should not
  { kind: 'Corp agenda thrown away', detail: 'Esâ Afontov', id: 'sabotagePick fix bd982178' },
  { kind: 'tag kept', detail: 'Trickster Taka', id: 'R-285' },
  { kind: 'tag churn', detail: 'Trickster Taka', id: 'R-285' },
  // the agenda-stuck class (decked-games study cause 1); the hold's level-up work, no tracker row (Corp coordinator 2026-12-09)
  { kind: 'Corp held agendas', id: 'agenda-stuck class' },
];
