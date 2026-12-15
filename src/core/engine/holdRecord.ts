import type { CardInstance, InstallSource } from '../types/card';
import type { GameState, HoldBoard, HoldOrigin, HoldRecord, HoldSample } from '../types/state';
import { cardDef } from '../cards';

/**
 * CorpState.holdRecord: open facts on how this Corp holds its agendas (rules 10.2.2a, b), appended as they happen.
 * Every append assigns a new record and a new list (never `push`): board copies spread `corp` shallowly, so a copy's
 * append must leave the original's lists as they were.
 */

const EMPTY: HoldRecord = { turns: [], samples: [], origins: [] };

/** The record, or an empty one (older saves, no Runner turn yet). Read-only: append through the functions below. */
export function holdRecordOf(state: GameState): HoldRecord {
  return state.corp.holdRecord ?? EMPTY;
}

function append<K extends keyof HoldRecord>(state: GameState, key: K, entry: HoldRecord[K][number]): void {
  const rec = holdRecordOf(state);
  state.corp.holdRecord = { ...rec, [key]: [...rec[key], entry] };
}

/** A Runner turn begins (5.7.1): its number and R&D's size (4.2.4). */
export function noteRunnerTurnStart(state: GameState): void {
  append(state, 'turns', { turn: state.turnNumber, rdSize: state.corp.rd.length });
}

const isAgenda = (c: CardInstance): boolean => cardDef(c).type_code === 'agenda';

/** What the Runner can see on the board now: scored and faceup agendas (4.5.2, 4.4.6c), facedown remote roots (4.6.2). */
export function holdBoard(state: GameState): HoldBoard {
  const roots = { bare: 0, iced: 0, advanced: 0 };
  for (const server of Object.values(state.corp.servers)) {
    if (!server.isRemote) continue;
    for (const c of server.root) {
      if (c.isRezzed || c.faceUp) continue;
      if (server.ice.length === 0) roots.bare += 1;
      else roots.iced += 1;
      if (c.advancementCounters > 0) roots.advanced += 1;
    }
  }
  return {
    scored: [...state.corp.scoreArea, ...state.runner.scoreArea].filter(isAgenda).length,
    archivesAgendas: state.corp.archives.faceUp.filter(isAgenda).length,
    roots,
    archivesFaceDown: state.corp.archives.faceDown.length,
  };
}

/**
 * The Runner accessed `card` at random from HQ (7.3.4a), picked from `candidates` cards; `firstOfBreach` when it is
 * this breach's first HQ pick. Read before the access, so wasKnown is the Runner's memory from before it.
 */
export function noteHqSample(state: GameState, card: CardInstance, candidates: number, firstOfBreach: boolean): void {
  const samples = holdRecordOf(state).samples;
  const last = samples.length > 0 ? samples[samples.length - 1].breach : 0;
  const sample: HoldSample = {
    turn: state.turnNumber,
    breach: firstOfBreach ? last + 1 : Math.max(1, last),
    candidates,
    agenda: isAgenda(card),
    wasKnown: (state.corp.knownToRunner ?? []).some(e => typeof e === 'object' && e.id === card.instanceId),
    board: holdBoard(state),
  };
  append(state, 'samples', sample);
}

/** The turn number in a turn key (helpers.turnKey: `${turnNumber}-${side}`). */
const keyTurn = (key: string | undefined): number | undefined => {
  const n = key === undefined ? NaN : parseInt(key, 10);
  return Number.isFinite(n) ? n : undefined;
};

/** An agenda reached a score area from `place` (scored from a root, or stolen). Read before it leaves that place. */
export function noteAgendaOrigin(state: GameState, card: CardInstance, place: HoldOrigin['place'], how: HoldOrigin['how']): void {
  const installTurn = place === 'root' ? keyTurn(card.installedTurn) : undefined;
  const from: InstallSource | undefined = place === 'root' ? card.installedFrom ?? 'other' : undefined;
  append(state, 'origins', { turn: state.turnNumber, place, how, ...(installTurn !== undefined && { installTurn }), ...(from && { from }) });
}

/** Where an install takes a Corp card from, for CardInstance.installedFrom. */
export function installSource(state: GameState, zone: CardInstance[]): InstallSource {
  if (zone === state.corp.hq) return 'hq';
  if (zone === state.corp.archives.faceUp || zone === state.corp.archives.faceDown) return 'archives';
  return 'other';
}
