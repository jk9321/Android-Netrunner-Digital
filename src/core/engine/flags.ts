import type { EncounterState, GameState, RunState } from '../types/state';

/**
 * Run-scoped and encounter-scoped flags (set-prep, RULE-SET-STEP-0): a card that needs a switch or a counter for
 * the rest of a run or an encounter adds a key here, not a field on RunState or EncounterState. Values are numbers;
 * a switch is 1 when on and the key is absent when off (never 0), so a state with a switch off has the same shape
 * whether or not it was ever on. Writes copy the record (a shallow copy of a run never shares a change with it).
 */

/** Keys of RunState.runFlags kept by the engine and the cards. All end with the run. */
export const RunFlag = {
  /** Encounters with ice so far this run (S-Dobrado, Alarm Clock: "the first time you encounter a piece of ice"). */
  encounters: 'encounters',
  /** Subroutines broken this run (Mercury: Chrome Libertador). */
  subsBroken: 'subs_broken',
  /** Pieces of ice derezzed this run (Stegodon MK IV). */
  iceDerezzed: 'ice_derezzed',
  /** The breach's "whenever you breach" abilities have fired. */
  breachFired: 'breach_fired',
  /** Switch. This run cannot be declared successful (Transport Monopoly; rules 6.8.4a). */
  cannotBeSuccessful: 'cannot_be_successful',
  /** Switch. The Runner cannot steal or trash Corp cards this run (Ansel 1.0, Vertigo). */
  cannotStealOrTrash: 'cannot_steal_or_trash',
  /** Switch. The Runner stole an agenda this run (AMAZE Amusements). */
  stoleAgenda: 'stole_agenda',
  /** Number. Added to the rez cost of each piece of ice during this run (Tread Lightly). */
  iceRezCostIncrease: 'ice_rez_cost_increase',
  /** Number. Subroutines resolved during this run, 0 when none (Ryō "Phoenix" Ōno, Take a Dive: any; Raindrops Cut Stone: how many). */
  subroutineResolved: 'subroutine_resolved',
  /** Switch. The first time the Corp would end this run, it must trash cards from HQ or the run goes on (Shred). */
  shredArmed: 'shred_armed',
  /** Switch. At Archives, the Runner approaches HQ instead (Maintenance Access). */
  redirectToHq: 'redirect_to_hq',
  /** Switch. The Runner cannot lose or spend credits from their credit pool during this run (Aircheck). */
  poolLocked: 'pool_locked',
  /** Number. Strength added to every piece of ice for the rest of this run (ezaM, Tributary). */
  iceStrengthBonus: 'ice_strength_bonus',
  /** Switch. The run reached the Success Phase but could not be declared successful (Flagship, rules 6.8.4a). Kept as the test observable. */
  notDeclaredSuccessful: 'not_declared_successful',
  /** Switch. At Archives, the Runner may pay 1 stealth credit to approach HQ or R&D instead (Baker). */
  bakerRedirect: 'baker_redirect',
  /** Prefix, one switch per card: that card's abilities cannot break subroutines for the rest of the run (Hafrún). Key: cannotBreakKey(). */
  cannotBreakPrefix: 'cannot_break:',
  /** Switch. Cards in the root of the attacked server lose all abilities during this run (Light the Fire!). */
  rootLosesAbilities: 'root_loses_abilities',
  /** Switch. This is Always Have a Backup Plan's second run: it bypasses the last ice met in the first. */
  backupPlanSecond: 'backup_plan_second',
  /** Switch. R&D is shuffled as this run ends (Khusyuk: its set-aside cards go back). */
  shuffleRdAtRunEnd: 'shuffle_rd_at_run_end',
  /** Switch. Each player's identity loses all abilities during this run (Direct Access; engine/lostAbilities.ts). */
  identitiesLoseAbilities: 'identities_lose_abilities',
  /** Prefix, one switch per ice: during each encounter with it this run, at most 1 of its printed subroutines can be broken (Unsmiling Tsarevna). */
  breakOnePrintedPrefix: 'break_one_printed:',
} as const;

/** The run flag that stops one card's abilities breaking subroutines for the rest of the run (Hafrún). */
export const cannotBreakKey = (instanceId: string) => `${RunFlag.cannotBreakPrefix}${instanceId}`;

/**
 * Tsakhia "Bankhar" Gantulga's turn flags (GameState.turnFlags, gone as the turn ends): the server its Runner chose this
 * turn (`tsakhiaChosenKey(card) + server id`) and its first encounter with that server's ice come (`tsakhiaUsedKey`).
 */
export const tsakhiaChosenKey = (instanceId: string) => `tsakhia:${instanceId}:`;
export const tsakhiaUsedKey = (instanceId: string) => `tsakhia-used:${instanceId}`;
/** The server Tsakhia chose this turn, or null. */
export function tsakhiaChosen(state: GameState, instanceId: string): string | null {
  const prefix = tsakhiaChosenKey(instanceId);
  const key = Object.keys(state.turnFlags).find(k => k.startsWith(prefix));
  return key ? key.slice(prefix.length) : null;
}
/**
 * The server whose first encounter Tsakhia's swap still waits for this turn (chosen, the server still there, not yet met),
 * or null. It does not check that the card is still installed: the caller passes an installed Tsakhia (the card script
 * checks it itself).
 */
export function tsakhiaPending(state: GameState, instanceId: string): string | null {
  const server = tsakhiaChosen(state, instanceId);
  return server && state.corp.servers[server] && !state.turnFlags[tsakhiaUsedKey(instanceId)] ? server : null;
}

/**
 * Turn flag (GameState.turnFlags, gone as the turn ends): the Runner cannot use paid abilities printed on bioroid ice
 * this turn (Hákarl 1.0), so neither a bioroid's click break nor any other ability it prints for the Runner.
 */
export const BIOROID_PAID_LOCKED = 'bioroid-paid-locked';

/** Turn flag: Corp cards added to Archives this turn (Regenesis, rule 9.3.2c). Listed in TurnFlag (cardEffects.ts) as corpCardsArchived. */
export const CORP_CARDS_ARCHIVED = 'corp_cards_archived';

/**
 * Turn flag, a switch: each player's identity loses all abilities while a run event that says so is resolving, before
 * its run exists (Direct Access: its additional costs to run and "when a run begins" abilities, rules 8.6.5); the run
 * then carries RunFlag.identitiesLoseAbilities.
 */
export const IDENTITIES_BLANK_RESOLVING = 'identities_blank_resolving';

/** Keys of EncounterState.flags kept by the engine and the cards. All end with the encounter. */
export const EncounterFlag = {
  /** Switch. Subroutines on this ice cannot end the run this encounter (Banner). */
  cannotEndRun: 'cannot_end_run',
  /** Switch. The Runner cannot break this ice's printed subroutines this encounter (Anvil). */
  printedUnbreakable: 'printed_unbreakable',
  /** Switch. Each subroutine the Corp would resolve this encounter resolves as "Do 1 net damage." instead (Tsakhia "Bankhar" Gantulga). */
  subroutinesAsNetDamage: 'subroutines_as_net_damage',
  /** Prefix, one switch per subtype: the encountered ice gained that subtype for this encounter (Pelangi). Key: gainedSubtypeKey(). */
  gainedSubtypePrefix: 'gained_subtype:',
  /** Number. The card type Saisentan's Corp chose this encounter, as 1 + its index in SAISENTAN_TYPES (downfall/corp/ice.ts). */
  saisentanType: 'saisentan_type',
  /** The card type the Corp chose (1-based index into Engram Flush's list) for this encounter. */
  engramFlushType: 'engram_flush_type',
} as const;

/** A run flag of the given run (also one that has ended: runEnd reads the run after activeRun is cleared). */
export function runFlagOf(run: RunState | null | undefined, key: string): number {
  return run?.runFlags?.[key] ?? 0;
}

/** A run flag of the active run (0 with no run). */
export function runFlag(state: GameState, key: string): number {
  return runFlagOf(state.activeRun, key);
}

/** Adds to a run flag of the active run (a counter); returns the new value. */
export function bumpRunFlag(state: GameState, key: string, by = 1): number {
  const run = state.activeRun;
  if (!run) return 0;
  const value = (run.runFlags?.[key] ?? 0) + by;
  run.runFlags = { ...run.runFlags, [key]: value }; // copy-on-write, like setRunFlag
  return value;
}

/** Sets a run flag to a value (1 for a switch); a value of 0 clears it. */
export function setRunFlag(run: RunState, key: string, value = 1): void {
  if (value === 0) return clearRunFlag(run, key);
  run.runFlags = { ...run.runFlags, [key]: value };
}

/** Clears a run flag (the key is removed, never set to 0). */
export function clearRunFlag(run: RunState, key: string): void {
  if (run.runFlags?.[key] === undefined) return;
  const { [key]: _gone, ...rest } = run.runFlags;
  void _gone;
  run.runFlags = rest;
}

/** A copy of `run` without the flag (the original and its flags untouched). */
export function withoutRunFlag(run: RunState, key: string): RunState {
  const copy = { ...run };
  clearRunFlag(copy, key);
  return copy;
}

export function encounterFlag(encounter: EncounterState | null | undefined, key: string): number {
  return encounter?.flags?.[key] ?? 0;
}

/** Sets an encounter flag (1 for a switch). */
export function setEncounterFlag(encounter: EncounterState, key: string, value = 1): void {
  encounter.flags = { ...encounter.flags, [key]: value };
}

/** The encounter flag for an ice subtype the encountered ice gained for this encounter (Pelangi). */
export const gainedSubtypeKey = (subtype: string) => `${EncounterFlag.gainedSubtypePrefix}${subtype}`;

/** The subtypes the encountered ice gained for this encounter (Pelangi). */
export function encounterGainedSubtypes(encounter: EncounterState): string[] {
  return Object.keys(encounter.flags ?? {})
    .filter(k => k.startsWith(EncounterFlag.gainedSubtypePrefix))
    .map(k => k.slice(EncounterFlag.gainedSubtypePrefix.length));
}

/** Turn flag: strength an icebreaker has for the remainder of the turn (Gauss, Cybertrooper Talut), read by breakerStrength (engine/ice.ts). */
export const turnStrengthKey = (instanceId: string) => `turn-strength:${instanceId}`;
