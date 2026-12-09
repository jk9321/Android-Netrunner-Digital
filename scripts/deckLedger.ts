/**
 * The deck-out ledger (Jeff 2026-12-09: "are we also looking at how it's getting to the deck out point? By the time it
 * gets that late it's already a done deal"). Over a whole game it books every card that leaves R&D by where it went and
 * what sent it, the Corp's clicks by kind, and a few board counts at each Corp turn start. MisplayWatch keeps one and
 * puts its summary on the 'Corp decked' alarm (`Alarm.data`), so a decked game's replay says where R&D went from turn 1,
 * when the Corp went onto a losing clock, and what it did with its clicks after that. Engine state and action only
 * (`RULE-SCRIPT-RULES`).
 */
import { CardInstance, GameAction, GameState, cardDef, findCardAnywhere } from '../src/core';
import { sourceOf } from './alarmsMisplay';

/** Reading rule: the Corp is "on the clock" once R&D at a turn start holds at most this many turns of its recent drain. */
export const CLOCK_TURNS = 3;
/** Reading rule: the drain is averaged over at most this many previous Corp turns. */
export const DRAIN_WINDOW = 3;
/** Reading rule: a "stall turn" starts with an agenda in HQ, a remote holding ice and at least this many credits, and
 * spends no click installing an agenda or advancing. It does not ask whether that remote is safe against the Runner's rig. */
export const STALL_CREDITS = 5;

/** A finished Corp turn's row is a stall turn (STALL_CREDITS). */
export const isStall = (r: LedgerRow) =>
  r.agendasInHq > 0 && r.icedRemotes > 0 && r.credits >= STALL_CREDITS && !r.clicks['install agenda'] && !r.clicks.advance;

export interface LedgerRow {
  turn: number;
  /** At the Corp's turn start */
  rd: number;
  hq: number;
  credits: number;
  score: [corp: number, runner: number];
  agendasInHq: number;
  remotes: number;
  icedRemotes: number;
  iceInstalled: number;
  /** Cards that left R&D this turn (Corp's and Runner's), by 'where: what' */
  out: Record<string, number>;
  /** The Corp's clicks this turn by kind */
  clicks: Record<string, number>;
}

export interface LedgerSummary {
  identity: string;
  rounds: LedgerRow[];
  /** Every card that left R&D in the game, by 'where: what' */
  out: Record<string, number>;
  /** The first Corp turn whose R&D held CLOCK_TURNS turns of drain or fewer; null if never */
  clockTurn: number | null;
  clockScore: [number, number] | null;
  /** The first Corp turn with R&D at half its first turn's size or less, and the score then; null if never */
  halfTurn: number | null;
  halfScore: [number, number] | null;
  /** The Corp's clicks from the clock turn on, by kind, and its agenda points scored from then */
  clicksAfterClock: Record<string, number>;
  scoredAfterClock: number;
  /** Agendas and their points in HQ when the game ended */
  agendasInHqAtEnd: number;
  pointsInHqAtEnd: number;
  /** Corp turns with an agenda in HQ and no remote holding ice */
  turnsAgendaNoIcedRemote: number;
  maxIcedRemotes: number;
  /** Corp turns that were stall turns (isStall) */
  stallTurns: number;
}

const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const add = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);

/** What a Corp click went to, by the action. */
function clickKind(before: GameState, action: GameAction): string {
  switch (action.type) {
    case 'DRAW_CARD':
      return 'draw';
    case 'GAIN_CREDIT':
      return 'credit';
    case 'INSTALL_CARD': {
      const card = findCardAnywhere(before, action.cardInstanceId);
      const t = card ? typeOf(card) : 'card';
      return t === 'ice' ? 'install ice' : t === 'agenda' ? 'install agenda' : 'install asset/upgrade';
    }
    case 'ADVANCE_CARD':
      return 'advance';
    case 'PLAY_OPERATION_OR_EVENT':
      return 'operation';
    case 'USE_ABILITY':
      return 'ability';
    default:
      return action.type.toLowerCase();
  }
}

export class DeckLedger {
  private rows: LedgerRow[] = [];

  /** A Corp turn begins: a new row with the board's counts. */
  startCorpTurn(s: GameState) {
    const remotes = Object.values(s.corp.servers).filter(sv => sv.isRemote);
    this.rows.push({
      turn: s.turnNumber,
      rd: s.corp.rd.length,
      hq: s.corp.hq.length,
      credits: s.corp.credits,
      score: [s.corp.score, s.runner.score],
      agendasInHq: s.corp.hq.filter(isAgenda).length,
      remotes: remotes.length,
      icedRemotes: remotes.filter(sv => sv.ice.length > 0).length,
      iceInstalled: Object.values(s.corp.servers).reduce((n, sv) => n + sv.ice.length, 0),
      out: {},
      clicks: {},
    });
  }

  /** The current Corp turn's row (finished once that turn ends), or undefined before the first Corp turn */
  last(): LedgerRow | undefined {
    return this.rows[this.rows.length - 1];
  }

  step(before: GameState, after: GameState, action?: GameAction) {
    const row = this.rows[this.rows.length - 1];
    if (!row) return;
    if (after.corp.rd.length < before.corp.rd.length) {
      const still = new Set(after.corp.rd.map(c => c.instanceId));
      const left = before.corp.rd.filter(c => !still.has(c.instanceId));
      if (left.length) {
        const source = sourceOf(before, after, action);
        const inHq = new Set(after.corp.hq.map(c => c.instanceId));
        const archived = new Set([...after.corp.archives.faceUp, ...after.corp.archives.faceDown].map(c => c.instanceId));
        const stolen = new Set(after.runner.scoreArea.map(c => c.instanceId));
        const runner = action?.player === 'runner' || (before.activeRun?.server === 'rd' && !!after.activeRun);
        for (const c of left) {
          const where = inHq.has(c.instanceId) ? 'drawn' : stolen.has(c.instanceId) ? 'stolen' : archived.has(c.instanceId) ? (runner ? 'trashed by the Runner' : 'to Archives') : 'elsewhere';
          add(row.out, `${where}: ${where === 'stolen' || where === 'trashed by the Runner' ? 'Runner' : source}`);
        }
      }
    }
    if (action && action.player === 'corp' && before.activePlayer === 'corp' && after.corp.clicks < before.corp.clicks)
      add(row.clicks, clickKind(before, action), before.corp.clicks - after.corp.clicks);
  }

  summary(end: GameState): LedgerSummary {
    const out: Record<string, number> = {};
    for (const r of this.rows) for (const [k, n] of Object.entries(r.out)) add(out, k, n);
    let clockAt = -1;
    for (let i = 1; i < this.rows.length && clockAt < 0; i++) {
      const from = Math.max(0, i - DRAIN_WINDOW);
      const drain = (this.rows[from].rd - this.rows[i].rd) / (i - from);
      if (drain > 0 && this.rows[i].rd <= CLOCK_TURNS * drain) clockAt = i;
    }
    const half = this.rows.findIndex(r => r.rd <= this.rows[0].rd / 2);
    const clicksAfterClock: Record<string, number> = {};
    if (clockAt >= 0) for (const r of this.rows.slice(clockAt)) for (const [k, n] of Object.entries(r.clicks)) add(clicksAfterClock, k, n);
    const hqAgendas = end.corp.hq.filter(isAgenda);
    return {
      identity: cardDef(end.corp.identity).title,
      rounds: this.rows,
      out,
      clockTurn: clockAt >= 0 ? this.rows[clockAt].turn : null,
      clockScore: clockAt >= 0 ? this.rows[clockAt].score : null,
      halfTurn: half >= 0 ? this.rows[half].turn : null,
      halfScore: half >= 0 ? this.rows[half].score : null,
      clicksAfterClock,
      scoredAfterClock: clockAt >= 0 ? end.corp.score - this.rows[clockAt].score[0] : 0,
      agendasInHqAtEnd: hqAgendas.length,
      pointsInHqAtEnd: hqAgendas.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0),
      turnsAgendaNoIcedRemote: this.rows.filter(r => r.agendasInHq > 0 && r.icedRemotes === 0).length,
      maxIcedRemotes: this.rows.reduce((m, r) => Math.max(m, r.icedRemotes), 0),
      stallTurns: this.rows.filter(isStall).length,
    };
  }
}
