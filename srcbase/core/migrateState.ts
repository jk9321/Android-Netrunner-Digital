import type { EncounterState, GameState, RunState } from './types/state';
import type { Prompt, ShuffleIntent } from './types/prompts';
import { EncounterFlag, RunFlag } from './engine/flags';

/**
 * Reads a game state saved by an older build into today's shape (set-prep run/turn flags, 2026-12-02): the
 * card-specific RunState and EncounterState fields became keys in runFlags / encounter.flags (engine/flags.ts).
 * Pure (the input is never changed) and idempotent (a state already in today's shape comes back as the same object),
 * because a multiplayer room runs it on every wake (TableCore). Callers: TableCore (local games and rooms), saved
 * games, the bug-report state decoder, the fixture rewrite (scripts/set-prep/migrate-fixtures.mjs).
 */

/** Old RunState field -> run flag key. A boolean true becomes 1, a number its value; false and 0 leave no key. */
const RUN_FIELDS: Record<string, string> = {
  cannotStealOrTrash: RunFlag.cannotStealOrTrash,
  stoleAgenda: RunFlag.stoleAgenda,
  iceRezCostIncrease: RunFlag.iceRezCostIncrease,
  subroutineResolved: RunFlag.subroutineResolved,
  shredArmed: RunFlag.shredArmed,
  redirectToHq: RunFlag.redirectToHq,
  poolLocked: RunFlag.poolLocked,
  iceStrengthBonus: RunFlag.iceStrengthBonus,
  notDeclaredSuccessful: RunFlag.notDeclaredSuccessful,
  bakerRedirect: RunFlag.bakerRedirect,
};
/** Old fields dropped with no flag (never read). */
const RUN_DROPPED = ['cannotJackOut'];

type Loose = Record<string, unknown>;

function moveFields(from: Loose, fields: Record<string, string>, dropped: string[], flags: Record<string, number> | undefined) {
  if (!Object.keys(fields).some(k => k in from) && !dropped.some(k => k in from)) return null;
  const rest: Loose = { ...from };
  let out = flags;
  for (const [field, key] of Object.entries(fields)) {
    if (!(field in rest)) continue;
    const v = rest[field];
    delete rest[field];
    const n = typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' ? v : 0;
    if (n !== 0) out = { ...out, [key]: n };
  }
  for (const field of dropped) delete rest[field];
  return { rest, flags: out };
}

function migrateEncounter(e: EncounterState | null): EncounterState | null {
  if (!e) return e;
  const moved = moveFields(e as unknown as Loose, { cannotEndRun: EncounterFlag.cannotEndRun }, [], e.flags);
  if (!moved) return e;
  return { ...(moved.rest as unknown as EncounterState), ...(moved.flags && { flags: moved.flags }) };
}

function migrateRun(run: RunState): RunState {
  const moved = moveFields(run as unknown as Loose, RUN_FIELDS, RUN_DROPPED, run.runFlags);
  const base = moved ? ({ ...(moved.rest as unknown as RunState), ...(moved.flags && { runFlags: moved.flags }) } as RunState) : run;
  const encounter = migrateEncounter(base.encounter);
  return encounter === base.encounter ? base : { ...base, encounter };
}

/** CorpState.meliesServer (before 2026-12-02) -> CorpState.secrets.meliesServer. */
function migrateCorp(corp: GameState['corp']): GameState['corp'] {
  const loose = corp as unknown as Loose;
  if (!('meliesServer' in loose)) return corp;
  const { meliesServer, ...rest } = loose;
  const secrets = meliesServer ? { ...corp.secrets, meliesServer: meliesServer as 'hq' | 'rd' | 'archives' } : corp.secrets;
  return { ...(rest as unknown as GameState['corp']), ...(secrets && { secrets }) };
}

/** The shuffle intent each "shuffle" step states (EffectSource.shuffle), by card code, for prompts saved before it. */
const SHUFFLE_STEPS: Record<string, ShuffleIntent> = {
  '30044': { to: 'rd', from: 'archives' }, // Longevity Serum
  '30053': { to: 'rd', from: 'archives' }, // Spin Doctor
  '34125': { to: 'rd', from: 'hq_or_archives' }, // Descent
  '36030': { to: 'rd', from: 'hq_or_archives' }, // Sleipnir
  '30041': { to: 'rd', from: 'hq' }, // Sprint
  '35077': { to: 'rd', from: 'hq' }, // Key Performance Indicators
  '35060': { to: 'rd', from: 'hq' }, // Next Big Thing
  '35067': { to: 'stack', from: 'runner' }, // Touch-ups
};

function migratePrompt(p: Prompt): Prompt {
  if (p.kind !== 'effect_cards' || p.source.step !== 'shuffle' || p.source.shuffle) return p;
  const shuffle = SHUFFLE_STEPS[p.source.cardCode];
  return shuffle ? { ...p, source: { ...p.source, shuffle: { ...shuffle } } } : p;
}

export function migrateState<T extends GameState>(state: T): T {
  let out = state;
  if (Array.isArray(state.pendingPrompts)) {
    const prompts = state.pendingPrompts.map(migratePrompt);
    if (prompts.some((p, i) => p !== state.pendingPrompts[i])) out = { ...out, pendingPrompts: prompts };
  }
  const corp = state.corp && migrateCorp(state.corp);
  if (corp !== state.corp) out = { ...out, corp };
  if (state.activeRun) {
    const run = migrateRun(state.activeRun);
    if (run !== state.activeRun) out = { ...out, activeRun: run };
  }
  return out;
}

/** True for an object shaped like a GameState (a saved game, a fixture, a bug report snapshot). */
function looksLikeState(v: Record<string, unknown>): boolean {
  return 'corp' in v && 'runner' in v && 'activeRun' in v && 'turnFlags' in v;
}

/**
 * migrateState on every game state anywhere inside a JSON value (fixtures and bug reports nest states in configs,
 * histories and boards). Returns the same value when nothing changed.
 */
export function migrateTree(value: unknown): unknown {
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    value.forEach((v, i) => {
      const m = migrateTree(v);
      if (m !== v) (out ??= [...value])[i] = m;
    });
    return out ?? value;
  }
  if (!value || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  const self = looksLikeState(obj) ? (migrateState(obj as unknown as GameState) as unknown as Record<string, unknown>) : obj;
  let out: Record<string, unknown> | null = self === obj ? null : { ...self };
  for (const [k, v] of Object.entries(self)) {
    const m = migrateTree(v);
    if (m !== v) (out ??= { ...self })[k] = m;
  }
  return out ?? obj;
}
